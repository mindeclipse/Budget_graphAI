import { SupabaseClient } from "@supabase/supabase-js";
import { escapeLikePattern } from "./security";

/**
 * Utility functions for automatic spare change roundups (PrivatBank / Privat24 style).
 * - "Від витрат": rounding up expenses to the nearest 10 UAH and saving the change to "Фінансова подушка".
 * - "Округлення залишку / балансу": rounding down the card balance to 10 UAH and sweeping change to "Фінансова подушка".
 */

export const ROUNDUP_DEFAULT_STEP = 10;
export const ROUNDUP_GOAL_NAME = "Фінансова подушка";
export const ROUNDUP_CATEGORY_NAME = "Внутрішні перекази / Подушка";
export const ROUNDUP_EXPENSE_MERCHANT_PREFIX =
  "Решта від округлення витрат на ";
export const ROUNDUP_BALANCE_MERCHANT_PREFIX = "Округлення залишку на ";

export type SavingsGoalQueryClient = Pick<SupabaseClient, "from"> & {
  rpc?: SupabaseClient["rpc"];
};

/**
 * Розраховує решту від витрат до найближчого кратного step (за замовчуванням 10 ₴).
 */
export function calculateExpenseRoundup(
  amount: number,
  step = ROUNDUP_DEFAULT_STEP
): number {
  if (typeof amount !== "number" || isNaN(amount) || amount <= 0) return 0;
  if (typeof step !== "number" || isNaN(step) || step <= 0) return 0;

  const remainder = Math.ceil(amount / step) * step - amount;
  const rounded = Math.round(remainder * 100) / 100;
  return rounded > 0.0001 ? rounded : 0;
}

/**
 * Розраховує суму округлення залишку / балансу картки до кратного step (за замовчуванням 10 ₴).
 */
export function calculateBalanceRounddown(
  balance: number,
  step = ROUNDUP_DEFAULT_STEP
): number {
  if (typeof balance !== "number" || isNaN(balance) || balance <= 0) return 0;
  if (typeof step !== "number" || isNaN(step) || step <= 0) return 0;

  const remainder = balance - Math.floor(balance / step) * step;
  const rounded = Math.round(remainder * 100) / 100;
  return rounded > 0.0001 ? rounded : 0;
}

/**
 * Перевіряє, чи є транзакція операцією автоокруглення / поповнення фінансової подушки.
 */
export function isRoundupTransaction(
  merchantRaw?: string | null,
  categoryName?: string | null
): boolean {
  const text = `${merchantRaw || ""} ${categoryName || ""}`.toLowerCase();
  return (
    text.includes("подушка") ||
    text.includes("подушк") ||
    text.includes("решта від округлення") ||
    text.includes("округлення залишку") ||
    text.includes("округлення витрат")
  );
}

/**
 * Знаходить скарбничку UAH за назвою без PGRST116 (із .eq("currency", "UAH"), .order та .limit(1),
 * сумісно зі спрощеними мок-клієнтами).
 */
export async function findSavingsGoalByName(
  supabaseAdmin: SavingsGoalQueryClient,
  goalName: string = ROUNDUP_GOAL_NAME,
  currency: string = "UAH"
): Promise<{ id: number; current_amount: number } | null> {
  const table = supabaseAdmin.from("savings_goals");
  if (!table || typeof table.select !== "function") return null;

  let query: unknown = table.select("id, current_amount");
  const chain = query as {
    ilike?: (col: string, pat: string) => unknown;
    eq?: (col: string, val: string) => unknown;
    order?: (col: string, opts: { ascending: boolean }) => unknown;
    limit?: (n: number) => unknown;
    maybeSingle?: () => Promise<{ data?: unknown; error?: unknown }>;
  };

  if (typeof chain.ilike === "function") {
    query = chain.ilike("name", `%${escapeLikePattern(goalName)}%`);
  }
  const afterIlike = query as typeof chain;
  if (typeof afterIlike.eq === "function") {
    query = afterIlike.eq("currency", currency);
  }
  const afterEq = query as typeof chain;
  if (typeof afterEq.order === "function") {
    query = afterEq.order("id", { ascending: true });
  }
  const afterOrder = query as typeof chain;
  if (typeof afterOrder.limit === "function") {
    query = afterOrder.limit(1);
  }
  const finalChain = query as typeof chain;
  if (typeof finalChain.maybeSingle !== "function") return null;

  const res = await finalChain.maybeSingle();
  const row = res?.data as
    { id?: number; current_amount?: number | string | null } | null | undefined;
  if (!row || typeof row.id !== "number") return null;

  return {
    id: row.id,
    current_amount: Number(row.current_amount || 0),
  };
}

/**
 * Атомарно змінює current_amount скарбнички на delta через Postgres RPC adjust_savings_goal_balance
 * (усуває lost-update race condition) із безпечним fallback для середовищ без RPC.
 */
