import { SupabaseClient } from "@supabase/supabase-js";
import { BudgetCycle, InvestmentAsset, SavingsGoal } from "@/types/finance";
import {
  calculateCapitalYieldMetrics,
  convertToUah,
  DEFAULT_RATES,
  ExchangeRates,
  isInvestmentArchivedOrMatured,
} from "@/lib/portfolio-analytics";
import {
  calculateAveragePreviousCyclesSpend,
  DEFAULT_BUDGET_LIMIT,
  DEFAULT_CYCLE_DURATION_DAYS,
} from "@/lib/cycle-utils";
import { getCommercialRates } from "@/lib/currency";
import { getKyivDateString } from "@/lib/date-kyiv";

export interface AssetBreakdownItem {
  key: string;
  label: string;
  amountUah: number;
  percent: number;
}

export interface CurrencyBreakdownItem {
  currency: string;
  amountUah: number;
  percent: number;
}

export interface UpcomingCapitalPayout {
  title: string;
  dateIso: string; // YYYY-MM-DD
  amountUah: number | null;
}

export interface WealthSnapshotDelta {
  diffUah: number;
  diffPct: number;
  previousDate: string;
}

export interface WealthSnapshotSummary {
  snapshotDate: string;
  netWorthUah: number;
  netWorthUsd: number;
  investmentsUah: number;
  savingsUah: number;
  freeCashUah: number;
  goalsValueUah: number;
  totalCapitalBaseUah: number;
  weightedYieldPct: number;
  investmentsOnlyYieldPct: number;
  projectedAnnualProfitUah: number;
  passiveIncomeMonthlyUah: number;
  passiveIncomeCoveragePct: number;
  avgCycleSpendUah: number;
  completedCyclesCount: number;
  runwayMonths: number;
  assetBreakdown: AssetBreakdownItem[];
  currencyBreakdown: CurrencyBreakdownItem[];
  upcomingPayouts: UpcomingCapitalPayout[];
  deltaFromPrevious: WealthSnapshotDelta | null;
}

const SHORT_ASSET_LABELS: Record<string, string> = {
  bonds: "ОВДП",
  reit: "Inzhur",
  crypto: "Крипта",
  savings: "Кеш",
  stocks: "Акції/ETF",
  deposit: "Депозити",
  other: "Інше",
};

export interface BuildWealthSnapshotParams {
  investments: InvestmentAsset[];
  savingsGoals: SavingsGoal[];
  rates?: Partial<ExchangeRates>;
  avgCycleSpendUah?: number;
  completedCyclesCount?: number;
  fallbackBudgetLimit?: number;
  now?: Date;
}

/**
 * Чистий детермінований розрахунок знімка капіталу (Net Worth, алокація, пасивний дохід, Runway, виплати).
 */
