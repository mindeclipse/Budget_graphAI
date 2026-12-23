import { SupabaseClient } from "@supabase/supabase-js";
import {
  BudgetCycle,
  CategoryBudget,
  CostPerUseItem,
  FinancialEvent,
  InvestmentAsset,
  RecurringItem,
  SavingsGoal,
  Transaction,
  WishlistItem,
} from "@/types/finance";
import {
  calculateCapitalYieldMetrics,
  convertToUah,
  DEFAULT_RATES,
  ExchangeRates,
  isInvestmentArchivedOrMatured,
  isPiggyBank,
} from "@/lib/portfolio-analytics";
import {
  buildWealthSnapshot,
  WealthSnapshotSummary,
} from "@/lib/wealth-snapshot";
import {
  calculateAveragePreviousCyclesSpend,
  calculateCycleDaysRemaining,
  DEFAULT_BUDGET_LIMIT,
  DEFAULT_CYCLE_DURATION_DAYS,
  getCycleDateRange,
} from "@/lib/cycle-utils";
import {
  calculateWeightedCalendarPacing,
  isWeekendOrLeisureDay,
} from "@/lib/pacing";
import { buildUpcomingSchedule } from "@/lib/subscription-radar";
import { getCommercialRates } from "@/lib/currency";
import { getKyivDateString, getKyivDayOfWeek } from "@/lib/date-kyiv";
import { loadActiveAiMemories } from "@/lib/ai-memory";
import { sanitizePromptTags, sanitizePromptText } from "./sanitize";
import {
  UnifiedCategoryRow,
  UnifiedContextLoadOptions,
  UnifiedFinancialContext,
  UnifiedInvestmentSummary,
  UnifiedRecentTransaction,
  UnifiedSavingsGoalSummary,
  UnifiedUpcomingEvent,
  UnifiedUpcomingSubscription,
} from "./types";

const HISTORICAL_BURN_CACHE_TTL_MS = 5 * 60 * 1000;

interface HistoricalBurnCacheEntry {
  key: string;
  averageCycleSpend: number;
  completedCyclesCount: number;
  expiresAt: number;
}

let historicalBurnCache: HistoricalBurnCacheEntry | null = null;

/**
 * Очищає серверний TTL-кеш історичних витрат (використовується в тестах або при закритті циклу).
 */
export function clearUnifiedContextCache(): void {
  historicalBurnCache = null;
}

async function resolveExchangeRates(): Promise<ExchangeRates> {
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
    // fallback нижче
  }
  return { ...DEFAULT_RATES };
}

async function safeQuery<T>(
  promiseLike: PromiseLike<{ data?: T | null; error?: unknown }> | undefined
): Promise<T | null> {
  if (!promiseLike) return null;
  try {
    const res = await Promise.resolve(promiseLike);
    return (res?.data as T) ?? null;
  } catch {
    return null;
  }
}

