import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { verifySessionToken } from "@/lib/session";
import { timingSafeEqual, escapeLikePattern } from "@/lib/security";
import {
  calculateBalanceRounddown,
  creditSavingsGoal,
  ROUNDUP_DEFAULT_STEP,
  ROUNDUP_GOAL_NAME,
  ROUNDUP_CATEGORY_NAME,
  ROUNDUP_BALANCE_MERCHANT_PREFIX,
} from "@/lib/roundup-utils";
import { z } from "zod";

async function isAuthorized(req: NextRequest): Promise<boolean> {
  // 1. Bearer Token (Shortcuts / Cron)
  const authHeader = req.headers.get("authorization");
  const secretKey = process.env.APP_API_SECRET;
  if (
    secretKey &&
    authHeader &&
    timingSafeEqual(authHeader, `Bearer ${secretKey}`)
  ) {
    return true;
  }

  // 2. Cookie Session (Web UI)
  const cookieStore = await cookies();
  const session = cookieStore.get("finance_session")?.value;
  const { valid } = await verifySessionToken(session);
  return valid;
}

const balanceRoundupSchema = z.object({
  cardBalance: z
    .number()
    .positive("Баланс має бути більшим за нуль")
    .max(10_000_000, "Сума перевищує допустимий ліміт"),
  step: z.number().positive().max(1000).default(ROUNDUP_DEFAULT_STEP),
  goalName: z.string().trim().min(1).max(100).default(ROUNDUP_GOAL_NAME),
  source: z.string().trim().max(50).default("manual"),
});

export async function GET(req: NextRequest) {
  try {
    if (!(await isAuthorized(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabase = getSupabaseAdmin();
    const { data: goal } = await supabase
      .from("savings_goals")
      .select(
        "id, name, current_amount, target_amount, currency, target_date, created_at"
      )
      .eq("currency", "UAH")
      .ilike("name", `%${escapeLikePattern(ROUNDUP_GOAL_NAME)}%`)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();

    return NextResponse.json({
      roundupStep: ROUNDUP_DEFAULT_STEP,
      goalName: ROUNDUP_GOAL_NAME,
      goal: goal || null,
    });
  } catch (error: unknown) {
    console.error("[API roundup/balance GET error]:", error);
    return NextResponse.json(
      { error: "Помилка отримання даних автоокруглення" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!(await isAuthorized(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody = await req.json();
    const parsed = balanceRoundupSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { cardBalance, step, goalName, source } = parsed.data;
    const sweepAmount = calculateBalanceRounddown(cardBalance, step);

    if (sweepAmount <= 0) {
      return NextResponse.json({
        success: true,
        sweepAmount: 0,
        message: `Баланс (${cardBalance.toFixed(2)} ₴) вже округлений до ${step} ₴.`,
      });
    }

    const supabase = getSupabaseAdmin();
    const merchantRaw = `${ROUNDUP_BALANCE_MERCHANT_PREFIX}${goalName}`;

    // 1. Створюємо переказ округлення залишку в transactions
    const { data: tx, error: txErr } = await supabase
      .from("transactions")
      .insert({
        amount: sweepAmount,
        currency: "UAH",
        merchant_raw: merchantRaw,
        category_name: ROUNDUP_CATEGORY_NAME,
        source,
        type: "transfer",
        created_at: new Date().toISOString(),
        exclude_from_budget: false,
      })
      .select()
      .single();

    if (txErr) {
      console.error("[API roundup/balance POST tx error]:", txErr);
      throw new Error("Не вдалося створити транзакцію округлення залишку");
    }

    // 2. Атомарно оновлюємо скарбничку у savings_goals (без гонки lost-update)
    const goalRes = await creditSavingsGoal(supabase, goalName, sweepAmount);
    if (!goalRes.updated) {
      throw new Error("Не вдалося оновити баланс скарбнички");
    }

    const newGoalBalance = goalRes.newBalance ?? sweepAmount;
    const newCardBalance = Math.round((cardBalance - sweepAmount) * 100) / 100;

    return NextResponse.json({
      success: true,
      sweepAmount,
      newCardBalance,
      goalName,
      newGoalBalance,
      transactionId: tx.id,
    });
  } catch (error: unknown) {
    console.error("[API roundup/balance POST error]:", error);
    const devMsg = error instanceof Error ? error.message : "Помилка сервера";
    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV === "production"
            ? "Помилка обробки округлення залишку"
            : devMsg,
      },
      { status: 500 }
    );
  }
}
