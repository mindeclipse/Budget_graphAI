import { SupabaseClient } from "@supabase/supabase-js";
import {
  CostPerUseItem,
  InvestmentAsset,
  SavingsGoal,
  WishlistItem,
} from "@/types/finance";
import {
  calculateCapitalYieldMetrics,
  convertToUah,
  DEFAULT_RATES,
  isInvestmentArchivedOrMatured,
  isPiggyBank,
} from "@/lib/portfolio-analytics";
import { buildWealthSnapshot } from "@/lib/wealth-snapshot";
import { getCommercialRates } from "@/lib/currency";
import { getKyivDateString } from "@/lib/date-kyiv";
import { sanitizePromptText } from "@/lib/ai-context/sanitize";

type ToolArgs = Record<string, unknown>;

export const ALLOCATION_PRESET_TARGETS: Record<
  "balanced" | "conservative" | "growth",
  Record<string, number>
> = {
  balanced: {
    bonds: 40,
    reit: 30,
    savings: 20,
    crypto: 10,
    stocks: 0,
    deposit: 0,
  },
  conservative: {
    bonds: 55,
    savings: 30,
    reit: 15,
    crypto: 0,
    stocks: 0,
    deposit: 0,
  },
  growth: {
    reit: 40,
    bonds: 30,
    crypto: 15,
    savings: 15,
    stocks: 0,
    deposit: 0,
  },
};

async function safeRates() {
  try {
    if (typeof getCommercialRates === "function") {
      const r = await getCommercialRates();
      return {
        USD: Number(r?.USD) || DEFAULT_RATES.USD,
        EUR: Number(r?.EUR) || DEFAULT_RATES.EUR,
        PLN: Number(r?.PLN) || DEFAULT_RATES.PLN,
      };
    }
  } catch {
    // fallback
  }
  return { ...DEFAULT_RATES };
}

