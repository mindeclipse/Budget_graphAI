import { SupabaseClient } from "@supabase/supabase-js";
import {
  Transaction,
  TransactionMetadata,
  TransactionReimbursementMetadata,
} from "@/types/finance";

export class ReimbursementError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ReimbursementError";
    this.status = status;
  }
}

type DbClient = Pick<SupabaseClient, "from"> | SupabaseClient;

function isSplitTx(
  tx: Pick<Transaction, "tags" | "parent_transaction_id">
): boolean {
  const tags = Array.isArray(tx.tags) ? tx.tags : [];
  return (
    tags.includes("розділена") ||
    (tx.parent_transaction_id != null && tags.includes("спліт"))
  );
}

/**
 * Застосовує взаємозалік (reimbursement offset) між витратою та вхідним поверненням коштів:
 * - зменшує витрату до чистої особистої суми;
 * - виключає вхідний переказ з бюджету (`exclude_from_budget: true`);
 * - зберігає повний аудит у `metadata.reimbursement` та `metadata.reimbursement_for` для оборотності.
 */
export async function applyReimbursementOffset(
  supabase: DbClient,
  params: {
    expenseTxId: number;
    incomeTxId: number;
    offsetAmount?: number;
  }
): Promise<{
  expense: Transaction;
  income: Transaction;
  offsetAmount: number;
}> {
  const { expenseTxId, incomeTxId } = params;

  if (expenseTxId === incomeTxId) {
    throw new ReimbursementError(
      400,
      "Неможливо пов'язати транзакцію саму з собою"
    );
  }

  const [expRes, incRes] = await Promise.all([
    supabase
      .from("transactions")
      .select("*")
      .eq("id", expenseTxId)
      .is("deleted_at", null)
      .maybeSingle(),
    supabase
      .from("transactions")
      .select("*")
      .eq("id", incomeTxId)
      .is("deleted_at", null)
      .maybeSingle(),
  ]);

  if (expRes.error || incRes.error) {
    throw new ReimbursementError(500, "Помилка читання транзакцій з бази");
  }

  const expenseTx = expRes.data as Transaction | null;
  const incomeTx = incRes.data as Transaction | null;

  if (!expenseTx || !incomeTx) {
    throw new ReimbursementError(
      404,
      "Одну з транзакцій не знайдено або вже видалено"
    );
  }

  if (expenseTx.type !== "expense") {
    throw new ReimbursementError(
      400,
      "Цільова транзакція для зменшення має бути витратою (expense)"
    );
  }
  if (incomeTx.type !== "income") {
    throw new ReimbursementError(
      400,
      "Компенсуюча транзакція має бути доходом/поверненням (income)"
    );
  }

  if (isSplitTx(expenseTx) || isSplitTx(incomeTx)) {
    throw new ReimbursementError(
      409,
      "Компенсацію не можна застосовувати до розділених (спліт) транзакцій"
    );
  }

  if (incomeTx.metadata?.reimbursement_for) {
    throw new ReimbursementError(
      409,
      "Цей вхідний переказ уже прив'язано як компенсацію до іншої витрати"
    );
  }

  const currentExpenseAmount = Number(expenseTx.amount || 0);
  const effectiveOffset =
    params.offsetAmount !== undefined
      ? Math.round(Number(params.offsetAmount) * 100) / 100
      : Math.round(Number(incomeTx.amount || 0) * 100) / 100;

  if (!Number.isFinite(effectiveOffset) || effectiveOffset <= 0) {
    throw new ReimbursementError(400, "Сума компенсації має бути додатною");
  }
  if (effectiveOffset >= currentExpenseAmount) {
    throw new ReimbursementError(
      400,
      "Сума компенсації має бути меншою за поточну суму витрати (для 100% повернення приховайте обидві операції з бюджету)"
    );
  }

  const newExpenseAmount =
    Math.round((currentExpenseAmount - effectiveOffset) * 100) / 100;
  const appliedAt = new Date().toISOString();

  const existingExpMeta: TransactionMetadata =
    expenseTx.metadata && typeof expenseTx.metadata === "object"
      ? { ...expenseTx.metadata }
      : {};

  const prevReimb = existingExpMeta.reimbursement;
  const nextReimbursement: TransactionReimbursementMetadata = {
    original_amount: prevReimb?.original_amount ?? currentExpenseAmount,
    offset_amount:
      Math.round(((prevReimb?.offset_amount ?? 0) + effectiveOffset) * 100) /
      100,
    linked_income_ids: Array.from(
      new Set([...(prevReimb?.linked_income_ids ?? []), incomeTxId])
    ),
    applied_at: appliedAt,
  };

  existingExpMeta.reimbursement = nextReimbursement;
  if (
    existingExpMeta.amortization &&
    Number(existingExpMeta.amortization.months) > 1
  ) {
    existingExpMeta.amortization = {
      ...existingExpMeta.amortization,
      monthly_amount: Math.round(
        newExpenseAmount / Number(existingExpMeta.amortization.months)
      ),
    };
  }

  const expTags = Array.from(
    new Set([...(expenseTx.tags || []), "частково_компенсовано"])
  );

  const { data: updatedExpense, error: expUpdateErr } = await supabase
    .from("transactions")
    .update({
      amount: newExpenseAmount,
      tags: expTags,
      metadata: existingExpMeta,
    })
    .eq("id", expenseTxId)
    .is("deleted_at", null)
    .select()
    .single();

  if (expUpdateErr || !updatedExpense) {
    throw new ReimbursementError(500, "Не вдалося оновити витрату");
  }

  const existingIncMeta: TransactionMetadata =
    incomeTx.metadata && typeof incomeTx.metadata === "object"
      ? { ...incomeTx.metadata }
      : {};
  existingIncMeta.reimbursement_for = {
    expense_tx_id: expenseTxId,
    offset_amount: effectiveOffset,
    applied_at: appliedAt,
  };
  const incTags = Array.from(
    new Set([...(incomeTx.tags || []), "компенсація"])
  );

  const { data: updatedIncome, error: incUpdateErr } = await supabase
    .from("transactions")
    .update({
      exclude_from_budget: true,
      tags: incTags,
      metadata: existingIncMeta,
    })
    .eq("id", incomeTxId)
    .is("deleted_at", null)
    .select()
    .single();

  if (incUpdateErr || !updatedIncome) {
    // Rollback витрати
    await supabase
      .from("transactions")
      .update({
        amount: expenseTx.amount,
        tags: expenseTx.tags || [],
        metadata: expenseTx.metadata || {},
      })
      .eq("id", expenseTxId);
    throw new ReimbursementError(
      500,
      "Не вдалося оновити компенсаційний переказ"
    );
  }

  return {
    expense: updatedExpense as Transaction,
    income: updatedIncome as Transaction,
    offsetAmount: effectiveOffset,
  };
}