export function buildWealthSnapshot({
  investments,
  savingsGoals,
  rates = DEFAULT_RATES,
  avgCycleSpendUah = 0,
  completedCyclesCount = 0,
  fallbackBudgetLimit = DEFAULT_BUDGET_LIMIT,
  now = new Date(),
}: BuildWealthSnapshotParams): WealthSnapshotSummary {
  const effectiveRates: ExchangeRates = {
    USD: rates.USD || DEFAULT_RATES.USD,
    EUR: rates.EUR || DEFAULT_RATES.EUR,
    PLN: rates.PLN || DEFAULT_RATES.PLN,
  };

  const todayIso = getKyivDateString(now);

  const yieldMetrics = calculateCapitalYieldMetrics({
    investments,
    savingsGoals,
    rates: effectiveRates,
    todayIso,
  });

  const catTotals: Record<string, number> = {};
  const curTotals: Record<string, number> = {};
  let totalSavingsAllGoalsUah = 0;

  for (const inv of investments) {
    if (isInvestmentArchivedOrMatured(inv, todayIso)) continue;
    const uah = convertToUah(
      Number(inv.current_value) || 0,
      inv.currency,
      effectiveRates
    );
    if (uah <= 0) continue;
    const catKey =
      inv.asset_type && inv.asset_type in SHORT_ASSET_LABELS
        ? inv.asset_type
        : "other";
    catTotals[catKey] = (catTotals[catKey] || 0) + uah;

    const curKey = (inv.currency || "UAH").toUpperCase().trim();
    curTotals[curKey] = (curTotals[curKey] || 0) + uah;
  }

  for (const goal of savingsGoals) {
    const uah = convertToUah(
      Number(goal.current_amount) || 0,
      goal.currency,
      effectiveRates
    );
    if (uah <= 0) continue;
    totalSavingsAllGoalsUah += uah;
    catTotals.savings = (catTotals.savings || 0) + uah;

    const curKey = (goal.currency || "UAH").toUpperCase().trim();
    curTotals[curKey] = (curTotals[curKey] || 0) + uah;
  }

  const investmentsUah = Math.round(yieldMetrics.investmentsValueUah);
  const savingsUah = Math.round(totalSavingsAllGoalsUah);
  const freeCashUah = Math.round(yieldMetrics.savingsValueUah);
  const goalsValueUah = Math.round(yieldMetrics.goalsValueUah);
  const totalCapitalBaseUah = Math.round(yieldMetrics.totalCapitalBaseUah);
  const netWorthUah = investmentsUah + savingsUah;
  const netWorthUsd =
    effectiveRates.USD > 0 ? Math.round(netWorthUah / effectiveRates.USD) : 0;

  const projectedAnnualProfitUah =
    Math.round(yieldMetrics.projectedAnnualProfitUah * 100) / 100;
  const passiveIncomeMonthlyUah = Math.round(
    yieldMetrics.projectedMonthlyProfitUah
  );
  const weightedYieldPct =
    Math.round(yieldMetrics.weightedYieldPercent * 100) / 100;
  const investmentsOnlyYieldPct =
    Math.round(yieldMetrics.investmentsOnlyYieldPercent * 100) / 100;

  const burnBaseline =
    avgCycleSpendUah > 0 ? avgCycleSpendUah : fallbackBudgetLimit;
  const runwayMonths =
    burnBaseline > 0 ? Math.round((savingsUah / burnBaseline) * 10) / 10 : 0;
  const passiveIncomeCoveragePct =
    burnBaseline > 0
      ? Math.round((passiveIncomeMonthlyUah / burnBaseline) * 1000) / 10
      : 0;

  const assetBreakdown: AssetBreakdownItem[] = Object.entries(catTotals)
    .filter(([, amount]) => amount > 0)
    .map(([key, amountUah]) => ({
      key,
      label: SHORT_ASSET_LABELS[key] || "Інше",
      amountUah: Math.round(amountUah),
      percent:
        netWorthUah > 0 ? Math.round((amountUah / netWorthUah) * 100) : 0,
    }))
    .sort((a, b) => b.amountUah - a.amountUah);

  const currencyBreakdown: CurrencyBreakdownItem[] = Object.entries(curTotals)
    .filter(([, amount]) => amount > 0)
    .map(([currency, amountUah]) => ({
      currency,
      amountUah: Math.round(amountUah),
      percent:
        netWorthUah > 0 ? Math.round((amountUah / netWorthUah) * 100) : 0,
    }))
    .sort((a, b) => b.amountUah - a.amountUah);

  // Найближчі виплати (купони ОВДП + дивіденди Inzhur) на горизонті 14 днів
  const horizonDate = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
  const horizonIso = getKyivDateString(horizonDate);
  const upcomingPayouts: UpcomingCapitalPayout[] = [];

  let hasActiveReit = false;
  for (const inv of investments) {
    if (isInvestmentArchivedOrMatured(inv, todayIso)) continue;
    if (inv.asset_type === "reit" && Number(inv.current_value) > 0) {
      hasActiveReit = true;
    }

    if (Array.isArray(inv.coupons)) {
      for (const coupon of inv.coupons) {
        const cDate =
          typeof coupon?.date === "string" ? coupon.date.slice(0, 10) : "";
        if (cDate && cDate >= todayIso && cDate <= horizonIso) {
          const couponUah = convertToUah(
            Number(coupon.amount) || 0,
            inv.currency,
            effectiveRates
          );
          upcomingPayouts.push({
            title: `Купон ${inv.asset_name}`,
            dateIso: cDate,
            amountUah: couponUah > 0 ? Math.round(couponUah) : null,
          });
        }
      }
    }
  }

  // Дивіденди Inzhur REIT зазвичай виплачуються 10-го числа кожного місяця
  if (hasActiveReit) {
    const [y, m] = todayIso.split("-").map(Number);
    const candidateDates = [
      `${y}-${String(m).padStart(2, "0")}-10`,
      m === 12 ? `${y + 1}-01-10` : `${y}-${String(m + 1).padStart(2, "0")}-10`,
    ];
    for (const dIso of candidateDates) {
      if (dIso >= todayIso && dIso <= horizonIso) {
        upcomingPayouts.push({
          title: "Дивіденди Inzhur",
          dateIso: dIso,
          amountUah: null,
        });
        break;
      }
    }
  }

  upcomingPayouts.sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  return {
    snapshotDate: todayIso,
    netWorthUah,
    netWorthUsd,
    investmentsUah,
    savingsUah,
    freeCashUah,
    goalsValueUah,
    totalCapitalBaseUah,
    weightedYieldPct,
    investmentsOnlyYieldPct,
    projectedAnnualProfitUah,
    passiveIncomeMonthlyUah,
    passiveIncomeCoveragePct,
    avgCycleSpendUah,
    completedCyclesCount,
    runwayMonths,
    assetBreakdown,
    currencyBreakdown,
    upcomingPayouts,
    deltaFromPrevious: null,
  };
}

