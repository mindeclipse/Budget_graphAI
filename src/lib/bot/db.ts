import { SupabaseClient } from "@supabase/supabase-js";
import { CategoryType } from "@/constants/categories";
import { Transaction, TransactionMetadata } from "@/types/finance";
import {
  computeSafeDailyBudget,
  DailyBudgetInfo,
} from "@/lib/classify-formatter";
import { processExpenseRoundup } from "@/lib/roundup-utils";
import { checkDailyBudgetThreshold } from "@/lib/budget-alerts";
import { getKyivDateString } from "@/lib/date-kyiv";

/**
 * Записує транзакцію в Supabase та обробляє автоокруглення й сповіщення
 */
export async function recordTelegramTransaction(
  supabaseAdmin: Pick<SupabaseClient, "from"> | SupabaseClient,
  params: {
    amount: number;
    currency?: string;
    merchant: string;
    category: CategoryType;
    type: "expense" | "income" | "investment";
    date?: string;
    exclude_from_budget?: boolean;
    external_id?: string;
    tags?: string[];
    metadata?: TransactionMetadata;
  }
): Promise<{
  transaction: Transaction;
  dailyBudget: DailyBudgetInfo | null;
  roundupResult: Awaited<ReturnType<typeof processExpenseRoundup>> | null;
  isDuplicateRetry?: boolean;
}> {
  const currency = params.currency || "UAH";
  const createdAt = params.date || new Date().toISOString();
  const excludeFromBudget = Boolean(params.exclude_from_budget);

  // 1. Вставка в transactions із захистом від повторних доставок Telegram webhook
  const insertPayload: Record<string, unknown> = {
    amount: params.amount,
    currency,
    merchant_raw: params.merchant,
    category_name: params.category,
    source: "telegram_bot",
    type: params.type,
    created_at: createdAt,
    exclude_from_budget: excludeFromBudget,
    tags: params.tags || [],
    metadata: params.metadata || {},
  };
  if (params.external_id) {
    insertPayload.external_id = params.external_id;
  }

  const { data: transaction, error } = await supabaseAdmin
    .from("transactions")
    .insert(insertPayload)
    .select()
    .single();

  if (error || !transaction) {
    if (error?.code === "23505" && params.external_id) {
      const { data: existingTx } = await supabaseAdmin
        .from("transactions")
        .select()
        .eq("external_id", params.external_id)
        .maybeSingle();

      if (existingTx) {
        return {
          transaction: existingTx as Transaction,
          dailyBudget: null,
          roundupResult: null,
          isDuplicateRetry: true,
        };
      }
    }
    console.error("[Telegram Bot] Supabase insert transaction error:", error);
    throw new Error("Не вдалося зберегти транзакцію в базі даних");
  }

  // 2. Автоокруглення витрати на Фінансову подушку (тільки для звичайних витрат з бюджету)
  let roundupResult = null;
  if (params.type === "expense" && currency === "UAH" && !excludeFromBudget) {
    try {
      roundupResult = await processExpenseRoundup(supabaseAdmin, {
        parentTxId: transaction.id,
        amount: params.amount,
        currency,
        source: "telegram_bot",
      });
    } catch (roundupErr) {
      console.error("[Telegram Bot] Auto-roundup error:", roundupErr);
    }
  }

  // 3. Розрахунок щоденного бюджету
  let dailyBudget: DailyBudgetInfo | null = null;
  try {
    dailyBudget = await computeSafeDailyBudget(supabaseAdmin);
  } catch (budgetErr) {
    console.error("[Telegram Bot] Safe daily budget error:", budgetErr);
  }

  // 4. Перевірка перевищення денного ліміту (лише для сьогоднішніх витрат із бюджету)
  const isTodayKyiv =
    getKyivDateString(new Date(createdAt)) === getKyivDateString(new Date());
  if (params.type === "expense" && !excludeFromBudget && isTodayKyiv) {
    checkDailyBudgetThreshold(undefined, undefined, dailyBudget).catch(
      (err) => {
        console.error("[Telegram Bot] Daily budget threshold error:", err);
      }
    );
  }

  return {
    transaction,
    dailyBudget,
    roundupResult,
  };
}
