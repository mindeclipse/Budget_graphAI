import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getCategoryByMcc } from "@/lib/mcc-mapper";
import { checkDailyBudgetThreshold } from "@/lib/budget-alerts";
import { applyMerchantRules } from "@/lib/bot/parsers/merchant-rules";
import { getFastMerchantMatch } from "@/app/api/classify/heuristics";
import { cleanMerchantRaw } from "@/lib/normalize";
import { INCOME_CATEGORIES } from "@/constants/categories";
import {
  isNonPosMonobankTransaction,
  reconcileMonobankWithApplePay,
  reconcilePostUpsertMonobankWithApplePay,
} from "@/lib/monobank-apple-pay-sync";
import {
  isoCodeToCurrency,
  isoCodeToCurrencyOrNull,
  getCurrencyRate,
} from "@/lib/currency";
import { timingSafeEqual, getClientIp } from "@/lib/security";
import { checkAiRateLimit } from "@/lib/rate-limiter";

const INCOME_CATEGORIES_SET: ReadonlySet<string> = new Set(INCOME_CATEGORIES);
const REFUND_PREFIX_PATTERN =
  /^(?:скасування\.|повернення(?=[:.\s]|[^\p{L}\p{N}]|$)|refund(?=[:.\s]|[^\p{L}\p{N}]|$))/iu;

const monobankWebhookSchema = z.object({
  type: z.string(),
  data: z
    .object({
      account: z.string().max(128).optional(),
      statementItem: z
        .object({
          id: z.string().min(1).max(128),
          time: z.number().int().positive(),
          description: z.string().max(500).optional(),
          mcc: z.number().int().optional(),
          amount: z.number().finite(),
          operationAmount: z.number().finite().optional(),
          currencyCode: z.number().int().optional(),
        })
        .optional(),
    })
    .optional(),
});

export const dynamic = "force-dynamic";

function parseConfiguredAccountCurrencies(
  rawEnv: string | undefined
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  if (!rawEnv) return map;

  for (const pair of rawEnv.split(",")) {
    const [accId, curr] = pair.split(":").map((s) => s?.trim());
    if (accId && curr) {
      map.set(accId, curr.toUpperCase());
    }
  }
  return map;
}

// Валідація секретного токена вебхука (fail-closed, захист від timing attack)
function validateWebhookSecret(req: NextRequest): boolean {
  const webhookSecret = process.env.MONOBANK_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error(
      "[Monobank Webhook] MONOBANK_WEBHOOK_SECRET is not configured"
    );
    return false;
  }

  const { searchParams } = new URL(req.url);
  const secretParam = searchParams.get("secret");
  if (!secretParam) return false;

  return timingSafeEqual(secretParam, webhookSecret);
}