/**
 * Завантажує повний знімок капіталу із Supabase та обчислює дельту до попереднього збереженого знімка.
 */
export async function loadWealthSnapshotContext(
  supabase: Pick<SupabaseClient, "from">,
  options?: {
    snapshotType?: "weekly" | "cycle";
    now?: Date;
  }
): Promise<WealthSnapshotSummary | null> {
  const now = options?.now || new Date();
  const snapshotType = options?.snapshotType || "cycle";
  const todayIso = getKyivDateString(now);

  try {
    const [investmentsRes, goalsRes, cyclesRes, rates, prevSnapshotRes] =
      await Promise.all([
        Promise.resolve(
          supabase
            .from("investments")
            ?.select(
              "id, asset_name, asset_type, invested_amount, current_value, currency, yield_percent, maturity_date, coupons, is_archived"
            )
        ).catch(() => ({ data: [] as InvestmentAsset[], error: null })),
        Promise.resolve(
          supabase
            .from("savings_goals")
            ?.select(
              "id, name, current_amount, target_amount, currency, target_date"
            )
        ).catch(() => ({ data: [] as SavingsGoal[], error: null })),
        Promise.resolve(
          supabase
            .from("budget_cycles")
            ?.select("id, name, start_date, end_date, budget_limit, is_active")
            ?.order("start_date", { ascending: true })
        ).catch(() => ({ data: [] as BudgetCycle[], error: null })),
        getCommercialRates().catch(() => DEFAULT_RATES),
        Promise.resolve(
          supabase
            .from("net_worth_snapshots")
            ?.select("snapshot_date, net_worth_uah")
            ?.eq("snapshot_type", snapshotType)
            ?.lt("snapshot_date", todayIso)
            ?.order("snapshot_date", { ascending: false })
            ?.limit(1)
            ?.maybeSingle()
        ).catch(() => ({ data: null, error: null })),
      ]);

    const investments = (investmentsRes?.data || []) as InvestmentAsset[];
    const savingsGoals = (goalsRes?.data || []) as SavingsGoal[];
    const allCycles = ((cyclesRes?.data || []) as BudgetCycle[]).filter((c) =>
      Boolean(c.start_date)
    );

    if (investments.length === 0 && savingsGoals.length === 0) {
      return null;
    }

    const activeCycle = allCycles.find((c) => c.is_active) || null;
    const previousCycles = allCycles.filter(
      (c) =>
        !c.is_active && (activeCycle?.id == null || c.id !== activeCycle.id)
    );

    let avgCycleSpendUah = 0;
    let completedCyclesCount = 0;

    if (previousCycles.length > 0) {
      const startMsList = previousCycles
        .map((c) => new Date(c.start_date).getTime())
        .filter((ms) => !Number.isNaN(ms));
      const endMsList = previousCycles
        .map((c) =>
          c.end_date
            ? new Date(c.end_date).getTime()
            : new Date(c.start_date).getTime() +
              DEFAULT_CYCLE_DURATION_DAYS * 24 * 60 * 60 * 1000
        )
        .filter((ms) => !Number.isNaN(ms));

      if (startMsList.length > 0 && endMsList.length > 0) {
        const minStartIso = new Date(Math.min(...startMsList)).toISOString();
        const maxEndIso = new Date(Math.max(...endMsList)).toISOString();
        const historicalExpenses: Array<{
          amount: number;
          created_at: string;
          type: "expense";
          exclude_from_budget: boolean;
          deleted_at: null;
        }> = [];

        const CHUNK_SIZE = 1000;
        let offset = 0;
        while (offset < 20000) {
          const txQuery = supabase
            .from("transactions")
            ?.select("amount, created_at")
            ?.eq("type", "expense")
            ?.eq("exclude_from_budget", false)
            ?.is("deleted_at", null)
            ?.gte("created_at", minStartIso)
            ?.lte("created_at", maxEndIso)
            ?.range(offset, offset + CHUNK_SIZE - 1);

          if (!txQuery) break;
          const { data: chunk, error: chunkErr } = await txQuery;
          if (chunkErr || !chunk || chunk.length === 0) break;

          for (const row of chunk as Array<{
            amount: number;
            created_at: string;
          }>) {
            historicalExpenses.push({
              amount: Number(row.amount) || 0,
              created_at: row.created_at,
              type: "expense",
              exclude_from_budget: false,
              deleted_at: null,
            });
          }

          if (chunk.length < CHUNK_SIZE) break;
          offset += chunk.length;
        }

        const runwayRes = calculateAveragePreviousCyclesSpend(
          allCycles,
          historicalExpenses,
          activeCycle
        );
        avgCycleSpendUah = runwayRes.averageCycleSpend;
        completedCyclesCount = runwayRes.completedCyclesCount;
      }
    }

    const summary = buildWealthSnapshot({
      investments,
      savingsGoals,
      rates,
      avgCycleSpendUah,
      completedCyclesCount,
      fallbackBudgetLimit:
        Number(activeCycle?.budget_limit) || DEFAULT_BUDGET_LIMIT,
      now,
    });

    const prevRow = prevSnapshotRes?.data as {
      snapshot_date?: string;
      net_worth_uah?: number;
    } | null;

    if (prevRow && Number(prevRow.net_worth_uah) > 0 && prevRow.snapshot_date) {
      const prevNetWorth = Number(prevRow.net_worth_uah);
      const diffUah = Math.round(summary.netWorthUah - prevNetWorth);
      const diffPct = Math.round((diffUah / prevNetWorth) * 1000) / 10;
      summary.deltaFromPrevious = {
        diffUah,
        diffPct,
        previousDate: prevRow.snapshot_date,
      };
    }

    return summary;
  } catch (err) {
    console.warn("[WealthSnapshot] Failed to load wealth snapshot:", err);
    return null;
  }
}