/**
 * Повністю скасовує компенсацію, повертаючи початкову суму витраті та включаючи переказ назад у бюджет.
 */
export async function revertReimbursementOffset(
  supabase: DbClient,
  expenseTxId: number
): Promise<{ expense: Transaction; revertedIncomeIds: number[] }> {
  const { data: expData, error: fetchErr } = await supabase
    .from("transactions")
    .select("*")
    .eq("id", expenseTxId)
    .is("deleted_at", null)
    .maybeSingle();

  if (fetchErr || !expData) {
    throw new ReimbursementError(404, "Витрату не знайдено");
  }

  const expenseTx = expData as Transaction;
  const reimb = expenseTx.metadata?.reimbursement;
  if (!reimb || !Number.isFinite(Number(reimb.original_amount))) {
    throw new ReimbursementError(
      400,
      "У цієї транзакції немає активної компенсації"
    );
  }

  const restoredAmount = Number(reimb.original_amount);
  const nextExpMeta: TransactionMetadata = { ...(expenseTx.metadata || {}) };
  delete nextExpMeta.reimbursement;
  if (nextExpMeta.amortization && Number(nextExpMeta.amortization.months) > 1) {
    nextExpMeta.amortization = {
      ...nextExpMeta.amortization,
      monthly_amount: Math.round(
        restoredAmount / Number(nextExpMeta.amortization.months)
      ),
    };
  }

  const nextExpTags = (expenseTx.tags || []).filter(
    (t) => t !== "частково_компенсовано"
  );

  const { data: updatedExp, error: updExpErr } = await supabase
    .from("transactions")
    .update({
      amount: restoredAmount,
      tags: nextExpTags,
      metadata: nextExpMeta,
    })
    .eq("id", expenseTxId)
    .select()
    .single();

  if (updExpErr || !updatedExp) {
    throw new ReimbursementError(500, "Не вдалося відновити суму витрати");
  }

  const linkedIds = Array.isArray(reimb.linked_income_ids)
    ? reimb.linked_income_ids
    : [];

  for (const incId of linkedIds) {
    const { data: incData } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", incId)
      .is("deleted_at", null)
      .maybeSingle();

    if (!incData) continue;
    const incTx = incData as Transaction;
    const nextIncMeta: TransactionMetadata = { ...(incTx.metadata || {}) };
    delete nextIncMeta.reimbursement_for;
    const nextIncTags = (incTx.tags || []).filter((t) => t !== "компенсація");

    await supabase
      .from("transactions")
      .update({
        exclude_from_budget: false,
        tags: nextIncTags,
        metadata: nextIncMeta,
      })
      .eq("id", incId);
  }

  return {
    expense: updatedExp as Transaction,
    revertedIncomeIds: linkedIds,
  };
}
