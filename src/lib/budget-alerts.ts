import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { sendTelegramMessage } from "@/lib/telegram";
import {
  computeSafeDailyBudget,
  getKyivDateString,
  DailyBudgetInfo,
} from "@/lib/classify-formatter";
import { SupabaseClient } from "@supabase/supabase-js";

/**
 * Безпечно перевіряє наявність запису в budget_alerts без падіння з PGRST116 (limit(1)).
 */
export async function hasRecordedBudgetAlert(
  supabase: Pick<SupabaseClient, "from">,
  filters: { alertType: string; alertDate?: string }
): Promise<boolean> {
  try {
    const table = supabase.from("budget_alerts");
    if (!table || typeof table.select !== "function") return false;

    let query: unknown = table.select("id");
    const chain = query as {
      eq?: (col: string, val: string) => unknown;
      order?: (col: string, opts: { ascending: boolean }) => unknown;
      limit?: (n: number) => unknown;
      maybeSingle?: () => Promise<{ data?: unknown; error?: unknown }>;
    };

    if (typeof chain.eq === "function") {
      query = chain.eq("alert_type", filters.alertType);
    }
    if (filters.alertDate && typeof (query as typeof chain).eq === "function") {
      query = (query as typeof chain).eq!("alert_date", filters.alertDate);
    }
    if (typeof (query as typeof chain).order === "function") {
      query = (query as typeof chain).order!("id", { ascending: false });
    }
    if (typeof (query as typeof chain).limit === "function") {
      query = (query as typeof chain).limit!(1);
    }
    const finalChain = query as typeof chain;
    if (typeof finalChain.maybeSingle !== "function") return false;

    const { data, error } = await finalChain.maybeSingle();
    if (error && (error as { code?: string }).code === "PGRST116") {
      // Якщо повернулось >1 рядка, це означає, що алерт точно вже існує
      return true;
    }
    return Boolean(data);
  } catch {
    return false;
  }
}

/**
 * Ідемпотентно фіксує відправлений алерт у budget_alerts без падіння на 23505 при ?force=true.
 */
export async function recordBudgetAlert(
  supabase: Pick<SupabaseClient, "from">,
  alertDate: string,
  alertType: string
): Promise<void> {
  try {
    const table = supabase.from("budget_alerts") as unknown as {
      upsert?: (
        row: { alert_date: string; alert_type: string },
        opts: { onConflict: string; ignoreDuplicates?: boolean }
      ) => Promise<unknown>;
      insert?: (row: {
        alert_date: string;
        alert_type: string;
      }) => Promise<unknown>;
    };
    if (typeof table.upsert === "function") {
      await table.upsert(
        { alert_date: alertDate, alert_type: alertType },
        { onConflict: "alert_date,alert_type", ignoreDuplicates: true }
      );
    } else if (typeof table.insert === "function") {
      await table.insert({ alert_date: alertDate, alert_type: alertType });
    }
  } catch (err) {
    console.warn("[BudgetAlert] Could not record alert:", err);
  }
}

export function formatBudgetAlertMessage(params: {
  alertType: "daily_warning" | "daily_exceeded";
  totalSpentToday: number;
  safeDailySpend: number;
  daysRemaining: number;
  cycleRemaining: number;
  recurringTotal: number;
}): string {
  const percentSpent =
    params.safeDailySpend > 0
      ? Math.round((params.totalSpentToday / params.safeDailySpend) * 100)
      : 100;

  const title =
    params.alertType === "daily_exceeded"
      ? `⚠️ <b>Увага: денний ліміт перевищено!</b>`
      : `⚠️ <b>Увага: наближення до денного ліміту!</b>`;

  return [
    title,
    ``,
    `💸 Витрачено за сьогодні: <b>${params.totalSpentToday.toFixed(2)} ₴</b> (${percentSpent}% від норми)`,
    `🎯 Безпечний ліміт на день: <b>${params.safeDailySpend.toFixed(2)} ₴</b>`,
    ``,
    `📉 Вільний залишок на <b>${params.daysRemaining} дн.</b>: <b>${params.cycleRemaining.toFixed(2)} ₴</b>`,
    `🔒 Зарезервовано на постійні витрати: <b>${params.recurringTotal.toLocaleString("uk-UA").replace(/\u00A0/g, " ")} ₴</b>`,
  ].join("\n");
}

