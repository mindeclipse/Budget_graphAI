import { Transaction } from "@/types/finance";
import {
  getCycleDateRange,
  FALLBACK_BUDGET_LIMIT,
  getRollingHabitBaselineIso,
  applyCreatedAtOrderAndLimit,
} from "@/lib/cycle-utils";
import { SupabaseClient } from "@supabase/supabase-js";
import { getUsdRate } from "@/lib/currency";
import { buildUpcomingSchedule } from "@/lib/subscription-radar";
import {
  calculateWeightedCalendarPacing,
  getEffectiveTransactionExpense,
  UpcomingObligation,
} from "@/lib/pacing";

export { getAppUrl } from "@/lib/app-url";

export async function loadCyclePacingContext(
  supabase: Pick<SupabaseClient, "from"> | { from: (table: string) => unknown },
  now: Date
) {
  const client = supabase as SupabaseClient;
  // Отримуємо активний або останній цикл
  const { data: activeCycle } = await client
    .from("budget_cycles")
    .select("id, name, budget_limit, start_date, end_date, is_active")
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const cycleConfig =
    activeCycle ||
    (
      await client
        .from("budget_cycles")
        .select("id, name, budget_limit, start_date, end_date, is_active")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    ).data;

  const { startDate, endDate } = getCycleDateRange(cycleConfig, now);
  const totalBudgetLimit = Number(
    cycleConfig?.budget_limit || FALLBACK_BUDGET_LIMIT
  );

  // Ковзна базова лінія звичок (120 днів) + паралельне завантаження транзакцій, шаблонів та курсу
  const fetchStart = getRollingHabitBaselineIso(startDate, now);

  const [{ data: txs }, { data: recurring }, usdRate] = await Promise.all([
    applyCreatedAtOrderAndLimit(
      client
        .from("transactions")
        .select(
          "id, amount, currency, merchant_raw, category_name, source, type, created_at, exclude_from_budget, metadata, deleted_at"
        )
        .is("deleted_at", null)
        .gte("created_at", fetchStart)
        .lte("created_at", endDate.toISOString()),
      1000
    ),
    client
      .from("recurring_templates")
      .select(
        "id, title, amount, currency, day_of_month, is_active, category_name"
      )
      .eq("is_active", true),
    getUsdRate(),
  ]);

  const allValidTransactions = (txs || []) as Transaction[];

  const cycleTransactions = allValidTransactions.filter((t) => {
    const d = new Date(t.created_at);
    return d >= startDate && d <= endDate;
  });

  const schedule = buildUpcomingSchedule(
    recurring || [],
    cycleTransactions,
    usdRate,
    now
  );

  const upcomingObligations: UpcomingObligation[] = schedule.upcoming.map(
    (u) => ({
      title: u.title,
      amount:
        u.currency === "USD"
          ? Math.round(u.amount * usdRate)
          : Number(u.amount),
      day_of_month: u.day_of_month,
      is_paid: u.status === "paid",
    })
  );

  const currentExpenseTotal = cycleTransactions
    .filter((t) => !t.exclude_from_budget && t.type === "expense")
    .reduce((sum, t) => sum + getEffectiveTransactionExpense(t), 0);

  // Розрахунок зваженого темпу
  const pacing = calculateWeightedCalendarPacing(allValidTransactions, {
    now,
    startDate,
    endDate,
    totalBudgetLimit,
    currentExpenseTotal,
    upcomingObligations,
  });

  return {
    cycleConfig,
    startDate,
    endDate,
    totalBudgetLimit,
    allValidTransactions,
    cycleTransactions,
    upcomingObligations,
    pacing,
  };
}
