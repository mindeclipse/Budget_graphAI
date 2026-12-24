import { SupabaseClient } from "@supabase/supabase-js";
import { BudgetCycle, TransactionMetadata } from "@/types/finance";
import { loadWealthSnapshotContext } from "@/lib/wealth-snapshot";
import { getKyivDateString } from "@/lib/date-kyiv";
import { DEFAULT_CYCLE_DURATION_DAYS } from "@/lib/cycle-utils";
import { sanitizePromptText } from "@/lib/ai-context/sanitize";
import { AI_TOOL_NAMES } from "./declarations";
import { simulateCapitalProjection } from "./projection";
import {
  execPortfolioAndYieldDetails,
  execSavingsGoalsDetails,
  execWishlistAndAssetsRoi,
} from "./wealth-tools";
import {
  execBudgetAndCategoriesDetails,
  execSubscriptionsAndCalendar,
} from "./budget-tools";

type ToolArgs = Record<string, unknown>;

const ALLOWED_TX_TYPES = new Set([
  "expense",
  "income",
  "investment",
  "transfer",
  "all",
]);

async function execSearchTransactionsHistory(
  args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const queryText =
    typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
  const categoryText =
    typeof args.category === "string" ? args.category.trim().toLowerCase() : "";
  const tagText =
    typeof args.tag === "string"
      ? args.tag.trim().replace(/^#+/, "").toLowerCase()
      : "";
  const txType =
    typeof args.type === "string" && ALLOWED_TX_TYPES.has(args.type)
      ? args.type
      : "expense";
  const monthsBack = Math.max(
    1,
    Math.min(36, Math.round(Number(args.monthsBack) || 6))
  );

  const now = new Date();
  const fromDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1)
  );

  const matched: Array<{
    id?: number;
    amount: number;
    merchant_raw: string;
    category_name: string;
    type: string;
    created_at: string;
    exclude_from_budget?: boolean;
  }> = [];

  const CHUNK = 1000;
  let offset = 0;
  while (offset < 10000) {
    let q = supabase
      .from("transactions")
      ?.select(
        "id, amount, merchant_raw, category_name, type, created_at, exclude_from_budget, tags, metadata"
      )
      ?.is("deleted_at", null)
      ?.gte("created_at", fromDate.toISOString());

    if (!q) break;

    if (txType !== "all") {
      q = q.eq("type", txType);
    }
    // Фільтр exclude_from_budget=false застосовуємо ЛИШЕ для звичайних витрат без тег-фільтра,
    // щоб не ламати пошук доходів, інвестицій, переказів та тег-проєктів.
    if (txType === "expense" && !tagText) {
      q = q.eq("exclude_from_budget", false);
    }

    q = q
      .order("created_at", { ascending: false })
      .range(offset, offset + CHUNK - 1);

    const { data, error } = await q;
    if (error || !data || data.length === 0) break;

    for (const row of data as Array<{
      id?: number;
      amount: number;
      merchant_raw: string;
      category_name: string;
      type: string;
      created_at: string;
      exclude_from_budget?: boolean;
      tags?: string[] | null;
      metadata?: TransactionMetadata | null;
    }>) {
      const mLower = (row.merchant_raw || "").toLowerCase();
      const cLower = (row.category_name || "").toLowerCase();
      const commentLower = String(
        row.metadata?.comment || row.metadata?.note || ""
      ).toLowerCase();
      const rowTags = Array.isArray(row.tags)
        ? row.tags.map((tg) => String(tg).toLowerCase())
        : [];

      if (
        queryText &&
        !mLower.includes(queryText) &&
        !cLower.includes(queryText) &&
        !commentLower.includes(queryText)
      ) {
        continue;
      }
      if (categoryText && !cLower.includes(categoryText)) {
        continue;
      }
      if (tagText && !rowTags.some((tg) => tg.includes(tagText))) {
        continue;
      }

      matched.push({
        id: row.id,
        amount: Number(row.amount) || 0,
        merchant_raw: sanitizePromptText(row.merchant_raw || "Невідомо", 60),
        category_name: sanitizePromptText(row.category_name || "Інше", 50),
        type: row.type || "expense",
        created_at: row.created_at,
        exclude_from_budget: Boolean(row.exclude_from_budget),
      });
    }

    if (data.length < CHUNK) break;
    offset += data.length;
  }

  const totalAmountUah = Math.round(matched.reduce((s, t) => s + t.amount, 0));
  const count = matched.length;
  const avgCheckUah = count > 0 ? Math.round(totalAmountUah / count) : 0;

  const byMonth: Record<string, number> = {};
  const byMerchant: Record<string, { amount: number; count: number }> = {};

  for (const t of matched) {
    const monthKey = getKyivDateString(new Date(t.created_at)).slice(0, 7);
    byMonth[monthKey] = Math.round((byMonth[monthKey] || 0) + t.amount);
    const mKey = t.merchant_raw;
    if (!byMerchant[mKey]) byMerchant[mKey] = { amount: 0, count: 0 };
    byMerchant[mKey].amount = Math.round(byMerchant[mKey].amount + t.amount);
    byMerchant[mKey].count += 1;
  }

  const monthlyBreakdown = Object.entries(byMonth)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-18)
    .map(([month, amountUah]) => ({ month, amountUah }));

  const topMerchants = Object.entries(byMerchant)
    .sort((a, b) => b[1].amount - a[1].amount)
    .slice(0, 8)
    .map(([merchant, stats]) => ({
      merchant,
      amountUah: stats.amount,
      count: stats.count,
    }));

  return {
    monthsBack,
    filter: {
      query: queryText || null,
      category: categoryText || null,
      tag: tagText || null,
      type: txType,
    },
    totalAmountUah,
    count,
    avgCheckUah,
    monthlyBreakdown,
    topMerchants,
    recentMatches: matched.slice(0, 15),
  };
}