async function loadCachedHistoricalBurn(
  supabase: Pick<SupabaseClient, "from">,
  allCycles: BudgetCycle[],
  activeCycle: BudgetCycle | null,
  nowMs: number
): Promise<{ averageCycleSpend: number; completedCyclesCount: number }> {
  const previousCycles = allCycles.filter(
    (c) => !c.is_active && (activeCycle?.id == null || c.id !== activeCycle.id)
  );
  if (previousCycles.length === 0) {
    return { averageCycleSpend: 0, completedCyclesCount: 0 };
  }

  const latestPrev = previousCycles[previousCycles.length - 1];
  const cacheKey = `${previousCycles.length}:${latestPrev?.id || latestPrev?.start_date || ""}`;

  if (
    historicalBurnCache &&
    historicalBurnCache.key === cacheKey &&
    historicalBurnCache.expiresAt > nowMs
  ) {
    return {
      averageCycleSpend: historicalBurnCache.averageCycleSpend,
      completedCyclesCount: historicalBurnCache.completedCyclesCount,
    };
  }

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

  if (startMsList.length === 0 || endMsList.length === 0) {
    return { averageCycleSpend: 0, completedCyclesCount: 0 };
  }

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
  while (offset < 10000) {
    const q = supabase
      .from("transactions")
      ?.select("amount, created_at")
      ?.eq("type", "expense")
      ?.eq("exclude_from_budget", false)
      ?.is("deleted_at", null)
      ?.gte("created_at", minStartIso)
      ?.lte("created_at", maxEndIso)
      ?.order?.("id", { ascending: true })
      ?.range?.(offset, offset + CHUNK_SIZE - 1);

    if (!q) break;
    const chunk =
      await safeQuery<Array<{ amount: number; created_at: string }>>(q);
    if (!chunk || chunk.length === 0) break;

    for (const row of chunk) {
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

  const res = calculateAveragePreviousCyclesSpend(
    allCycles,
    historicalExpenses,
    activeCycle
  );

  historicalBurnCache = {
    key: cacheKey,
    averageCycleSpend: res.averageCycleSpend,
    completedCyclesCount: res.completedCyclesCount,
    expiresAt: nowMs + HISTORICAL_BURN_CACHE_TTL_MS,
  };

  return res;
}

/**
 * Єдиний серверний завантажувач повного фінансового контексту користувача («Єдиний Фінансовий Мозок»).
 * - Завантажує всі таблиці одним паралельним Promise.all (без SQL-водоспаду та подвійних вибірок).
 * - Гарантує 1-в-1 математичну відповідність із UI (`CapitalYieldMetrics.tsx` та `useBudgetMetrics.ts`).
 * - Санітизує всі зовнішні текстові поля проти prompt-injection.
 */
export async function loadUnifiedFinancialContext(
  supabase: Pick<SupabaseClient, "from">,
  options: UnifiedContextLoadOptions = {}
): Promise<UnifiedFinancialContext> {
  const now = options.now || new Date();
  const recentLimit = Math.max(
    5,
    Math.min(150, options.recentTransactionsLimit ?? 15)
  );
  const todayIso = getKyivDateString(now);
  const horizon30Iso = getKyivDateString(
    new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
  );
  const lookback120Iso = new Date(
    now.getTime() - 120 * 24 * 60 * 60 * 1000
  ).toISOString();

  const kyivNowStr = new Intl.DateTimeFormat("uk-UA", {
    timeZone: "Europe/Kyiv",
    dateStyle: "full",
    timeStyle: "short",
  }).format(now);

  // 1. Єдиний паралельний батч усіх таблиць БД + курсів валют
  const [
    rawCycles,
    rawInvestments,
    rawGoals,
    rawCategoryBudgets,
    rawRecurring,
    rawWishlist,
    rawCostPerUse,
    rawEvents,
    rawPrevSnapshot,
    rawRecentTxs,
    rawRoundupTxs,
    rates,
    aiMemories,
  ] = await Promise.all([
    safeQuery<BudgetCycle[]>(
      supabase
        .from("budget_cycles")
        ?.select("id, name, start_date, end_date, budget_limit, is_active")
        ?.order?.("start_date", { ascending: true })
    ),
    safeQuery<InvestmentAsset[]>(
      supabase
        .from("investments")
        ?.select(
          "id, asset_name, asset_type, invested_amount, current_value, currency, yield_percent, maturity_date, coupons, quantity, coupon_amount, is_archived, created_at"
        )
        ?.order?.("id", { ascending: true })
    ),
    safeQuery<SavingsGoal[]>(
      supabase
        .from("savings_goals")
        ?.select(
          "id, name, current_amount, target_amount, currency, target_date, created_at"
        )
        ?.order?.("id", { ascending: true })
    ),
    safeQuery<CategoryBudget[]>(
      supabase
        .from("category_budgets")
        ?.select("id, category_name, monthly_limit")
    ),
    safeQuery<RecurringItem[]>(
      supabase
        .from("recurring_templates")
        ?.select(
          "id, title, amount, currency, day_of_month, is_active, category_name"
        )
        ?.eq?.("is_active", true)
    ),
    safeQuery<WishlistItem[]>(
      supabase
        .from("wishlist_items")
        ?.select(
          "id, title, estimated_price, currency, status, cooling_end_date"
        )
    ),
    safeQuery<CostPerUseItem[]>(
      supabase
        .from("cost_per_use_items")
        ?.select(
          "id, item_name, purchase_price, currency, total_uses, benchmark_cost_per_use"
        )
    ),
    safeQuery<
      Array<
        Pick<
          FinancialEvent,
          | "id"
          | "title"
          | "event_date"
          | "amount"
          | "currency"
          | "category"
          | "is_completed"
        >
      >
    >(
      supabase
        .from("financial_events")
        ?.select(
          "id, title, event_date, amount, currency, category, is_completed"
        )
        ?.gte?.("event_date", todayIso)
        ?.lte?.("event_date", horizon30Iso)
        ?.eq?.("is_completed", false)
        ?.order?.("event_date", { ascending: true })
    ),
    safeQuery<{ snapshot_date?: string; net_worth_uah?: number }>(
      supabase
        .from("net_worth_snapshots")
        ?.select("snapshot_date, net_worth_uah")
        ?.eq?.("snapshot_type", "cycle")
        ?.lt?.("snapshot_date", todayIso)
        ?.order?.("snapshot_date", { ascending: false })
        ?.limit?.(1)
        ?.maybeSingle?.()
    ),
    safeQuery<Transaction[]>(
      supabase
        .from("transactions")
        ?.select(
          "id, amount, currency, merchant_raw, category_name, source, type, created_at, exclude_from_budget, tags, metadata, deleted_at"
        )
        ?.is?.("deleted_at", null)
        ?.gte?.("created_at", lookback120Iso)
        ?.order?.("created_at", { ascending: false })
        ?.limit?.(2000)
    ),
    safeQuery<
      Array<{
        amount?: number | null;
        created_at?: string | null;
        merchant_raw?: string | null;
        source?: string | null;
      }>
    >(
      supabase
        .from("transactions")
        ?.select("amount, created_at, merchant_raw, source")
        ?.or?.(
          "category_name.ilike.%подушка%,merchant_raw.ilike.%округлення%,source.eq.roundup"
        )
        ?.is?.("deleted_at", null)
        ?.order?.("created_at", { ascending: false })
        ?.limit?.(1000)
    ),
    resolveExchangeRates(),
    loadActiveAiMemories(supabase),
  ]);

  const allCycles = (rawCycles || []).filter((c) => Boolean(c.start_date));
  const investments = rawInvestments || [];
  const savingsGoals = rawGoals || [];
  const categoryBudgets = rawCategoryBudgets || [];
  const recurring = rawRecurring || [];
  const wishlistItems = rawWishlist || [];
  const costPerUseItems = rawCostPerUse || [];
  const financialEvents = rawEvents || [];
  let allTxs = (rawRecentTxs || []).filter((t) => !t.deleted_at);

  // 2. Вибір цільового циклу (переданий cycleId або активний цикл)
  const activeCycle = allCycles.find((c) => c.is_active) || null;
  const targetCycle =
    (options.cycleId
      ? allCycles.find((c) => c.id === options.cycleId)
      : null) || activeCycle;

  const cycleRange = getCycleDateRange(targetCycle, now);
  const totalBudgetLimit =
    Number(targetCycle?.budget_limit) || DEFAULT_BUDGET_LIMIT;

  // Якщо користувач переглядає історичний цикл старіший за 120 днів — довантажуємо його транзакції
  if (
    targetCycle &&
    cycleRange.startDate.getTime() < new Date(lookback120Iso).getTime()
  ) {
    const historicalCycleTxs = await safeQuery<Transaction[]>(
      supabase
        .from("transactions")
        ?.select(
          "id, amount, currency, merchant_raw, category_name, source, type, created_at, exclude_from_budget, tags, metadata, deleted_at"
        )
        ?.is?.("deleted_at", null)
        ?.gte?.("created_at", cycleRange.startDate.toISOString())
        ?.lte?.("created_at", cycleRange.endDate.toISOString())
        ?.order?.("created_at", { ascending: false })
        ?.limit?.(2000)
    );
    if (historicalCycleTxs && historicalCycleTxs.length > 0) {
      allTxs = historicalCycleTxs.filter((t) => !t.deleted_at);
    }
  }

  // 3. Фільтрація транзакцій у вікні цільового циклу
  const cycleStartMs = cycleRange.startMs;
  const cycleEndMs = targetCycle?.end_date
    ? new Date(targetCycle.end_date).getTime()
    : targetCycle?.is_active === false
      ? cycleRange.endMs
      : Infinity;

  const cycleAllTxs = allTxs.filter((t) => {
    const tm = new Date(t.created_at).getTime();
    return tm >= cycleStartMs && tm <= cycleEndMs;
  });

  const cycleExpenseTxs = cycleAllTxs.filter(
    (t) => t.type === "expense" && !t.exclude_from_budget
  );

  const totalSpent =
    Math.round(
      cycleExpenseTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0) * 100
    ) / 100;

  const cycleIncomeUah = Math.round(
    cycleAllTxs
      .filter((t) => t.type === "income")
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0)
  );

  const cycleInvestedUah = Math.round(
    cycleAllTxs
      .filter((t) => t.type === "investment")
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0)
  );

  // 4. Підписки та бюджетна математика (1-в-1 із useBudgetMetrics.ts)
  const upcomingSchedule = buildUpcomingSchedule(
    recurring,
    cycleExpenseTxs,
    rates.USD,
    now,
    targetCycle?.start_date
  );
  const isTargetActive = targetCycle ? Boolean(targetCycle.is_active) : true;
  const unpaidRecurringTotal = isTargetActive
    ? upcomingSchedule.metrics.remaining_this_month
    : 0;
  const daysRemaining = isTargetActive
    ? calculateCycleDaysRemaining(targetCycle, now, now)
    : 0;

  const variableBudget = Math.max(0, totalBudgetLimit - unpaidRecurringTotal);
  const remaining =
    Math.round(Math.max(-totalBudgetLimit, variableBudget - totalSpent) * 100) /
    100;
  const spentPercent =
    variableBudget > 0
      ? Math.round((totalSpent / variableBudget) * 1000) / 10
      : 100;
  const flatDailySpend =
    daysRemaining > 0 && remaining > 0
      ? Math.round(remaining / daysRemaining)
      : 0;

  const pacing = calculateWeightedCalendarPacing(allTxs, {
    startDate: cycleRange.startDate,
    endDate: cycleRange.endDate,
    totalBudgetLimit,
    currentExpenseTotal: totalSpent,
    upcomingObligations: upcomingSchedule.upcoming.map((u) => ({
      title: u.title,
      amount:
        u.currency === "USD"
          ? Math.round(u.amount * rates.USD)
          : Number(u.amount),
      day_of_month: u.day_of_month,
      is_paid: u.status === "paid",
    })),
    now,
  });

  const isTodayWeekend = isWeekendOrLeisureDay(getKyivDayOfWeek(now));
  const safeWeekdaySpend =
    remaining > 0 && daysRemaining > 0
      ? pacing.pacing.safeWeekdaySpend || flatDailySpend
      : 0;
  const safeWeekendSpend =
    remaining > 0 && daysRemaining > 0
      ? pacing.pacing.safeWeekendSpend || flatDailySpend
      : 0;
  const todaySafeSpend = isTodayWeekend ? safeWeekendSpend : safeWeekdaySpend;

  // 5. Категорії + порівняння з лімітами (category_budgets)
  const catBudgetMap = new Map<string, number>();
  for (const cb of categoryBudgets) {
    const cleanKey = sanitizePromptText(cb.category_name, 60);
    if (cleanKey && Number(cb.monthly_limit) > 0) {
      catBudgetMap.set(cleanKey, Number(cb.monthly_limit));
    }
  }

  const catTotals = new Map<string, { spent: number; count: number }>();
  for (const t of cycleExpenseTxs) {
    const cat = sanitizePromptText(t.category_name || "Інше", 60) || "Інше";
    const cur = catTotals.get(cat) || { spent: 0, count: 0 };
    cur.spent = Math.round((cur.spent + (Number(t.amount) || 0)) * 100) / 100;
    cur.count += 1;
    catTotals.set(cat, cur);
  }

  const categories: UnifiedCategoryRow[] = Array.from(catTotals.entries())
    .map(([name, st]) => {
      const limit = catBudgetMap.get(name) ?? null;
      const limitUsedPercent =
        limit && limit > 0 ? Math.round((st.spent / limit) * 100) : null;
      return {
        name,
        spentUah: st.spent,
        count: st.count,
        percentOfSpent:
          totalSpent > 0 ? Math.round((st.spent / totalSpent) * 100) : 0,
        monthlyLimitUah: limit,
        limitUsedPercent,
        isOverLimit: Boolean(limit && st.spent > limit),
      };
    })
    .sort((a, b) => b.spentUah - a.spentUah);

  // 6. Капітал, Середньозважена дохідність, Прогноз прибутку (1-в-1 із CapitalYieldMetrics.tsx)
  const capitalYield = calculateCapitalYieldMetrics({
    investments,
    savingsGoals,
    rates,
  });

  const historicalBurn = await loadCachedHistoricalBurn(
    supabase,
    allCycles,
    activeCycle,
    now.getTime()
  );

  let wealthSnapshot: WealthSnapshotSummary | null = null;
  if (investments.length > 0 || savingsGoals.length > 0) {
    wealthSnapshot = buildWealthSnapshot({
      investments,
      savingsGoals,
      rates,
      avgCycleSpendUah: historicalBurn.averageCycleSpend,
      completedCyclesCount: historicalBurn.completedCyclesCount,
      fallbackBudgetLimit: totalBudgetLimit,
      now,
    });

    if (
      rawPrevSnapshot &&
      Number(rawPrevSnapshot.net_worth_uah) > 0 &&
      rawPrevSnapshot.snapshot_date
    ) {
      const prevNetWorth = Number(rawPrevSnapshot.net_worth_uah);
      const diffUah = Math.round(wealthSnapshot.netWorthUah - prevNetWorth);
      const diffPct = Math.round((diffUah / prevNetWorth) * 1000) / 10;
      wealthSnapshot.deltaFromPrevious = {
        diffUah,
        diffPct,
        previousDate: rawPrevSnapshot.snapshot_date,
      };
    }
  }

  const activeInvestments: UnifiedInvestmentSummary[] = [];
  let archivedInvestmentsCount = 0;

  for (const inv of investments) {
    if (isInvestmentArchivedOrMatured(inv, todayIso)) {
      archivedInvestmentsCount += 1;
      continue;
    }
    const valUah = Math.round(
      convertToUah(Number(inv.current_value) || 0, inv.currency, rates)
    );
    const yieldPct = Number(inv.yield_percent) || 0;
    const annualProfitUah =
      yieldPct > 0 ? Math.round((valUah * yieldPct) / 100) : 0;

    activeInvestments.push({
      id: inv.id,
      name: sanitizePromptText(inv.asset_name, 80) || "Актив",
      assetType: inv.asset_type || "other",
      currentValue: Number(inv.current_value) || 0,
      investedAmount: Number(inv.invested_amount) || 0,
      currency: (inv.currency || "UAH").toUpperCase(),
      currentValueUah: valUah,
      yieldPercent: yieldPct,
      expectedAnnualProfitUah: annualProfitUah,
      maturityDate: inv.maturity_date ? inv.maturity_date.slice(0, 10) : null,
    });
  }
  activeInvestments.sort((a, b) => b.currentValueUah - a.currentValueUah);

  const normalizedGoals: UnifiedSavingsGoalSummary[] = savingsGoals
    .map((g) => {
      const currentAmount = Number(g.current_amount) || 0;
      const targetAmount =
        g.target_amount != null && Number(g.target_amount) > 0
          ? Number(g.target_amount)
          : null;
      const currentAmountUah = Math.round(
        convertToUah(currentAmount, g.currency, rates)
      );
      const targetAmountUah =
        targetAmount != null
          ? Math.round(convertToUah(targetAmount, g.currency, rates))
          : null;
      const progressPercent =
        targetAmount != null && targetAmount > 0
          ? Math.round((currentAmount / targetAmount) * 100)
          : null;

      return {
        id: g.id,
        name: sanitizePromptText(g.name, 80) || "Скарбничка",
        currentAmount,
        targetAmount,
        currency: (g.currency || "UAH").toUpperCase(),
        currentAmountUah,
        targetAmountUah,
        targetDate: g.target_date ? String(g.target_date).slice(0, 10) : null,
        isPiggyBank: isPiggyBank(g),
        progressPercent,
      };
    })
    .sort((a, b) => b.currentAmountUah - a.currentAmountUah);

  // Автоокруглення (скарбничка, поточний місяць у часовому поясі Києва)
  const currentKyivMonthPrefix = todayIso.slice(0, 7);
  const roundupFiltered = (rawRoundupTxs || []).filter((t) => {
    const m = (t.merchant_raw || "").toLowerCase();
    return (
      m.includes("округлення") || m.includes("решта") || t.source === "roundup"
    );
  });
  const totalRoundupAmount =
    Math.round(
      roundupFiltered.reduce((s, t) => s + (Number(t.amount) || 0), 0) * 100
    ) / 100;
  const monthRoundupAmount =
    Math.round(
      roundupFiltered
        .filter(
          (t) =>
            t.created_at &&
            getKyivDateString(new Date(t.created_at)).slice(0, 7) ===
              currentKyivMonthPrefix
        )
        .reduce((s, t) => s + (Number(t.amount) || 0), 0) * 100
    ) / 100;

  // 7. Wishlist & Cost-per-Use зведення
  let coolingCount = 0;
  let readyCount = 0;
  let pendingAmountUah = 0;
  let savedCount = 0;
  let savedAmountUah = 0;

  for (const w of wishlistItems) {
    const priceUah = convertToUah(
      Number(w.estimated_price) || 0,
      w.currency,
      rates
    );
    const effectiveStatus =
      w.status === "cooling" &&
      w.cooling_end_date &&
      new Date(w.cooling_end_date) <= now
        ? "ready"
        : w.status;

    if (effectiveStatus === "cooling") {
      coolingCount += 1;
      pendingAmountUah += priceUah;
    } else if (effectiveStatus === "ready") {
      readyCount += 1;
      pendingAmountUah += priceUah;
    } else if (effectiveStatus === "saved") {
      savedCount += 1;
      savedAmountUah += priceUah;
    }
  }

  let cpuInvestedUah = 0;
  let cpuSavedUah = 0;
  for (const item of costPerUseItems) {
    const priceUah = convertToUah(
      Number(item.purchase_price) || 0,
      item.currency,
      rates
    );
    const uses = Math.max(0, Number(item.total_uses ?? 0));
    cpuInvestedUah += priceUah;
    if (
      uses > 0 &&
      item.benchmark_cost_per_use &&
      Number(item.benchmark_cost_per_use) > 0
    ) {
      const benchUah = convertToUah(
        Number(item.benchmark_cost_per_use),
        item.currency,
        rates
      );
      cpuSavedUah += Math.max(0, benchUah * uses - priceUah);
    }
  }

  // 8. Підписки та найближчі події капіталу (30 днів)
  const upcomingSubscriptions: UnifiedUpcomingSubscription[] =
    upcomingSchedule.upcoming.map((u) => ({
      title: sanitizePromptText(u.title, 60),
      amount: Number(u.amount) || 0,
      currency: u.currency || "UAH",
      amountUah: Math.round(
        convertToUah(Number(u.amount) || 0, u.currency || "UAH", rates)
      ),
      dayOfMonth: u.day_of_month,
      daysRemaining: u.days_remaining,
      status: u.status,
    }));

  const upcomingCapitalEvents: UnifiedUpcomingEvent[] = [];
  let hasReit = false;
  for (const inv of investments) {
    if (isInvestmentArchivedOrMatured(inv, todayIso)) continue;
    if (inv.asset_type === "reit" && Number(inv.current_value) > 0) {
      hasReit = true;
    }
    if (Array.isArray(inv.coupons)) {
      for (const c of inv.coupons) {
        const d = typeof c?.date === "string" ? c.date.slice(0, 10) : "";
        if (d >= todayIso && d <= horizon30Iso) {
          upcomingCapitalEvents.push({
            dateIso: d,
            type: "ovdp_coupon",
            title: `Купон ${sanitizePromptText(inv.asset_name, 50)}`,
            amountUah: Math.round(
              convertToUah(Number(c.amount) || 0, inv.currency, rates)
            ),
          });
        }
      }
    }
    if (inv.maturity_date) {
      const md = inv.maturity_date.slice(0, 10);
      if (md >= todayIso && md <= horizon30Iso) {
        upcomingCapitalEvents.push({
          dateIso: md,
          type: "maturity",
          title: `Погашення ${sanitizePromptText(inv.asset_name, 50)}`,
          amountUah: Math.round(
            convertToUah(Number(inv.current_value) || 0, inv.currency, rates)
          ),
        });
      }
    }
  }
  if (hasReit) {
    const [y, m] = todayIso.split("-").map(Number);
    const candidateDates = [
      `${y}-${String(m).padStart(2, "0")}-10`,
      m === 12 ? `${y + 1}-01-10` : `${y}-${String(m + 1).padStart(2, "0")}-10`,
    ];
    for (const dIso of candidateDates) {
      if (dIso >= todayIso && dIso <= horizon30Iso) {
        upcomingCapitalEvents.push({
          dateIso: dIso,
          type: "inzhur_dividend",
          title: "Дивіденди Inzhur REIT",
          amountUah: null,
        });
        break;
      }
    }
  }
  for (const ev of financialEvents) {
    upcomingCapitalEvents.push({
      dateIso: ev.event_date.slice(0, 10),
      type: "calendar_event",
      title: sanitizePromptText(ev.title, 60),
      amountUah:
        ev.amount && Number(ev.amount) > 0
          ? Math.round(
              convertToUah(Number(ev.amount), ev.currency || "UAH", rates)
            )
          : null,
    });
  }
  upcomingCapitalEvents.sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  // 9. Останні та найбільші транзакції (пріоритет тегованим / коментованим)
  const sortedCycleTxs = [...cycleAllTxs].sort(
    (a, b) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  const taggedTxs = sortedCycleTxs.filter(
    (t) =>
      (Array.isArray(t.tags) && t.tags.length > 0) ||
      t.metadata?.comment ||
      t.metadata?.note ||
      t.metadata?.is_emergency ||
      t.metadata?.amortization
  );
  const taggedIds = new Set(taggedTxs.map((t) => t.id));
  const regularTxs = sortedCycleTxs.filter((t) => !taggedIds.has(t.id));
  const selectedRecent = [...taggedTxs, ...regularTxs].slice(0, recentLimit);

  const recentTransactions: UnifiedRecentTransaction[] = selectedRecent.map(
    (t) => {
      const tags = sanitizePromptTags(t.tags);
      const comment = sanitizePromptText(
        (t.metadata?.comment as string) || (t.metadata?.note as string) || "",
        100
      );
      const amort = t.metadata?.amortization;
      const amortMonths =
        amort && typeof amort === "object" && Number(amort.months) > 1
          ? Number(amort.months)
          : undefined;
      return {
        date: t.created_at.slice(0, 10),
        merchant: sanitizePromptText(t.merchant_raw, 60) || "Операція",
        amount: Number(t.amount) || 0,
        category: sanitizePromptText(t.category_name || "Інше", 50) || "Інше",
        type: t.type,
        ...(tags.length > 0 ? { tags } : {}),
        ...(comment ? { comment } : {}),
        ...(Boolean(t.metadata?.is_emergency) || tags.includes("форсмажор")
          ? { isEmergency: true }
          : {}),
        ...(amortMonths
          ? {
              amortizationMonths: amortMonths,
              amortizationMonthlyAmount:
                Number(amort?.monthly_amount) ||
                Math.round((Number(t.amount) || 0) / amortMonths),
            }
          : {}),
      };
    }
  );

  const topPurchases = [...cycleExpenseTxs]
    .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
    .slice(0, 5)
    .map((t) => ({
      date: t.created_at.slice(0, 10),
      merchant: sanitizePromptText(t.merchant_raw, 60) || "Операція",
      category: sanitizePromptText(t.category_name || "Інше", 50) || "Інше",
      amount: Number(t.amount) || 0,
    }));

  return {
    generatedAtIso: now.toISOString(),
    kyivNowStr,
    rates,
    cycle: {
      id: targetCycle?.id || null,
      name:
        sanitizePromptText(targetCycle?.name || "Поточний цикл", 60) ||
        "Поточний цикл",
      startDateIso: cycleRange.startDate.toISOString().slice(0, 10),
      endDateIso: cycleRange.endDate.toISOString().slice(0, 10),
      isActive: isTargetActive,
      daysTotal: pacing.cycle.daysTotal,
      daysPassed: pacing.cycle.daysPassed,
      daysRemaining,
    },
    budget: {
      totalBudgetLimit,
      unpaidRecurringTotal: Math.round(unpaidRecurringTotal),
      variableBudget: Math.round(variableBudget),
      totalSpent,
      remaining,
      discretionaryRemaining: pacing.budget.discretionaryRemaining,
      spentPercent,
      cycleIncomeUah,
      cycleInvestedUah,
    },
    pacing: {
      safeWeekdaySpend,
      safeWeekendSpend,
      flatDailySpend,
      todaySafeSpend,
      isTodayWeekend,
      statusLabel: pacing.pacing.statusLabel,
      advice: pacing.pacing.advice,
      projectedSurplusUah: pacing.surplusProjection.projectedSurplusAmount,
      projectedDeficitUah: pacing.surplusProjection.projectedDeficitAmount || 0,
    },
    categories,
    capitalYield,
    wealthSnapshot,
    investments: activeInvestments,
    archivedInvestmentsCount,
    savingsGoals: normalizedGoals,
    roundup: {
      monthAmountUah: monthRoundupAmount,
      totalAmountUah: totalRoundupAmount,
    },
    wishlist: {
      coolingCount,
      readyCount,
      pendingAmountUah: Math.round(pendingAmountUah),
      savedCount,
      savedAmountUah: Math.round(savedAmountUah),
    },
    costPerUse: {
      trackedCount: costPerUseItems.length,
      totalInvestedUah: Math.round(cpuInvestedUah),
      totalMoneySavedUah: Math.round(cpuSavedUah),
    },
    upcomingSubscriptions,
    upcomingCapitalEvents,
    recentTransactions,
    topPurchases,
    aiMemories,
  };
}
