import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getClientIp, timingSafeEqual } from "@/lib/security";
import { checkAiRateLimit } from "@/lib/rate-limiter";
import { parseFlexibleNumber } from "@/lib/normalize";
import { inputSchema } from "./schemas";
import { classifyMerchant } from "./service";
import {
  formatQuickSummary,
  computeSafeDailyBudget,
} from "@/lib/classify-formatter";
import { checkDailyBudgetThreshold } from "@/lib/budget-alerts";
import { processExpenseRoundup } from "@/lib/roundup-utils";
import { getCurrencyRate } from "@/lib/currency";
import {
  reconcileApplePayWithMonobank,
  reconcilePostInsertRaceWithMonobank,
  SyncCandidateRow,
} from "@/lib/monobank-apple-pay-sync";

export async function POST(req: NextRequest) {
  try {
    // 1. Внутрішня перевірка Bearer-токена (Defense-in-Depth)
    const authHeader = req.headers.get("authorization");
    const secretKey = process.env.APP_API_SECRET;

    if (
      !secretKey ||
      !authHeader ||
      !timingSafeEqual(authHeader, `Bearer ${secretKey}`)
    ) {
      return NextResponse.json(
        { error: "Unauthorized: Invalid or missing Bearer token" },
        { status: 401 }
      );
    }

    // 2. Захист квоти Gemini від зациклених викликів (макс. 60 / хв)
    const ip = getClientIp(req.headers);
    const rateLimit = checkAiRateLimit(`ai_classify_${ip}`, 60, 60 * 1000);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Забагато запитів класифікації. Зачекайте ${rateLimit.retryAfterSeconds} с.`,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimit.retryAfterSeconds || 60),
          },
        }
      );
    }

    const body = await req.json();

    // Підтримуємо обидва формати назви поля та гнучкий числовий парсер ("1 200,50" -> 1200.5)
    const rawMerchantInput = body.merchant_raw ?? body.rawMerchant;
    const parsedAmount = parseFlexibleNumber(body.amount);

    const validationResult = inputSchema.safeParse({
      rawMerchant: rawMerchantInput,
      amount: parsedAmount,
      currency: body.currency || "UAH",
      source: body.source || "apple_pay",
      type: body.type || "expense",
    });

    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Помилка валідації даних",
          details: validationResult.error.issues,
        },
        { status: 400 }
      );
    }

    const {
      rawMerchant: validMerchant,
      amount,
      currency,
      source,
      type,
    } = validationResult.data;

    const supabaseAdmin = getSupabaseAdmin();

    // Багатоешелонна класифікація: Правила в БД ➔ Евристики ➔ Gemini AI
    const { cleanTitle, categoryName, classificationSource, cleaned } =
      await classifyMerchant(supabaseAdmin, validMerchant, amount);

    const reconcileParams = {
      rawMerchant: validMerchant,
      cleanTitle,
      cleaned,
      categoryName,
      classificationSource,
      amount,
      currency,
      type,
    };

    const shouldSyncWithMonobank =
      source === "apple_pay" || source === "shortcut";
    const dbSource = source === "shortcut" ? "apple_pay" : source;

    // Дедуплікація: якщо Monobank webhook вже записав цю карткову покупку кілька секунд тому —
    // зливаємо збагачені дані замість створення дублікату
    let activeTx: SyncCandidateRow | null = null;
    let deduplicated = false;
    let skipRoundup = false;

    if (shouldSyncWithMonobank) {
      const preSync = await reconcileApplePayWithMonobank(
        supabaseAdmin,
        reconcileParams
      );
      if (preSync.matched && preSync.transaction) {
        activeTx = preSync.transaction;
        deduplicated = true;
        skipRoundup = Boolean(preSync.alreadyHasRoundup);
      }
    }

    if (!activeTx) {
      let insertAmount = amount;
      let insertCurrency = currency;
      let originalAmount: number | null = null;
      let originalCurrency: string | null = null;

      if (currency !== "UAH") {
        const rate = await getCurrencyRate(currency);
        if (rate > 0) {
          insertAmount = Math.round(amount * rate * 100) / 100;
          insertCurrency = "UAH";
          originalAmount = amount;
          originalCurrency = currency;
        }
      }

      const { data: insertedTx, error: insertError } = await supabaseAdmin
        .from("transactions")
        .insert({
          amount: insertAmount,
          currency: insertCurrency,
          original_amount: originalAmount,
          original_currency: originalCurrency,
          merchant_raw: cleanTitle || cleaned || validMerchant,
          category_name: categoryName,
          source: dbSource,
          type,
          created_at: new Date().toISOString(),
          exclude_from_budget: false,
          metadata: {
            raw_merchant: validMerchant,
            classification_source: classificationSource,
          },
        })
        .select()
        .single();

      if (insertError || !insertedTx) {
        console.error("Supabase insert error:", insertError);
        throw new Error(`Помилка запису транзакції`);
      }

      activeTx = insertedTx as SyncCandidateRow;

      // Пост-перевірка на одночасний race з Monobank webhook
      if (shouldSyncWithMonobank) {
        const raceSync = await reconcilePostInsertRaceWithMonobank(
          supabaseAdmin,
          activeTx,
          reconcileParams
        );
        if (raceSync.matched && raceSync.transaction) {
          activeTx = raceSync.transaction;
          deduplicated = true;
          skipRoundup = Boolean(raceSync.alreadyHasRoundup);
        }
      }
    }

    const effectiveAmount = Number(activeTx.amount ?? amount);
    const effectiveCurrency = String(activeTx.currency || currency);
    const activeMeta =
      activeTx.metadata && typeof activeTx.metadata === "object"
        ? (activeTx.metadata as Record<string, unknown>)
        : {};
    const effectiveClassificationSource =
      typeof activeMeta.classification_source === "string"
        ? activeMeta.classification_source
        : classificationSource;

    // Паралельний розрахунок автоокруглення та щоденного ліміту
    const [roundupResult, dailyBudget] = await Promise.all([
      type === "expense" && effectiveCurrency === "UAH" && !skipRoundup
        ? processExpenseRoundup(supabaseAdmin, {
            parentTxId: activeTx.id,
            amount: effectiveAmount,
            currency: effectiveCurrency,
            source: dbSource,
          }).catch((roundupErr) => {
            console.error("Auto-roundup failed gracefully:", roundupErr);
            return null;
          })
        : Promise.resolve(null),
      computeSafeDailyBudget(supabaseAdmin).catch((budgetErr) => {
        console.error("computeSafeDailyBudget failed gracefully:", budgetErr);
        return null;
      }),
    ]);

    const finalTitle = activeTx.merchant_raw || cleanTitle;
    const finalCategory = activeTx.category_name || categoryName;

    const quickSummary = formatQuickSummary(
      finalTitle,
      effectiveAmount,
      finalCategory,
      dailyBudget,
      roundupResult?.roundupAmount,
      effectiveCurrency
    );

    // Перевірка денного ліміту для Telegram з надійним await
    if (type === "expense" && dailyBudget) {
      try {
        await checkDailyBudgetThreshold(undefined, undefined, dailyBudget);
      } catch (alertErr) {
        console.error("[Classify API] Daily budget alert error:", alertErr);
      }
    }

    // Повертаємо розширену відповідь для Apple Shortcuts
    return NextResponse.json({
      success: true,
      id: activeTx.id,
      deduplicated,
      cleanTitle: finalTitle,
      categoryName: finalCategory,
      amount: effectiveAmount,
      currency: effectiveCurrency,
      source: effectiveClassificationSource,
      safeDailyRemaining: dailyBudget?.todayRemaining ?? null,
      todayRemaining: dailyBudget?.todayRemaining ?? null,
      todayTarget: dailyBudget?.todayTarget ?? null,
      todaySpent: dailyBudget?.todaySpent ?? null,
      cycleRemaining: dailyBudget?.cycleRemaining ?? null,
      daysRemaining: dailyBudget?.daysRemaining ?? null,
      quickSummary,
      roundup: roundupResult
        ? {
            amount: roundupResult.roundupAmount,
            currency: "UAH",
            goalName: roundupResult.goalName,
            transactionId: roundupResult.roundupTxId,
            newGoalBalance: roundupResult.newGoalBalance,
          }
        : null,
    });
  } catch (error: unknown) {
    console.error("Classify & Ingest API error:", error);
    const errMessage =
      error instanceof Error ? error.message : "Помилка обробки транзакції";
    return NextResponse.json(
      {
        success: false,
        error:
          process.env.NODE_ENV === "production"
            ? "Помилка обробки транзакції"
            : errMessage || "Помилка обробки транзакції",
      },
      { status: 500 }
    );
  }
}