async function execCycleHistoryTrend(
  args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const limitCycles = Math.max(
    2,
    Math.min(12, Math.round(Number(args.limitCycles) || 6))
  );

  const [cyclesRes, snapshotsRes] = await Promise.all([
    Promise.resolve(
      supabase
        .from("budget_cycles")
        ?.select("id, name, start_date, end_date, budget_limit, is_active")
        ?.order("start_date", { ascending: false })
        ?.limit(limitCycles)
    ).catch(() => ({ data: [] as BudgetCycle[] })),
    Promise.resolve(
      supabase
        .from("net_worth_snapshots")
        ?.select(
          "snapshot_date, snapshot_type, net_worth_uah, investments_uah, savings_uah, weighted_yield_pct, passive_income_monthly_uah, runway_months"
        )
        ?.order("snapshot_date", { ascending: false })
        ?.limit(10)
    ).catch(() => ({ data: [] })),
  ]);

  const cycles = ((cyclesRes?.data || []) as BudgetCycle[]).reverse();
  if (cycles.length === 0) {
    return { cycles: [], netWorthSnapshots: snapshotsRes?.data || [] };
  }

  const earliestStart = cycles[0].start_date;
  const txRes = await supabase
    .from("transactions")
    ?.select("amount, created_at, type, exclude_from_budget")
    ?.is("deleted_at", null)
    ?.gte("created_at", earliestStart)
    ?.limit(5000);

  const txs = (txRes?.data || []) as Array<{
    amount: number;
    created_at: string;
    type: string;
    exclude_from_budget: boolean;
  }>;

  const cycleStats = cycles.map((c) => {
    const startMs = new Date(c.start_date).getTime();
    const endMs = c.end_date
      ? new Date(c.end_date).getTime()
      : c.is_active
        ? Date.now()
        : startMs + DEFAULT_CYCLE_DURATION_DAYS * 24 * 60 * 60 * 1000;

    let spent = 0;
    let invested = 0;
    for (const t of txs) {
      const tm = new Date(t.created_at).getTime();
      if (tm < startMs || tm > endMs) continue;
      if (t.type === "expense" && !t.exclude_from_budget) {
        spent += Number(t.amount) || 0;
      } else if (t.type === "investment") {
        invested += Number(t.amount) || 0;
      }
    }

    const limit = Number(c.budget_limit) || 0;
    return {
      name: sanitizePromptText(c.name, 60),
      startDate: c.start_date.slice(0, 10),
      endDate: c.end_date ? c.end_date.slice(0, 10) : "активний",
      isActive: Boolean(c.is_active),
      budgetLimitUah: Math.round(limit),
      spentUah: Math.round(spent),
      surplusUah: Math.round(limit - spent),
      investedUah: Math.round(invested),
    };
  });

  return {
    cycles: cycleStats,
    netWorthSnapshots: snapshotsRes?.data || [],
  };
}