export async function execPortfolioAndYieldDetails(
  args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const includeArchived = Boolean(args.includeArchived);
  const presetKey: "balanced" | "conservative" | "growth" =
    args.strategyPreset === "conservative" || args.strategyPreset === "growth"
      ? args.strategyPreset
      : "balanced";

  const [invRes, goalsRes, rates] = await Promise.all([
    Promise.resolve(
      supabase
        .from("investments")
        ?.select(
          "id, asset_name, asset_type, invested_amount, current_value, currency, yield_percent, maturity_date, notes, coupons, quantity, coupon_amount, is_archived"
        )
        ?.order?.("id", { ascending: true })
    ).catch(() => ({ data: [] as InvestmentAsset[] })),
    Promise.resolve(
      supabase
        .from("savings_goals")
        ?.select(
          "id, name, current_amount, target_amount, currency, target_date"
        )
    ).catch(() => ({ data: [] as SavingsGoal[] })),
    safeRates(),
  ]);

  const investments = (invRes?.data || []) as InvestmentAsset[];
  const savingsGoals = (goalsRes?.data || []) as SavingsGoal[];
  const todayIso = getKyivDateString(new Date());

  const yieldMetrics = calculateCapitalYieldMetrics({
    investments,
    savingsGoals,
    rates,
  });

  const snapshot = buildWealthSnapshot({
    investments,
    savingsGoals,
    rates,
  });

  const targetWeights = ALLOCATION_PRESET_TARGETS[presetKey];
  const actualWeightMap = new Map(
    snapshot.assetBreakdown.map((a) => [a.key, a.percent])
  );
  const allAssetKeys = Array.from(
    new Set([...Object.keys(targetWeights), ...actualWeightMap.keys()])
  );
  const rebalancingGaps = allAssetKeys
    .map((assetType) => {
      const targetPct = targetWeights[assetType] ?? 0;
      const actualPct = actualWeightMap.get(assetType) ?? 0;
      return {
        assetType,
        actualPct,
        targetPct,
        diffPct: actualPct - targetPct,
      };
    })
    .filter((row) => row.targetPct > 0 || row.actualPct > 0);

  const formatAsset = (inv: InvestmentAsset) => {
    const currentValue = Number(inv.current_value) || 0;
    const investedAmount = Number(inv.invested_amount) || 0;
    const currentValueUah = Math.round(
      convertToUah(currentValue, inv.currency, rates)
    );
    const investedAmountUah = Math.round(
      convertToUah(investedAmount, inv.currency, rates)
    );
    const pnlUah = currentValueUah - investedAmountUah;
    const pnlPct =
      investedAmountUah > 0
        ? Math.round((pnlUah / investedAmountUah) * 1000) / 10
        : 0;
    const yieldPct = Number(inv.yield_percent) || 0;
    const expectedAnnualProfitUah =
      yieldPct > 0 ? Math.round((currentValueUah * yieldPct) / 100) : 0;

    const upcomingCoupons = Array.isArray(inv.coupons)
      ? inv.coupons
          .filter(
            (c) =>
              typeof c?.date === "string" && c.date.slice(0, 10) >= todayIso
          )
          .sort((a, b) => a.date.localeCompare(b.date))
          .slice(0, 6)
          .map((c) => ({
            date: c.date.slice(0, 10),
            amount: Number(c.amount) || 0,
            amountUah: Math.round(
              convertToUah(Number(c.amount) || 0, inv.currency, rates)
            ),
          }))
      : [];

    return {
      name: sanitizePromptText(inv.asset_name, 80),
      assetType: inv.asset_type,
      currency: (inv.currency || "UAH").toUpperCase(),
      investedAmount,
      currentValue,
      currentValueUah,
      pnlUah,
      pnlPct,
      yieldPercent: yieldPct,
      expectedAnnualProfitUah,
      maturityDate: inv.maturity_date ? inv.maturity_date.slice(0, 10) : null,
      quantity: inv.quantity ?? null,
      notes: inv.notes ? sanitizePromptText(inv.notes, 120) : null,
      upcomingCoupons,
    };
  };

  const activeAssets = investments
    .filter((i) => !isInvestmentArchivedOrMatured(i, todayIso))
    .map(formatAsset)
    .sort((a, b) => b.currentValueUah - a.currentValueUah)
    .slice(0, 25);

  const archivedAssets = includeArchived
    ? investments
        .filter((i) => isInvestmentArchivedOrMatured(i, todayIso))
        .map(formatAsset)
        .slice(0, 15)
    : [];

  return {
    rates,
    yieldSummary: {
      weightedYieldPercent:
        Math.round(yieldMetrics.weightedYieldPercent * 100) / 100,
      investmentsOnlyYieldPercent:
        Math.round(yieldMetrics.investmentsOnlyYieldPercent * 100) / 100,
      projectedAnnualProfitUah:
        Math.round(yieldMetrics.projectedAnnualProfitUah * 100) / 100,
      projectedMonthlyProfitUah: Math.round(
        yieldMetrics.projectedMonthlyProfitUah
      ),
      totalCapitalBaseUah: Math.round(yieldMetrics.totalCapitalBaseUah),
      investmentsValueUah: Math.round(yieldMetrics.investmentsValueUah),
      freeCashValueUah: Math.round(yieldMetrics.savingsValueUah),
      targetedGoalsValueUah: Math.round(yieldMetrics.goalsValueUah),
      netWorthUah: snapshot.netWorthUah,
      netWorthUsd: snapshot.netWorthUsd,
    },
    assetAllocation: snapshot.assetBreakdown,
    currencyAllocation: snapshot.currencyBreakdown,
    rebalancingPreset: presetKey,
    rebalancingGaps,
    activeAssets,
    ...(includeArchived ? { archivedAssets } : {}),
  };
}