export async function adjustSavingsGoalBalance(
  supabaseAdmin: SavingsGoalQueryClient,
  goalId: number,
  currentAmountFallback: number,
  delta: number
): Promise<{ updated: boolean; newBalance?: number }> {
  const cleanDelta = Math.round(delta * 100) / 100;
  if (!Number.isFinite(cleanDelta) || cleanDelta === 0) {
    return { updated: true, newBalance: currentAmountFallback };
  }

  if (typeof supabaseAdmin.rpc === "function") {
    try {
      const { data, error } = await supabaseAdmin.rpc(
        "adjust_savings_goal_balance",
        {
          p_goal_id: goalId,
          p_delta: cleanDelta,
        }
      );
      if (!error && data != null && !Number.isNaN(Number(data))) {
        return { updated: true, newBalance: Number(data) };
      }
    } catch {
      // fallback нижче для тестів/оточень без RPC
    }
  }

  const nextBalance = Math.max(
    0,
    Math.round((Number(currentAmountFallback || 0) + cleanDelta) * 100) / 100
  );
  const { error: updateGoalErr } = await supabaseAdmin
    .from("savings_goals")
    .update({ current_amount: nextBalance })
    .eq("id", goalId);

  if (updateGoalErr) {
    console.error(
      "[adjustSavingsGoalBalance] Помилка оновлення цілі:",
      updateGoalErr
    );
    return { updated: false };
  }

  return { updated: true, newBalance: nextBalance };
}

/**
 * Нараховує delta у UAH-скарбничку (або створює її, якщо вона ще відсутня).
 */
export async function creditSavingsGoal(
  supabaseAdmin: SavingsGoalQueryClient,
  goalName: string,
  delta: number
): Promise<{ updated: boolean; newBalance?: number }> {
  const existingGoal = await findSavingsGoalByName(
    supabaseAdmin,
    goalName,
    "UAH"
  );

  if (existingGoal) {
    return adjustSavingsGoalBalance(
      supabaseAdmin,
      existingGoal.id,
      existingGoal.current_amount,
      delta
    );
  }

  const initialBalance = Math.max(0, Math.round(delta * 100) / 100);
  if (initialBalance <= 0) {
    return { updated: true, newBalance: 0 };
  }

  const { error: createGoalErr } = await supabaseAdmin
    .from("savings_goals")
    .insert({
      name: goalName,
      current_amount: initialBalance,
      currency: "UAH",
      target_amount: null,
    });

  if (createGoalErr) {
    console.error("[creditSavingsGoal] Помилка створення цілі:", createGoalErr);
    return { updated: false };
  }

  return { updated: true, newBalance: initialBalance };
}

/**
 * Синхронізує баланс «Фінансової подушки», коли батьківська транзакція видаляється ("revert")
 * або відновлюється з кошика ("reapply"). Захищено для легких моків у тестах.
 */
export async function syncRoundupGoalForParentLifecycle(
  supabaseAdmin: SavingsGoalQueryClient,
  parentTxId: number,
  mode: "revert" | "reapply"
): Promise<number> {
  try {
    const txTable = supabaseAdmin.from("transactions");
    if (!txTable || typeof txTable.select !== "function") return 0;

    let query: unknown = txTable.select(
      "id, amount, currency, merchant_raw, category_name, type, deleted_at"
    );
    const chain = query as {
      eq?: (col: string, val: unknown) => unknown;
      is?: (col: string, val: null) => unknown;
      not?: (col: string, op: string, val: null) => unknown;
    };

    if (typeof chain.eq !== "function") return 0;
    query = chain.eq("parent_transaction_id", parentTxId);

    const afterParent = query as typeof chain;
    if (typeof afterParent.eq !== "function") return 0;
    query = afterParent.eq("type", "transfer");

    const afterType = query as typeof chain;
    if (mode === "revert") {
      if (typeof afterType.is !== "function") return 0;
      query = afterType.is("deleted_at", null);
    } else {
      if (typeof afterType.not !== "function") return 0;
      query = afterType.not("deleted_at", "is", null);
    }

    const res = (await query) as
      | { data?: Array<Record<string, unknown>> | null; error?: unknown }
      | undefined;

    if (
      !res ||
      res.error ||
      !Array.isArray(res.data) ||
      res.data.length === 0
    ) {
      return 0;
    }

    let totalRoundupUah = 0;
    for (const row of res.data) {
      const currency = String(row.currency || "UAH").toUpperCase();
      if (currency !== "UAH") continue;
      const merchantRaw =
        typeof row.merchant_raw === "string" ? row.merchant_raw : null;
      const categoryName =
        typeof row.category_name === "string" ? row.category_name : null;
      if (!isRoundupTransaction(merchantRaw, categoryName)) continue;
      const amt = Number(row.amount || 0);
      if (Number.isFinite(amt) && amt > 0) {
        totalRoundupUah += amt;
      }
    }

    totalRoundupUah = Math.round(totalRoundupUah * 100) / 100;
    if (totalRoundupUah <= 0) return 0;

    const existingGoal = await findSavingsGoalByName(
      supabaseAdmin,
      ROUNDUP_GOAL_NAME,
      "UAH"
    );
    if (!existingGoal) return 0;

    const delta = mode === "revert" ? -totalRoundupUah : totalRoundupUah;
    await adjustSavingsGoalBalance(
      supabaseAdmin,
      existingGoal.id,
      existingGoal.current_amount,
      delta
    );

    return totalRoundupUah;
  } catch (err) {
    console.warn("[syncRoundupGoalForParentLifecycle] Error:", err);
    return 0;
  }
}