// 1. Необхідно для успішної реєстрації вебхука в Monobank API
export async function GET(req: NextRequest) {
  const ip = getClientIp(req.headers);
  if (!validateWebhookSecret(req)) {
    const probeLimit = checkAiRateLimit(`mono_webhook_auth_${ip}`, 20, 60_000);
    if (!probeLimit.allowed) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json({ status: "ok" });
}

// 2. Обробка вхідних транзакцій від банку
export async function POST(req: NextRequest) {
  const ip = getClientIp(req.headers);
  if (!validateWebhookSecret(req)) {
    const probeLimit = checkAiRateLimit(`mono_webhook_auth_${ip}`, 20, 60_000);
    if (!probeLimit.allowed) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rate = checkAiRateLimit(`mono_webhook_${ip}`, 120, 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    const rawBody: unknown = await req.json();
    const parsedBody = monobankWebhookSchema.safeParse(rawBody);

    // Перевіряємо тип повідомлення: Monobank надсилає "StatementItem"
    if (
      !parsedBody.success ||
      parsedBody.data.type !== "StatementItem" ||
      !parsedBody.data.data?.statementItem
    ) {
      return NextResponse.json({ received: true });
    }

    const accountId = parsedBody.data.data.account;
    const item = parsedBody.data.data.statementItem;
    const rawAmount = Number(item.amount);
    if (!rawAmount || isNaN(rawAmount)) {
      return NextResponse.json({ received: true });
    }

    // Monobank передає суми в копійках: ділимо на 100
    const finalAmount = Math.abs(rawAmount) / 100;
    const isExpense = rawAmount < 0;
    const transactionType = isExpense ? "expense" : "income";

    const rawMerchantName = item.description?.trim() || "Monobank операція";
    const cleanedMerchantName = cleanMerchantRaw(rawMerchantName);
    const mccCategory = getCategoryByMcc(item.mcc ?? 0);

    const supabaseAdmin = getSupabaseAdmin();

    let categoryName: string;
    let merchantName: string;
    let ruleMatched = false;
    let fastMatched = false;

    if (!isExpense && REFUND_PREFIX_PATTERN.test(rawMerchantName)) {
      // Повернення коштів ("Скасування. Döner Kebab"): зберігаємо префікс і категорію повернення
      const strippedRefundTarget = rawMerchantName
        .replace(/^скасування\.\s*/iu, "")
        .trim();
      const refundRule = strippedRefundTarget
        ? await applyMerchantRules(strippedRefundTarget, supabaseAdmin)
        : { merchant: strippedRefundTarget, ruleMatched: false };

      merchantName =
        refundRule.ruleMatched && /^скасування\./iu.test(rawMerchantName)
          ? `Скасування. ${refundRule.merchant}`
          : rawMerchantName;
      categoryName = "Повернення / Кешбек";
      ruleMatched = refundRule.ruleMatched;
    } else if (!isExpense) {
      // Вхідні перекази / доходи: не застосовуємо витратні евристики (EVA/Аптека тощо)
      const ruleMatch = await applyMerchantRules(
        rawMerchantName,
        supabaseAdmin
      );
      const isIncomeRule =
        ruleMatch.ruleMatched &&
        Boolean(
          ruleMatch.category && INCOME_CATEGORIES_SET.has(ruleMatch.category)
        );

      if (isIncomeRule && ruleMatch.category) {
        merchantName = ruleMatch.merchant;
        categoryName = ruleMatch.category;
        ruleMatched = true;
      } else if (/кешбек|cashback/iu.test(rawMerchantName)) {
        merchantName = rawMerchantName;
        categoryName = "Повернення / Кешбек";
      } else {
        merchantName = rawMerchantName;
        categoryName = INCOME_CATEGORIES_SET.has(mccCategory)
          ? mccCategory
          : "Інше";
      }
    } else {
      // Витрати: користувацькі merchant_rules -> POS fast heuristics -> MCC
      const ruleMatch = await applyMerchantRules(
        rawMerchantName,
        supabaseAdmin
      );
      const isNonPos = isNonPosMonobankTransaction(rawMerchantName, item.mcc);
      const fastMatch =
        ruleMatch.ruleMatched || isNonPos
          ? null
          : getFastMerchantMatch(rawMerchantName, cleanedMerchantName);

      ruleMatched = ruleMatch.ruleMatched;
      fastMatched = Boolean(fastMatch);
      categoryName =
        ruleMatch.category || fastMatch?.categoryName || mccCategory;
      merchantName = ruleMatch.ruleMatched
        ? ruleMatch.merchant
        : fastMatch?.cleanTitle || rawMerchantName;
    }

    // Обробка валютних операцій:
    // У Monobank API `amount` завжди у валюті рахунку (картки),
    // а `operationAmount` та `currencyCode` — у валюті самої транзакції!
    const rawCurrencyCode = Number(item.currencyCode) || 980;
    const opCurrency =
      typeof isoCodeToCurrencyOrNull === "function"
        ? isoCodeToCurrencyOrNull(rawCurrencyCode)
        : isoCodeToCurrency(rawCurrencyCode);

    const accountCurrencies = parseConfiguredAccountCurrencies(
      process.env.MONOBANK_ACCOUNT_CURRENCIES
    );
    const configuredAccountCurrency = accountId
      ? (accountCurrencies.get(accountId) ?? null)
      : null;

    const hasDifferentOpAmount =
      item.operationAmount != null &&
      Math.round(Math.abs(Number(item.operationAmount))) !==
        Math.round(Math.abs(rawAmount));

    let finalAmountUah = finalAmount;
    let originalAmount: number | null = null;
    let originalCurrency: string | null = null;

    if (configuredAccountCurrency && configuredAccountCurrency !== "UAH") {
      // Явно налаштована валютна картка (USD/EUR)
      originalAmount = hasDifferentOpAmount
        ? Math.abs(Number(item.operationAmount)) / 100
        : finalAmount;
      originalCurrency =
        (hasDifferentOpAmount ? opCurrency : configuredAccountCurrency) ??
        configuredAccountCurrency;
      const rate = await getCurrencyRate(configuredAccountCurrency);
      finalAmountUah = Math.round(finalAmount * rate * 100) / 100;
    } else if (hasDifferentOpAmount) {
      // Крос-бордер операція з гривневої картки: Monobank ВЖЕ списав `amount` у гривні!
      finalAmountUah = finalAmount;
      originalAmount = Math.abs(Number(item.operationAmount)) / 100;
      originalCurrency = opCurrency && opCurrency !== "UAH" ? opCurrency : null;
    } else if (opCurrency && opCurrency !== "UAH") {
      // Валютна картка Monobank при збігу operationAmount === amount (наприклад, $20 з USD-картки)
      originalAmount = finalAmount;
      originalCurrency = opCurrency;
      const rate = await getCurrencyRate(opCurrency);
      finalAmountUah = Math.round(finalAmount * rate * 100) / 100;
    }

    const externalId = `mono_${item.id}`;

    // Час транзакції передається як Unix timestamp в секундах
    const transactionDate = new Date(item.time * 1000).toISOString();

    const reconcileParams = {
      externalId,
      itemTimeIso: transactionDate,
      amountUah: finalAmountUah,
      originalAmount,
      originalCurrency,
      merchantName,
      rawMerchantName,
      categoryName,
      ruleMatched,
      fastMatched,
      type: transactionType,
      mcc: item.mcc,
    };

    // Дедуплікація з Apple Pay, якщо iOS Shortcut вже записав цю операцію кількома секундами раніше
    const syncResult = await reconcileMonobankWithApplePay(
      supabaseAdmin,
      reconcileParams
    );

    if (syncResult.alreadyExists || syncResult.matched) {
      if (
        isExpense &&
        syncResult.matched &&
        !syncResult.alreadyExists &&
        syncResult.currencyConvertedToUah
      ) {
        try {
          await checkDailyBudgetThreshold();
        } catch (err) {
          console.error("[Monobank Webhook] Budget alert error:", err);
        }
      }

      return NextResponse.json({
        success: true,
        deduplicated: true,
        id: syncResult.transaction?.id,
      });
    }

    // Запис у базу із захистом від дублікатів (upsert по external_id)
    const { data: inserted, error } = await supabaseAdmin
      .from("transactions")
      .upsert(
        {
          external_id: externalId,
          amount: finalAmountUah,
          currency: "UAH",
          original_amount: originalAmount,
          original_currency: originalCurrency,
          merchant_raw: merchantName,
          category_name: categoryName,
          source: "monobank",
          type: transactionType,
          created_at: transactionDate,
          metadata: {
            mono_merchant_raw: rawMerchantName,
            mono_mcc: item.mcc ?? null,
            classification_source: ruleMatched
              ? "rule_engine"
              : fastMatched
                ? "fast_heuristics"
                : "mcc_fallback",
          },
        },
        { onConflict: "external_id", ignoreDuplicates: true }
      )
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("[Monobank Webhook] Supabase insert error:", error);
    }

    if (inserted?.id) {
      await reconcilePostUpsertMonobankWithApplePay(
        supabaseAdmin,
        inserted.id,
        reconcileParams
      );
    }

    // Якщо це нова витрата — запускаємо перевірку ліміту та Telegram-алерт
    if (isExpense && inserted) {
      try {
        await checkDailyBudgetThreshold();
      } catch (err) {
        console.error("[Monobank Webhook] Budget alert error:", err);
      }
    }

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("[Monobank Webhook] Handling error:", error);
    // Повертаємо 200 лише для розпарсених повідомлень банку, щоб не блокувати чергу
    return NextResponse.json({ received: true });
  }
}