/**
 * Зберігає (upsert) поточний знімок капіталу у public.net_worth_snapshots.
 * Fail-safe: не ламає відправку дайджесту, якщо міграцію ще не застосовано.
 */
export async function saveWealthSnapshot(
  supabase: Pick<SupabaseClient, "from">,
  snapshot: WealthSnapshotSummary,
  options: {
    snapshotType: "weekly" | "cycle";
    cycleId?: string | null;
  }
): Promise<boolean> {
  try {
    const currencyObj: Record<string, number> = {};
    for (const c of snapshot.currencyBreakdown) {
      currencyObj[c.currency] = c.percent;
    }
    const assetObj: Record<string, number> = {};
    for (const a of snapshot.assetBreakdown) {
      assetObj[a.key] = a.amountUah;
    }

    const query = supabase.from("net_worth_snapshots")?.upsert(
      {
        snapshot_date: snapshot.snapshotDate,
        snapshot_type: options.snapshotType,
        cycle_id: options.cycleId || null,
        net_worth_uah: snapshot.netWorthUah,
        net_worth_usd: snapshot.netWorthUsd,
        investments_uah: snapshot.investmentsUah,
        savings_uah: snapshot.savingsUah,
        weighted_yield_pct: snapshot.weightedYieldPct,
        passive_income_monthly_uah: snapshot.passiveIncomeMonthlyUah,
        runway_months: snapshot.runwayMonths,
        currency_breakdown: currencyObj,
        asset_breakdown: assetObj,
      },
      { onConflict: "snapshot_date,snapshot_type" }
    );

    if (!query) return false;
    const { error } = await query;
    if (error) {
      console.warn("[WealthSnapshot] Could not save snapshot:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[WealthSnapshot] Error saving snapshot:", err);
    return false;
  }
}

/**
 * Форматує компактний текстовий контекст капіталу для системних промптів Gemini AI.
 */
export function formatWealthContextForPrompt(
  snapshot: WealthSnapshotSummary
): string {
  const assetsStr = snapshot.assetBreakdown
    .map(
      (a) =>
        `${a.label}: ${a.amountUah.toLocaleString("uk-UA")} ₴ (${a.percent}%)`
    )
    .join(", ");
  const currenciesStr = snapshot.currencyBreakdown
    .map((c) => `${c.currency}: ${c.percent}%`)
    .join(", ");
  const deltaStr = snapshot.deltaFromPrevious
    ? ` (динаміка до ${snapshot.deltaFromPrevious.previousDate}: ${snapshot.deltaFromPrevious.diffUah >= 0 ? "+" : ""}${snapshot.deltaFromPrevious.diffUah.toLocaleString("uk-UA")} ₴ / ${snapshot.deltaFromPrevious.diffPct >= 0 ? "+" : ""}${snapshot.deltaFromPrevious.diffPct}%)`
    : "";
  const payoutsStr =
    snapshot.upcomingPayouts.length > 0
      ? `\n- Найближчі виплати (14 дн.): ${snapshot.upcomingPayouts
          .map(
            (p) =>
              `${p.title}${p.amountUah ? ` ~${p.amountUah.toLocaleString("uk-UA")} ₴` : ""} (${p.dateIso})`
          )
          .join(", ")}`
      : "";

  return [
    `- Чистий капітал (Net Worth): ${snapshot.netWorthUah.toLocaleString("uk-UA")} ₴ (≈ ${snapshot.netWorthUsd.toLocaleString("uk-UA")} $)${deltaStr}`,
    `- База робочого капіталу: ${snapshot.totalCapitalBaseUah.toLocaleString("uk-UA")} ₴ (Інвестиції: ${snapshot.investmentsUah.toLocaleString("uk-UA")} ₴ + Вільний кеш/скарбнички: ${snapshot.freeCashUah.toLocaleString("uk-UA")} ₴${snapshot.goalsValueUah > 0 ? `; окремо в цільових проектах: ${snapshot.goalsValueUah.toLocaleString("uk-UA")} ₴` : ""})`,
    `- Структура активів: ${assetsStr || "немає даних"}`,
    `- Валютна диверсифікація: ${currenciesStr || "UAH 100%"}`,
    `- Дохідність та пасивний дохід: середньозважена ${snapshot.weightedYieldPct.toFixed(2)}% річних (лише інвестиції: ${snapshot.investmentsOnlyYieldPct.toFixed(2)}%), прогноз ~${Math.round(snapshot.projectedAnnualProfitUah).toLocaleString("uk-UA")} ₴/рік (~${snapshot.passiveIncomeMonthlyUah.toLocaleString("uk-UA")} ₴/міс, покриває ~${snapshot.passiveIncomeCoveragePct}% базових витрат)`,
    `- Запас автономності (Runway): ${snapshot.runwayMonths} міс.${snapshot.completedCyclesCount > 0 ? ` (від середнього за ${snapshot.completedCyclesCount} попередніх циклів: ~${snapshot.avgCycleSpendUah.toLocaleString("uk-UA")} ₴/цикл)` : ""}${payoutsStr}`,
  ].join("\n");
}
