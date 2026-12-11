import { SupabaseClient } from "@supabase/supabase-js";
import { ROUNDUP_GOAL_NAME } from "@/lib/roundup-utils";
import { loadUnifiedFinancialContext } from "@/lib/ai-context";
import { FinancialAssistantContext } from "./types";

/**
 * Завантажує та структурує повний фінансовий контекст користувача із Supabase
 * через єдиний паралельний завантажувач (`loadUnifiedFinancialContext`) — без дублювання SQL-запитів.
 */
export async function loadFinancialAssistantContext(
  supabaseAdmin: Pick<SupabaseClient, "from">,
  now: Date = new Date()
): Promise<FinancialAssistantContext> {
  const unified = await loadUnifiedFinancialContext(supabaseAdmin, {
    now,
    recentTransactionsLimit: 60,
  });

  const cushionGoal = unified.savingsGoals.find(
    (g) =>
      g.name.toLowerCase().includes("подушка") ||
      g.name.toLowerCase() === ROUNDUP_GOAL_NAME.toLowerCase()
  );

  const otherGoals = unified.savingsGoals
    .filter((g) => g.id !== cushionGoal?.id)
    .map((g) => ({
      name: g.name,
      amount: g.currentAmount,
      currency: g.currency,
    }));

  const categoryStats: Record<string, { total: number; count: number }> = {};
  for (const c of unified.categories) {
    categoryStats[c.name] = { total: c.spentUah, count: c.count };
  }

  return {
    cycle: {
      name: unified.cycle.name,
      startDate: unified.cycle.startDateIso,
      endDate: unified.cycle.endDateIso,
      daysTotal: unified.cycle.daysTotal,
      daysPassed: unified.cycle.daysPassed,
      daysRemaining: unified.cycle.daysRemaining,
    },
    budget: {
      totalBudgetLimit: unified.budget.totalBudgetLimit,
      currentExpenseTotal: unified.budget.totalSpent,
      discretionaryRemaining: unified.budget.discretionaryRemaining,
      reservedObligationsTotal: unified.budget.unpaidRecurringTotal,
    },
    pacing: {
      safeWeekdaySpend: unified.pacing.safeWeekdaySpend,
      safeWeekendSpend: unified.pacing.safeWeekendSpend,
      flatDailySpend: unified.pacing.flatDailySpend,
      statusLabel: unified.pacing.statusLabel,
      advice: unified.pacing.advice,
    },
    surplusProjection: {
      projectedSurplusAmount: unified.pacing.projectedSurplusUah,
      projectedDeficitAmount: unified.pacing.projectedDeficitUah,
      summaryText:
        unified.pacing.projectedSurplusUah > 0
          ? `Очікуваний профіцит: +${unified.pacing.projectedSurplusUah} ₴`
          : unified.pacing.projectedDeficitUah > 100
            ? `Ризик дефіциту: -${unified.pacing.projectedDeficitUah} ₴`
            : "У межах плану",
    },
    cushion: {
      currentAmount: cushionGoal?.currentAmount ?? 0,
      targetAmount: cushionGoal?.targetAmount ?? null,
      monthRoundupAmount: unified.roundup.monthAmountUah,
      totalRoundupAmount: unified.roundup.totalAmountUah,
    },
    otherGoals,
    subscriptions: unified.upcomingSubscriptions.map((u) => ({
      title: u.title,
      amount: u.amount,
      currency: u.currency,
      day_of_month: u.dayOfMonth,
      status: u.status,
    })),
    categoryStats,
    topPurchases: unified.topPurchases,
    recentTransactions: unified.recentTransactions.map((t) => ({
      date: t.date,
      amount: t.amount,
      merchant: t.merchant,
      category: t.category,
      type: t.type,
      note: t.comment,
      amortization: t.amortizationMonths
        ? {
            months: t.amortizationMonths,
            monthly_amount: t.amortizationMonthlyAmount,
          }
        : undefined,
      is_emergency: t.isEmergency,
    })),
    wealthSnapshot: unified.wealthSnapshot,
    aiMemories: unified.aiMemories,
    unifiedContext: unified,
    kyivNowStr: unified.kyivNowStr,
  };
}
