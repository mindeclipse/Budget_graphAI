import { SupabaseClient } from "@supabase/supabase-js";
import { BudgetCycle, InvestmentAsset } from "@/types/finance";
import { loadWealthSnapshotContext } from "@/lib/wealth-snapshot";
import { convertToUah, DEFAULT_RATES } from "@/lib/portfolio-analytics";
import { getCommercialRates } from "@/lib/currency";
import { getKyivDateString } from "@/lib/date-kyiv";
import { DEFAULT_CYCLE_DURATION_DAYS } from "@/lib/cycle-utils";
import { AI_TOOL_NAMES } from "./declarations";
import { simulateCapitalProjection } from "./projection";

type ToolArgs = Record<string, unknown>;

async function execSearchTransactionsHistory(
  args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const queryText =
    typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
  const categoryText =
    typeof args.category === "string" ? args.category.trim().toLowerCase() : "";
  const monthsBack = Math.max(
    1,
    Math.min(36, Math.round(Number(args.monthsBack) || 6))
  );

  const now = new Date();
  const fromDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1)
  );

  const matched: Array<{
    amount: number;
    merchant_raw: string;
    category_name: string;
    created_at: string;
  }> = [];

  const CHUNK = 1000;
  let offset = 0;
  while (offset < 10000) {
    const q = supabase
      .from("transactions")
      ?.select("amount, merchant_raw, category_name, created_at")
      ?.eq("type", "expense")
      ?.eq("exclude_from_budget", false)
      ?.is("deleted_at", null)
      ?.gte("created_at", fromDate.toISOString())
      ?.order("created_at", { ascending: false })
      ?.range(offset, offset + CHUNK - 1);

    if (!q) break;
    const { data, error } = await q;
    if (error || !data || data.length === 0) break;

    for (const row of data as Array<{
      amount: number;
      merchant_raw: string;
      category_name: string;
      created_at: string;
    }>) {
      const mLower = (row.merchant_raw || "").toLowerCase();
      const cLower = (row.category_name || "").toLowerCase();
      if (
        queryText &&
        !mLower.includes(queryText) &&
        !cLower.includes(queryText)
      ) {
        continue;
      }
      if (categoryText && !cLower.includes(categoryText)) {
        continue;
      }
      matched.push({
        amount: Number(row.amount) || 0,
        merchant_raw: row.merchant_raw || "Невідомо",
        category_name: row.category_name || "Інше",
        created_at: row.created_at,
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
    .map(([month, amountUah]) => ({ month, amountUah }));

  const topMerchants = Object.entries(byMerchant)
    .sort((a, b) => b[1].amount - a[1].amount)
    .slice(0, 5)
    .map(([merchant, stats]) => ({
      merchant,
      amountUah: stats.amount,
      count: stats.count,
    }));

  return {
    monthsBack,
    filter: { query: queryText || null, category: categoryText || null },
    totalAmountUah,
    count,
    avgCheckUah,
    monthlyBreakdown,
    topMerchants,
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
          "snapshot_date, snapshot_type, net_worth_uah, passive_income_monthly_uah, runway_months"
        )
        ?.order("snapshot_date", { ascending: false })
        ?.limit(8)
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
      } else if (t.type === "investment" && !t.exclude_from_budget) {
        invested += Number(t.amount) || 0;
      }
    }

    const limit = Number(c.budget_limit) || 0;
    return {
      name: c.name,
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
  const baseAnnualYieldPct =
    args.annualYieldPct !== undefined && Number(args.annualYieldPct) >= 0
      ? Number(args.annualYieldPct)
      : snapshot?.weightedYieldPct || 14;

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
    avgHistoricalCycleSpendUah: snapshot?.avgCycleSpendUah || null,
    currentRunwayMonths: snapshot?.runwayMonths || null,
  };
}

async function execUpcomingCapitalEvents(
  args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const daysAhead = Math.max(
    7,
    Math.min(90, Math.round(Number(args.daysAhead) || 45))
  );
  const now = new Date();
  const todayIso = getKyivDateString(now);
  const horizonIso = getKyivDateString(
    new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000)
  );

  const [invRes, calRes, rates] = await Promise.all([
    Promise.resolve(
      supabase
        .from("investments")
        ?.select(
          "id, asset_name, asset_type, current_value, currency, maturity_date, coupons, is_archived"
        )
        ?.eq("is_archived", false)
    ).catch(() => ({ data: [] as InvestmentAsset[] })),
    Promise.resolve(
      supabase
        .from("financial_events")
        ?.select("title, event_date, amount, currency, category, is_completed")
        ?.gte("event_date", todayIso)
        ?.lte("event_date", horizonIso)
        ?.eq("is_completed", false)
        ?.order("event_date", { ascending: true })
    ).catch(() => ({ data: [] })),
    getCommercialRates().catch(() => DEFAULT_RATES),
  ]);

  const events: Array<{
    date: string;
    type: string;
    title: string;
    amountUah: number | null;
  }> = [];

  let hasReit = false;
  for (const inv of (invRes?.data || []) as InvestmentAsset[]) {
    if (inv.asset_type === "reit" && Number(inv.current_value) > 0) {
      hasReit = true;
    }

    if (Array.isArray(inv.coupons)) {
      for (const c of inv.coupons) {
        const d = typeof c?.date === "string" ? c.date.slice(0, 10) : "";
        if (d >= todayIso && d <= horizonIso) {
          events.push({
            date: d,
            type: "ovdp_coupon",
            title: `Купон ${inv.asset_name}`,
            amountUah: Math.round(
              convertToUah(Number(c.amount) || 0, inv.currency, rates)
            ),
          });
        }
      }
    }

    if (inv.maturity_date) {
      const mDate = inv.maturity_date.slice(0, 10);
      if (mDate >= todayIso && mDate <= horizonIso) {
        events.push({
          date: mDate,
          type: "maturity",
          title: `Погашення ${inv.asset_name}`,
          amountUah: Math.round(
            convertToUah(Number(inv.current_value) || 0, inv.currency, rates)
          ),
        });
      }
    }
  }

  if (hasReit) {
    const [startY, startM] = todayIso.split("-").map(Number);
    for (let offsetM = 0; offsetM <= 3; offsetM++) {
      const d = new Date(Date.UTC(startY, startM - 1 + offsetM, 10));
      const dIso = d.toISOString().slice(0, 10);
      if (dIso >= todayIso && dIso <= horizonIso) {
        events.push({
          date: dIso,
          type: "inzhur_dividend",
          title: "Дивіденди Inzhur REIT",
          amountUah: null,
        });
      }
    }
  }

  for (const ev of (calRes?.data || []) as Array<{
    title: string;
    event_date: string;
    amount?: number | null;
    currency?: string | null;
  }>) {
    events.push({
      date: ev.event_date.slice(0, 10),
      type: "calendar_event",
      title: ev.title,
      amountUah:
        ev.amount && Number(ev.amount) > 0
          ? Math.round(
              convertToUah(Number(ev.amount), ev.currency || "UAH", rates)
            )
          : null,
    });
  }

  events.sort((a, b) => a.date.localeCompare(b.date));

  const totalExpectedInflowUah = events
    .filter((e) => e.type === "ovdp_coupon" || e.type === "maturity")
    .reduce((s, e) => s + (e.amountUah || 0), 0);

  return {
    daysAhead,
    todayIso,
    horizonIso,
    totalExpectedInflowUah,
    events,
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
      case AI_TOOL_NAMES.SEARCH_TRANSACTIONS:
        return await execSearchTransactionsHistory(safeArgs, supabase);
      case AI_TOOL_NAMES.CYCLE_HISTORY_TREND:
        return await execCycleHistoryTrend(safeArgs, supabase);
      case AI_TOOL_NAMES.SIMULATE_PROJECTION:
        return await execSimulateCapitalProjection(safeArgs, supabase);
      case AI_TOOL_NAMES.UPCOMING_CAPITAL_EVENTS:
        return await execUpcomingCapitalEvents(safeArgs, supabase);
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