export async function checkDailyBudgetThreshold(
  customBudgetLimit?: number,
  testNow: Date = new Date(),
  precomputedDailyBudget?: DailyBudgetInfo | null,
  supabaseInstance?:
    Pick<SupabaseClient, "from"> | { from: (table: string) => unknown }
): Promise<{
  alerted: boolean;
  alertType?: "daily_warning" | "daily_exceeded";
  totalSpentToday?: number;
  safeDailySpend?: number;
  reason?: string;
  error?: unknown;
}> {
  try {
    const now = testNow;
    const kyivTodayStr = getKyivDateString(now);

    const dailyInfo =
      precomputedDailyBudget !== undefined
        ? precomputedDailyBudget
        : await computeSafeDailyBudget(
            (supabaseInstance || getSupabaseAdmin()) as SupabaseClient,
            now,
            customBudgetLimit
          );

    if (!dailyInfo) {
      return { alerted: false, reason: "no_daily_info" };
    }

    const safeDailySpend = dailyInfo.todayTarget;
    const totalSpentToday = dailyInfo.todaySpent;
    const threshold85 = safeDailySpend * 0.85;

    // Визначаємо необхідний рівень сповіщення
    let targetAlertType: "daily_warning" | "daily_exceeded" | null = null;
    if (
      totalSpentToday > 0 &&
      (safeDailySpend <= 0 || totalSpentToday >= safeDailySpend)
    ) {
      targetAlertType = "daily_exceeded";
    } else if (
      safeDailySpend > 0 &&
      totalSpentToday >= threshold85 &&
      totalSpentToday > 0
    ) {
      targetAlertType = "daily_warning";
    }

    if (!targetAlertType) {
      return {
        alerted: false,
        reason: "below_threshold",
        totalSpentToday,
        safeDailySpend,
      };
    }

    const supabase = (supabaseInstance || getSupabaseAdmin()) as SupabaseClient;

    // Перевірка дедуплікації в базі даних (уникаємо спаму в Telegram)
    const { data: existingAlerts, error: alertFetchErr } = await supabase
      .from("budget_alerts")
      .select("alert_type")
      .eq("alert_date", kyivTodayStr);

    if (alertFetchErr) {
      console.error("[BudgetAlert] Error fetching alerts:", alertFetchErr);
    }

    const recordedTypes = (
      (existingAlerts || []) as Array<{ alert_type: string }>
    ).map((a) => a.alert_type);

    if (targetAlertType === "daily_exceeded") {
      if (recordedTypes.includes("daily_exceeded")) {
        return {
          alerted: false,
          reason: "already_exceeded_notified_today",
          totalSpentToday,
          safeDailySpend,
        };
      }
    } else if (targetAlertType === "daily_warning") {
      if (
        recordedTypes.includes("daily_warning") ||
        recordedTypes.includes("daily_85_percent") ||
        recordedTypes.includes("daily_exceeded")
      ) {
        return {
          alerted: false,
          reason: "already_warning_or_exceeded_notified_today",
          totalSpentToday,
          safeDailySpend,
        };
      }
    }

    const message = formatBudgetAlertMessage({
      alertType: targetAlertType,
      totalSpentToday,
      safeDailySpend,
      daysRemaining: dailyInfo.daysRemaining,
      cycleRemaining: dailyInfo.cycleRemaining,
      recurringTotal: dailyInfo.recurringTotal || 0,
    });

    const sent = await sendTelegramMessage(message);

    if (sent) {
      await recordBudgetAlert(supabase, kyivTodayStr, targetAlertType);
      console.log(
        `[BudgetAlert] Telegram notification (${targetAlertType}) successfully sent.`
      );
      return {
        alerted: true,
        alertType: targetAlertType,
        totalSpentToday,
        safeDailySpend,
      };
    }

    return {
      alerted: false,
      reason: "telegram_send_failed",
      totalSpentToday,
      safeDailySpend,
    };
  } catch (err: unknown) {
    console.error("[BudgetAlert] Unexpected error:", err);
    return { alerted: false, error: err };
  }
}