export async function execSavingsGoalsDetails(
  _args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const now = new Date();
  const currentKyivMonthPrefix = getKyivDateString(now).slice(0, 7);

  const [goalsRes, roundupRes, rates] = await Promise.all([
    Promise.resolve(
      supabase
        .from("savings_goals")
        ?.select(
          "id, name, current_amount, target_amount, currency, target_date"
        )
        ?.order?.("id", { ascending: true })
    ).catch(() => ({ data: [] as SavingsGoal[] })),
    Promise.resolve(
      supabase
        .from("transactions")
        ?.select("amount, created_at, merchant_raw, source")
        ?.or?.(
          "category_name.ilike.%подушка%,merchant_raw.ilike.%округлення%,source.eq.roundup"
        )
        ?.is?.("deleted_at", null)
        ?.order?.("created_at", { ascending: false })
        ?.limit?.(1000)
    ).catch(() => ({ data: [] })),
    safeRates(),
  ]);

  const goals = (goalsRes?.data || []) as SavingsGoal[];
  const nowMs = now.getTime();

  const piggyBanks: Array<Record<string, unknown>> = [];
  const targetedGoals: Array<Record<string, unknown>> = [];
  let totalSavingsUah = 0;

  for (const g of goals.slice(0, 25)) {
    const currentAmount = Number(g.current_amount) || 0;
    const targetAmount =
      g.target_amount != null && Number(g.target_amount) > 0
        ? Number(g.target_amount)
        : null;
    const currentUah = Math.round(
      convertToUah(currentAmount, g.currency, rates)
    );
    const targetUah =
      targetAmount != null
        ? Math.round(convertToUah(targetAmount, g.currency, rates))
        : null;
    totalSavingsUah += currentUah;

    const remainingUah =
      targetUah != null ? Math.max(0, targetUah - currentUah) : null;
    const progressPct =
      targetAmount != null && targetAmount > 0
        ? Math.round((currentAmount / targetAmount) * 100)
        : null;

    let monthsUntilDeadline: number | null = null;
    let requiredMonthlyUah: number | null = null;
    if (g.target_date) {
      const diffDays = Math.ceil(
        (new Date(g.target_date).getTime() - nowMs) / (1000 * 60 * 60 * 24)
      );
      monthsUntilDeadline = Math.max(1, Math.ceil(diffDays / 30));
      if (remainingUah != null && remainingUah > 0) {
        requiredMonthlyUah = Math.round(remainingUah / monthsUntilDeadline);
      }
    }

    const row = {
      name: sanitizePromptText(g.name, 80),
      currency: (g.currency || "UAH").toUpperCase(),
      currentAmount,
      currentUah,
      targetAmount,
      targetUah,
      remainingUah,
      progressPct,
      targetDate: g.target_date ? String(g.target_date).slice(0, 10) : null,
      monthsUntilDeadline,
      requiredMonthlyUah,
    };

    if (isPiggyBank(g)) {
      piggyBanks.push(row);
    } else {
      targetedGoals.push(row);
    }
  }

  const roundupRows = (
    (roundupRes?.data || []) as Array<{
      amount?: number | null;
      created_at?: string | null;
      merchant_raw?: string | null;
      source?: string | null;
    }>
  ).filter((t) => {
    const m = (t.merchant_raw || "").toLowerCase();
    return (
      m.includes("округлення") || m.includes("решта") || t.source === "roundup"
    );
  });

  const totalRoundupUah = Math.round(
    roundupRows.reduce((s, t) => s + (Number(t.amount) || 0), 0)
  );
  const monthRoundupUah = Math.round(
    roundupRows
      .filter(
        (t) =>
          t.created_at &&
          getKyivDateString(new Date(t.created_at)).slice(0, 7) ===
            currentKyivMonthPrefix
      )
      .reduce((s, t) => s + (Number(t.amount) || 0), 0)
  );

  return {
    totalSavingsAllUah: totalSavingsUah,
    piggyBanksCount: piggyBanks.length,
    targetedGoalsCount: targetedGoals.length,
    piggyBanks,
    targetedGoals,
    roundup: {
      monthRoundupUah,
      totalRoundupUah,
    },
  };
}