async function execSimulateCapitalProjection(
  args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const snapshot = await loadWealthSnapshotContext(supabase, {
    snapshotType: "cycle",
  });

  const months = Math.max(
    1,
    Math.min(60, Math.round(Number(args.months) || 12))
  );
  const monthlyContributionUah = Number(args.monthlyContributionUah) || 0;
  const oneTimeChangeUah = Number(args.oneTimeChangeUah) || 0;

  const currentInvestmentsUah = snapshot?.investmentsUah || 0;
  const currentSavingsUah = snapshot?.savingsUah || 0;

  // Симулятор нараховує дохідність суто на інвестиції (inv * monthlyRate),
  // тому передаємо investmentsOnlyYieldPct, а не розбавлену кешем weightedYieldPct!
  const portfolioInvestmentsYield =
    snapshot?.investmentsOnlyYieldPct && snapshot.investmentsOnlyYieldPct > 0
      ? snapshot.investmentsOnlyYieldPct
      : snapshot?.weightedYieldPct && snapshot.weightedYieldPct > 0
        ? snapshot.weightedYieldPct
        : 12;

  const baseAnnualYieldPct =
    args.annualYieldPct != null &&
    Number.isFinite(Number(args.annualYieldPct)) &&
    Number(args.annualYieldPct) >= 0
      ? Number(args.annualYieldPct)
      : portfolioInvestmentsYield;

  const projection = simulateCapitalProjection({
    currentInvestmentsUah,
    currentSavingsUah,
    baseAnnualYieldPct,
    months,
    monthlyContributionUah,
    oneTimeChangeUah,
    avgMonthlyBurnUah: snapshot?.avgCycleSpendUah,
  });

  return {
    ...projection,
    usedInvestmentsYieldPct: baseAnnualYieldPct,
    portfolioWeightedYieldPct: snapshot?.weightedYieldPct ?? null,
    avgHistoricalCycleSpendUah: snapshot?.avgCycleSpendUah || null,
    currentRunwayMonths: snapshot?.runwayMonths || null,
  };
}

/**
 * Безпечний read-only виконавець викликів інструментів Gemini Function Calling.
 */
export async function executeAiTool(
  toolName: string,
  args: ToolArgs | undefined,
  supabase: Pick<SupabaseClient, "from">
): Promise<Record<string, unknown>> {
  const safeArgs = args && typeof args === "object" ? args : {};

  try {
    switch (toolName) {
      case AI_TOOL_NAMES.PORTFOLIO_YIELD_DETAILS:
        return await execPortfolioAndYieldDetails(safeArgs, supabase);
      case AI_TOOL_NAMES.SAVINGS_GOALS_DETAILS:
        return await execSavingsGoalsDetails(safeArgs, supabase);
      case AI_TOOL_NAMES.BUDGET_AND_CATEGORIES:
        return await execBudgetAndCategoriesDetails(safeArgs, supabase);
      case AI_TOOL_NAMES.WISHLIST_AND_ROI:
        return await execWishlistAndAssetsRoi(safeArgs, supabase);
      case AI_TOOL_NAMES.UPCOMING_CAPITAL_EVENTS:
      case "get_upcoming_capital_events":
        return await execSubscriptionsAndCalendar(safeArgs, supabase);
      case AI_TOOL_NAMES.SEARCH_TRANSACTIONS:
        return await execSearchTransactionsHistory(safeArgs, supabase);
      case AI_TOOL_NAMES.CYCLE_HISTORY_TREND:
        return await execCycleHistoryTrend(safeArgs, supabase);
      case AI_TOOL_NAMES.SIMULATE_PROJECTION:
        return await execSimulateCapitalProjection(safeArgs, supabase);
      default:
        return { error: `Unknown read-only tool: ${toolName}` };
    }
  } catch (err) {
    console.warn(`[AI Tool ${toolName}] execution failed:`, err);
    return {
      error: "Тимчасова помилка виконання інструменту",
    };
  }
}
