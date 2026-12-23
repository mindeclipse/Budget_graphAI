import { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { cleanMerchantRaw } from "@/lib/normalize";
import { checkDailyBudgetThreshold } from "@/lib/budget-alerts";
import { syncRoundupGoalForParentLifecycle } from "@/lib/roundup-utils";
import { getCurrencyRate } from "@/lib/currency";
import { TransactionMetadata } from "@/types/finance";

export type TransactionMutationPayload = Record<string, unknown> & {
  amount?: number;
  currency?: string;
  original_amount?: number | null;
  original_currency?: string | null;
  type?: string;
};

export async function insertTransaction(
  supabase: SupabaseClient,
  transactionData: TransactionMutationPayload
) {
  const payloadToInsert: TransactionMutationPayload = { ...transactionData };
  const rawCurr = String(payloadToInsert.currency || "UAH")
    .trim()
    .toUpperCase();
  const rawAmt = Number(payloadToInsert.amount || 0);

  if (rawCurr && rawCurr !== "UAH" && rawAmt > 0) {
    const rate = await getCurrencyRate(rawCurr);
    if (rate > 0) {
      payloadToInsert.original_amount =
        payloadToInsert.original_amount ?? rawAmt;
      payloadToInsert.original_currency =
        payloadToInsert.original_currency ?? rawCurr;
      payloadToInsert.amount = Math.round(rawAmt * rate * 100) / 100;
      payloadToInsert.currency = "UAH";
    }
  }

  const { data, error } = await supabase
    .from("transactions")
    .insert([payloadToInsert])
    .select()
    .single();

  if (error) {
    if (
      error.code === "23505" &&
      typeof payloadToInsert.external_id === "string"
    ) {
      const { data: existing, error: fetchError } = await supabase
        .from("transactions")
        .select()
        .eq("external_id", payloadToInsert.external_id)
        .maybeSingle();

      if (!fetchError && existing) {
        return existing;
      }
    }
    console.error("[API transactions POST] DB error:", error);
    throw error;
  }

  // Фонова перевірка денного ліміту через Next.js 16 after() (не блокує відповідь клієнту)
  if (transactionData.type === "expense") {
    const runAlert = () =>
      checkDailyBudgetThreshold().catch((alertErr) => {
        console.error("[API transactions POST] Budget alert error:", alertErr);
      });
    try {
      after(runAlert);
    } catch {
      await runAlert();
    }
  }

  return data;
}

export async function updateTransactionRecord(
  supabase: SupabaseClient,
  updatePayload: {
    id: number;
    category_name?: string;
    merchant_raw?: string;
    clean_title?: string;
    tags?: string[];
    save_as_rule?: boolean;
    exclude_from_budget?: boolean;
    metadata?: Record<string, unknown> | null;
  }
) {
  const {
    id,
    category_name,
    merchant_raw,
    clean_title,
    tags,
    save_as_rule,
    exclude_from_budget,
    metadata,
  } = updatePayload;

  const updateData: Record<string, unknown> = {};
  if (category_name) updateData.category_name = category_name;
  if (clean_title || merchant_raw)
    updateData.merchant_raw = clean_title || merchant_raw;
  if (tags !== undefined) updateData.tags = tags;
  if (exclude_from_budget !== undefined)
    updateData.exclude_from_budget = exclude_from_budget;

  if (metadata !== undefined) {
    if (metadata === null) {
      updateData.metadata = null;
    } else {
      const { data: currentTx } = await supabase
        .from("transactions")
        .select("metadata")
        .eq("id", id)
        .single();
      const existingMeta: TransactionMetadata =
        currentTx?.metadata && typeof currentTx.metadata === "object"
          ? (currentTx.metadata as TransactionMetadata)
          : {};
      const mergedMeta: Record<string, unknown> = {
        ...existingMeta,
        ...metadata,
      };
      // Захист від затирання повної квитанції (base64/storagePath) полегшеною клієнтською копією
      const incomingReceipt =
        metadata.receipt && typeof metadata.receipt === "object"
          ? (metadata.receipt as { base64?: unknown; storagePath?: unknown })
          : null;
      const existingReceipt =
        existingMeta.receipt && typeof existingMeta.receipt === "object"
          ? existingMeta.receipt
          : null;
      if (
        incomingReceipt &&
        !incomingReceipt.base64 &&
        !incomingReceipt.storagePath &&
        existingReceipt &&
        (existingReceipt.base64 || existingReceipt.storagePath)
      ) {
        mergedMeta.receipt = existingReceipt;
      }
      Object.keys(mergedMeta).forEach((k) => {
        if (mergedMeta[k] === null) {
          delete mergedMeta[k];
        }
      });
      updateData.metadata = mergedMeta;
    }
  }

  const { data: updatedRows, error: txError } = await supabase
    .from("transactions")
    .update(updateData)
    .eq("id", id)
    .select();

  if (txError) throw txError;

  if (save_as_rule && category_name) {
    // Використовуємо вже повернений рядок з .update().select() без зайвого SELECT-запиту
    const currentTx = updatedRows?.[0];
    const currentMeta =
      currentTx?.metadata && typeof currentTx.metadata === "object"
        ? (currentTx.metadata as Record<string, unknown>)
        : null;

    const sourceMerchant =
      (typeof currentMeta?.raw_merchant === "string"
        ? currentMeta.raw_merchant
        : null) ||
      merchant_raw ||
      currentTx?.merchant_raw;

    if (sourceMerchant) {
      const pattern = cleanMerchantRaw(sourceMerchant).trim().toLowerCase();
      if (pattern) {
        const { data: existingRule } = await supabase
          .from("merchant_rules")
          .select("id")
          .eq("pattern", pattern)
          .maybeSingle();

        if (existingRule) {
          await supabase
            .from("merchant_rules")
            .update({
              pattern,
              clean_merchant: clean_title || pattern,
              category_name,
            })
            .eq("id", existingRule.id);
        } else {
          await supabase.from("merchant_rules").insert({
            pattern,
            clean_merchant: clean_title || pattern,
            category_name,
          });
        }
      }
    }
  }

  return updatedRows?.[0];
}

export async function deleteTransactionRecord(
  supabase: SupabaseClient,
  options: {
    id?: string | null;
    clearTrash?: boolean;
    permanent?: boolean;
  }
) {
  const { id, clearTrash, permanent } = options;

  // 1. Очищення всього кошика
  if (clearTrash) {
    const { error } = await supabase
      .from("transactions")
      .delete()
      .not("deleted_at", "is", null);

    if (
      error &&
      (error.code === "42703" || error.message?.includes("deleted_at"))
    ) {
      return { success: true, cleared: 0 };
    }
    if (error) throw error;
    return {
      success: true,
      message: "Кошик успішно очищено",
    };
  }

  // 2. Видалення конкретної транзакції
  const numId = Number(id);
  if (!id || isNaN(numId) || numId <= 0 || !Number.isInteger(numId)) {
    return {
      error: "Valid numeric Transaction ID required",
      status: 400,
    };
  }

  // Перед видаленням віднімаємо активне автоокруглення від «Фінансової подушки» (якщо ще не віднято при soft delete)
  await syncRoundupGoalForParentLifecycle(supabase, numId, "revert");

  if (permanent) {
    // Безповоротне видалення (каскадно з дочірніми сплітами/округленнями)
    await supabase
      .from("transactions")
      .delete()
      .eq("parent_transaction_id", numId);
    const { error } = await supabase
      .from("transactions")
      .delete()
      .eq("id", numId);
    if (error) throw error;
    return { success: true, permanent: true };
  } else {
    // Soft Delete: переміщення в кошик на 10 днів
    const nowIso = new Date().toISOString();
    const { error: softErr } = await supabase
      .from("transactions")
      .update({ deleted_at: nowIso })
      .eq("id", numId);

    // Захисний fallback: якщо колонка deleted_at ще не додана в БД
    if (
      softErr &&
      (softErr.code === "42703" || softErr.message?.includes("deleted_at"))
    ) {
      console.warn(
        "[API transactions DELETE] deleted_at column missing, falling back to permanent delete"
      );
      const { error: permErr } = await supabase
        .from("transactions")
        .delete()
        .eq("id", numId);
      if (permErr) throw permErr;
      return { success: true, fallbackPermanent: true };
    }

    if (softErr) throw softErr;

    // Каскадне м'яке видалення для дочірніх сплітів та округлень (якщо видалено батьківську транзакцію)
    await supabase
      .from("transactions")
      .update({ deleted_at: nowIso })
      .eq("parent_transaction_id", numId);

    return { success: true, softDeleted: true };
  }
}