export async function execWishlistAndAssetsRoi(
  args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const includeResolved = Boolean(args.includeResolvedWishlist);
  const now = new Date();

  const [wishRes, cpuRes, rates] = await Promise.all([
    Promise.resolve(
      supabase
        .from("wishlist_items")
        ?.select(
          "id, title, estimated_price, currency, category_name, notes, cooling_days, cooling_end_date, status, initial_price, target_price, savings_goal_id"
        )
        ?.order?.("created_at", { ascending: false })
        ?.limit?.(50)
    ).catch(() => ({ data: [] as WishlistItem[] })),
    Promise.resolve(
      supabase
        .from("cost_per_use_items")
        ?.select(
          "id, item_name, category_name, purchase_price, currency, purchase_date, total_uses, benchmark_cost_per_use, target_cost_per_use, notes"
        )
        ?.order?.("created_at", { ascending: false })
        ?.limit?.(25)
    ).catch(() => ({ data: [] as CostPerUseItem[] })),
    safeRates(),
  ]);

  const rawWishlist = (wishRes?.data || []) as WishlistItem[];
  let savedTotalUah = 0;
  let pendingTotalUah = 0;

  const wishlistFormatted = rawWishlist
    .map((w) => {
      const effectiveStatus =
        w.status === "cooling" &&
        w.cooling_end_date &&
        new Date(w.cooling_end_date) <= now
          ? "ready"
          : w.status;
      const priceUah = Math.round(
        convertToUah(Number(w.estimated_price) || 0, w.currency, rates)
      );
      if (effectiveStatus === "saved") savedTotalUah += priceUah;
      if (effectiveStatus === "cooling" || effectiveStatus === "ready") {
        pendingTotalUah += priceUah;
      }

      const initialPrice = Number(w.initial_price) || null;
      const currentPrice = Number(w.estimated_price) || 0;
      const priceDropPct =
        initialPrice && initialPrice > 0 && currentPrice < initialPrice
          ? Math.round(((initialPrice - currentPrice) / initialPrice) * 1000) /
            10
          : null;

      return {
        title: sanitizePromptText(w.title, 70),
        status: effectiveStatus,
        category: sanitizePromptText(w.category_name, 50),
        estimatedPrice: currentPrice,
        currency: (w.currency || "UAH").toUpperCase(),
        estimatedPriceUah: priceUah,
        initialPrice,
        targetPrice: w.target_price ? Number(w.target_price) : null,
        priceDropPct,
        coolingEndDate: w.cooling_end_date
          ? w.cooling_end_date.slice(0, 10)
          : null,
        notes: w.notes ? sanitizePromptText(w.notes, 100) : null,
      };
    })
    .filter((w) =>
      includeResolved ? true : w.status === "cooling" || w.status === "ready"
    )
    .slice(0, 20);

  const rawCpu = (cpuRes?.data || []) as CostPerUseItem[];
  let totalCpuInvestedUah = 0;
  let totalCpuSavedUah = 0;

  const costPerUseFormatted = rawCpu.slice(0, 20).map((item) => {
    const priceUah = Math.round(
      convertToUah(Number(item.purchase_price) || 0, item.currency, rates)
    );
    const uses = Math.max(1, Number(item.total_uses) || 1);
    const costPerUseUah = Math.round((priceUah / uses) * 100) / 100;
    totalCpuInvestedUah += priceUah;

    let moneySavedUah = 0;
    let roiPercent = 0;
    if (
      item.benchmark_cost_per_use &&
      Number(item.benchmark_cost_per_use) > 0
    ) {
      const benchUah = convertToUah(
        Number(item.benchmark_cost_per_use),
        item.currency,
        rates
      );
      const totalBench = benchUah * uses;
      moneySavedUah = Math.round(Math.max(0, totalBench - priceUah));
      roiPercent = priceUah > 0 ? Math.round((totalBench / priceUah) * 100) : 0;
      totalCpuSavedUah += moneySavedUah;
    }

    return {
      itemName: sanitizePromptText(item.item_name, 70),
      category: sanitizePromptText(item.category_name, 50),
      purchasePriceUah: priceUah,
      totalUses: uses,
      costPerUseUah,
      moneySavedUah,
      roiPercent,
    };
  });

  return {
    wishlist: {
      pendingTotalUah,
      savedTotalUah,
      items: wishlistFormatted,
    },
    costPerUse: {
      trackedCount: rawCpu.length,
      totalInvestedUah: totalCpuInvestedUah,
      totalMoneySavedUah: totalCpuSavedUah,
      items: costPerUseFormatted,
    },
  };
}