/**
 * Синхронізує існуючу транзакцію автоокруглення та баланс "Фінансова подушка"
 * при ручному виправленні суми (amount) батьківської витрати.
 */
export async function syncRoundupOnAmountChange(
  supabaseAdmin: SavingsGoalQueryClient,
  params: {
    parentTxId: number;
    newAmount: number;
    currency?: string;
  }
): Promise<number> {
  const { parentTxId, newAmount, currency = "UAH" } = params;
  if (!parentTxId || currency !== "UAH" || newAmount <= 0) return 0;

  try {
    const { data: childTransfers, error: fetchErr } = await supabaseAdmin
      .from("transactions")
      .select("id, amount, merchant_raw, category_name")
      .eq("parent_transaction_id", parentTxId)
      .eq("type", "transfer")
      .is("deleted_at", null);

    if (fetchErr || !childTransfers || childTransfers.length === 0) {
      return 0;
    }

    const roundupChildren = childTransfers.filter((tx) =>
      isRoundupTransaction(tx.merchant_raw, tx.category_name)
    );
    if (roundupChildren.length === 0) return 0;

    const primaryChild = roundupChildren[0];
    const oldRoundup =
      Math.round(
        roundupChildren.reduce((s, tx) => s + Number(tx.amount || 0), 0) * 100
      ) / 100;
    const newRoundup = calculateExpenseRoundup(newAmount);
    const delta = Math.round((newRoundup - oldRoundup) * 100) / 100;

    if (Math.abs(delta) < 0.005) return 0;

    if (newRoundup <= 0) {
      await supabaseAdmin
        .from("transactions")
        .update({ deleted_at: new Date().toISOString() })
        .in(
          "id",
          roundupChildren.map((c) => c.id)
        );
    } else {
      await supabaseAdmin
        .from("transactions")
        .update({ amount: newRoundup })
        .eq("id", primaryChild.id);
    }

    const existingGoal = await findSavingsGoalByName(
      supabaseAdmin,
      ROUNDUP_GOAL_NAME,
      "UAH"
    );
    if (existingGoal) {
      await adjustSavingsGoalBalance(
        supabaseAdmin,
        existingGoal.id,
        existingGoal.current_amount,
        delta
      );
    }

    return delta;
  } catch (err) {
    console.warn("[syncRoundupOnAmountChange] Error:", err);
    return 0;
  }
}

export interface ProcessRoundupOptions {
  parentTxId?: number | null;
  amount: number;
  currency: string;
  source: string;
  goalName?: string;
  customStep?: number;
}

export interface ProcessRoundupResult {
  roundupAmount: number;
  roundupTxId?: number;
  goalName: string;
  goalUpdated: boolean;
  newGoalBalance?: number;
}

/**
 * Виконує автоматичне створення транзакції решти та атомарне оновлення скарбнички в базі даних.
 */
export async function processExpenseRoundup(
  supabaseAdmin: SavingsGoalQueryClient,
  options: ProcessRoundupOptions
): Promise<ProcessRoundupResult | null> {
  const {
    parentTxId,
    amount,
    currency,
    source,
    goalName = ROUNDUP_GOAL_NAME,
    customStep = ROUNDUP_DEFAULT_STEP,
  } = options;

  if (currency !== "UAH" || amount <= 0) {
    return null;
  }

  const roundupAmount = calculateExpenseRoundup(amount, customStep);
  if (roundupAmount <= 0) {
    return null;
  }

  const merchantRaw = `${ROUNDUP_EXPENSE_MERCHANT_PREFIX}${goalName}`;
  const createdAt = new Date(Date.now() + 1000).toISOString();

  // 1. Створюємо супутню транзакцію переказу типу 'transfer'
  const { data: insertedTx, error: txError } = await supabaseAdmin
    .from("transactions")
    .insert({
      amount: roundupAmount,
      currency: "UAH",
      merchant_raw: merchantRaw,
      category_name: ROUNDUP_CATEGORY_NAME,
      source,
      type: "transfer",
      created_at: createdAt,
      exclude_from_budget: false,
      parent_transaction_id: parentTxId ?? null,
    })
    .select("id")
    .single();

  if (txError) {
    console.error(
      "[processExpenseRoundup] Помилка створення транзакції решти:",
      txError
    );
    return null;
  }

  // 2. Атомарно оновлюємо або створюємо скарбничку у таблиці savings_goals
  let goalUpdated = false;
  let newGoalBalance: number | undefined;

  try {
    const res = await creditSavingsGoal(supabaseAdmin, goalName, roundupAmount);
    goalUpdated = res.updated;
    newGoalBalance = res.newBalance;
  } catch (goalErr) {
    console.error(
      "[processExpenseRoundup] Помилка роботи зі скарбничкою:",
      goalErr
    );
  }

  return {
    roundupAmount,
    roundupTxId: insertedTx?.id,
    goalName,
    goalUpdated,
    newGoalBalance,
  };
}
