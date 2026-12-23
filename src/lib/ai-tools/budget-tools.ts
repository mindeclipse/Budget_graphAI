import { SupabaseClient } from "@supabase/supabase-js";
import {
  BudgetCycle,
  CategoryBudget,
  InvestmentAsset,
  RecurringItem,
  Transaction,
} from "@/types/finance";
import {
  convertToUah,
  DEFAULT_RATES,
  isInvestmentArchivedOrMatured,
} from "@/lib/portfolio-analytics";
import { getCommercialRates } from "@/lib/currency";
import { getKyivDateString } from "@/lib/date-kyiv";
import {
  DEFAULT_CYCLE_DURATION_DAYS,
  getCycleDateRange,
} from "@/lib/cycle-utils";
import { buildUpcomingSchedule } from "@/lib/subscription-radar";
import { calculatePersonalCpi, CpiTransaction } from "@/lib/personal-cpi";
import { shiftKyivDateByYears } from "@/lib/date-kyiv";
import { sanitizePromptText } from "@/lib/ai-context/sanitize";

type ToolArgs = Record<string, unknown>;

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

export async function execBudgetAndCategoriesDetails(
  args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const includePersonalCpi = args.includePersonalCpi !== false;
  const now = new Date();

  const [cyclesRes, catBudgetsRes] = await Promise.all([
    Promise.resolve(
      supabase
        .from("budget_cycles")
        ?.select("id, name, start_date, end_date, budget_limit, is_active")
        ?.order?.("start_date", { ascending: false })
        ?.limit?.(4)
    ).catch(() => ({ data: [] as BudgetCycle[] })),
    Promise.resolve(
      supabase
        .from("category_budgets")
        ?.select("id, category_name, monthly_limit")
    ).catch(() => ({ data: [] as CategoryBudget[] })),
  ]);

  const cycles = (cyclesRes?.data || []) as BudgetCycle[];
  const activeCycle = cycles.find((c) => c.is_active) || cycles[0] || null;
  const prevCycle =
    cycles.find((c) => !c.is_active && c.id !== activeCycle?.id) || null;

  const currRange = getCycleDateRange(activeCycle, now);
  const prevRange = prevCycle ? getCycleDateRange(prevCycle, now) : null;

  const earliestIso = prevRange
    ? prevRange.startDate.toISOString()
    : currRange.startDate.toISOString();

  const txRes = await Promise.resolve(
    supabase
      .from("transactions")
      ?.select(
        "id, amount, merchant_raw, category_name, created_at, type, exclude_from_budget, tags, metadata"
      )
      ?.is?.("deleted_at", null)
      ?.eq?.("type", "expense")
      ?.eq?.("exclude_from_budget", false)
      ?.gte?.("created_at", earliestIso)
      ?.order?.("created_at", { ascending: false })
      ?.limit?.(2000)
  ).catch(() => ({ data: [] as Transaction[] }));

  const allExpenses = (txRes?.data || []) as Transaction[];
  const currEndMs = activeCycle?.end_date
    ? new Date(activeCycle.end_date).getTime()
    : Infinity;

  const currTxs = allExpenses.filter((t) => {
    const tm = new Date(t.created_at).getTime();
    return tm >= currRange.startMs && tm <= currEndMs;
  });

  const prevTxs = prevRange
    ? allExpenses.filter((t) => {
        const tm = new Date(t.created_at).getTime();
        return tm >= prevRange.startMs && tm <= prevRange.endMs;
      })
    : [];

  const budgetMap = new Map<string, number>();
  for (const cb of (catBudgetsRes?.data || []) as CategoryBudget[]) {
    if (cb.category_name && Number(cb.monthly_limit) > 0) {
      budgetMap.set(cb.category_name, Number(cb.monthly_limit));
    }
  }

  const currCatMap = new Map<string, { spent: number; count: number }>();
  const prevCatMap = new Map<string, number>();

  for (const t of currTxs) {
    const cat = sanitizePromptText(t.category_name || "Інше", 50) || "Інше";
    const cur = currCatMap.get(cat) || { spent: 0, count: 0 };
    cur.spent = Math.round((cur.spent + (Number(t.amount) || 0)) * 100) / 100;
    cur.count += 1;
    currCatMap.set(cat, cur);
  }
  for (const t of prevTxs) {
    const cat = sanitizePromptText(t.category_name || "Інше", 50) || "Інше";
    prevCatMap.set(
      cat,
      Math.round((prevCatMap.get(cat) || 0) + (Number(t.amount) || 0))
    );
  }

  const currTotal = Math.round(
    currTxs.reduce((s, t) => s + (Number(t.amount) || 0), 0)
  );
  const prevTotal = Math.round(
    prevTxs.reduce((s, t) => s + (Number(t.amount) || 0), 0)
  );

  const categoriesAudit = Array.from(currCatMap.entries())
    .map(([name, st]) => {
      const limit = budgetMap.get(name) ?? null;
      const prevSpent = prevCatMap.get(name) ?? 0;
      return {
        category: name,
        spentUah: Math.round(st.spent),
        count: st.count,
        limitUah: limit,
        remainingLimitUah: limit != null ? Math.round(limit - st.spent) : null,
        isOverLimit: Boolean(limit != null && st.spent > limit),
        prevCycleSpentUah: prevSpent,
        diffFromPrevUah: Math.round(st.spent - prevSpent),
      };
    })
    .sort((a, b) => b.spentUah - a.spentUah)
    .slice(0, 20);

  const amortizedPurchases = currTxs
    .filter((t) => {
      const a = t.metadata?.amortization;
      return a && typeof a === "object" && Number(a.months) > 1;
    })
    .slice(0, 10)
    .map((t) => ({
      date: t.created_at.slice(0, 10),
      merchant: sanitizePromptText(t.merchant_raw, 60),
      amountUah: Math.round(Number(t.amount) || 0),
      months: Number(t.metadata?.amortization?.months) || 1,
      monthlyAmountUah:
        Number(t.metadata?.amortization?.monthly_amount) ||
        Math.round(
          (Number(t.amount) || 0) /
            Math.max(1, Number(t.metadata?.amortization?.months) || 1)
        ),
    }));

  const emergencyExpenses = currTxs
    .filter(
      (t) =>
        Boolean(t.metadata?.is_emergency) ||
        (Array.isArray(t.tags) && t.tags.includes("форсмажор"))
    )
    .slice(0, 10)
    .map((t) => ({
      date: t.created_at.slice(0, 10),
      merchant: sanitizePromptText(t.merchant_raw, 60),
      amountUah: Math.round(Number(t.amount) || 0),
      category: sanitizePromptText(t.category_name, 50),
    }));

  // Personal CPI (YoY або базові перші 30 днів обліку)
  let personalCpi: ReturnType<typeof calculatePersonalCpi> | null = null;
  if (includePersonalCpi && currTxs.length > 0) {
    const yoyStart = shiftKyivDateByYears(currRange.startDate, -1);
    const yoyEnd = shiftKyivDateByYears(currRange.endDate, -1);

    const yoyRes = await Promise.resolve(
      supabase
        .from("transactions")
        ?.select(
          "id, amount, category_name, created_at, type, exclude_from_budget"
        )
        ?.is?.("deleted_at", null)
        ?.eq?.("type", "expense")
        ?.eq?.("exclude_from_budget", false)
        ?.gte?.("created_at", yoyStart.toISOString())
        ?.lte?.("created_at", yoyEnd.toISOString())
        ?.limit?.(1500)
    ).catch(() => ({ data: [] as CpiTransaction[] }));

    let comparisonTxs = (yoyRes?.data || []) as CpiTransaction[];
    let periodMode: "yoy" | "baseline" = "yoy";
    let previousPeriodLabel = "Минулий рік (YoY)";

    if (comparisonTxs.length === 0) {
      const earliestRes = await Promise.resolve(
        supabase
          .from("transactions")
          ?.select("created_at")
          ?.is?.("deleted_at", null)
          ?.eq?.("type", "expense")
          ?.eq?.("exclude_from_budget", false)
          ?.order?.("created_at", { ascending: true })
          ?.limit?.(1)
      ).catch(() => ({ data: [] as Array<{ created_at: string }> }));

      const firstDate = earliestRes?.data?.[0]?.created_at;
      if (firstDate) {
        const baseStart = new Date(firstDate);
        const baseEnd = new Date(
          baseStart.getTime() +
            DEFAULT_CYCLE_DURATION_DAYS * 24 * 60 * 60 * 1000
        );
        const baseRes = await Promise.resolve(
          supabase
            .from("transactions")
            ?.select(
              "id, amount, category_name, created_at, type, exclude_from_budget"
            )
            ?.is?.("deleted_at", null)
            ?.eq?.("type", "expense")
            ?.eq?.("exclude_from_budget", false)
            ?.gte?.("created_at", baseStart.toISOString())
            ?.lte?.("created_at", baseEnd.toISOString())
            ?.limit?.(1500)
        ).catch(() => ({ data: [] as CpiTransaction[] }));

        if (baseRes?.data && baseRes.data.length > 0) {
          comparisonTxs = baseRes.data as CpiTransaction[];
          periodMode = "baseline";
          previousPeriodLabel = `Базовий період (${baseStart.toISOString().slice(0, 7)})`;
        }
      }
    }

    if (comparisonTxs.length > 0) {
      personalCpi = calculatePersonalCpi(
        currTxs as CpiTransaction[],
        comparisonTxs,
        {
          periodMode,
          currentPeriodLabel: activeCycle?.name || "Поточний цикл",
          previousPeriodLabel,
        }
      );
    }
  }

  return {
    cycleName: activeCycle?.name || "Поточний цикл",
    currentCycleSpentUah: currTotal,
    previousCycleName: prevCycle?.name || null,
    previousCycleSpentUah: prevTotal,
    cycleDiffUah: prevCycle ? currTotal - prevTotal : null,
    categoriesAudit,
    amortizedPurchases,
    emergencyExpenses,
    personalCpi,
  };
}

export async function execSubscriptionsAndCalendar(
  args: ToolArgs,
  supabase: Pick<SupabaseClient, "from">
) {
  const daysAhead = Math.max(
    7,
    Math.min(180, Math.round(Number(args.daysAhead) || 60))
  );
  const now = new Date();
  const todayIso = getKyivDateString(now);
  const horizonIso = getKyivDateString(
    new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000)
  );

  const [invRes, calRes, recRes, activeCycleRes, rates] = await Promise.all([
    Promise.resolve(
      supabase
        .from("investments")
        ?.select(
          "id, asset_name, asset_type, current_value, currency, maturity_date, coupons, is_archived"
        )
        ?.eq?.("is_archived", false)
    ).catch(() => ({ data: [] as InvestmentAsset[] })),
    Promise.resolve(
      supabase
        .from("financial_events")
        ?.select("title, event_date, amount, currency, category, is_completed")
        ?.gte?.("event_date", todayIso)
        ?.lte?.("event_date", horizonIso)
        ?.eq?.("is_completed", false)
        ?.order?.("event_date", { ascending: true })
    ).catch(() => ({ data: [] })),
    Promise.resolve(
      supabase
        .from("recurring_templates")
        ?.select(
          "id, title, amount, currency, day_of_month, is_active, category_name"
        )
        ?.eq?.("is_active", true)
    ).catch(() => ({ data: [] as RecurringItem[] })),
    Promise.resolve(
      supabase
        .from("budget_cycles")
        ?.select("id, start_date, end_date, is_active")
        ?.eq?.("is_active", true)
        ?.limit?.(1)
        ?.maybeSingle?.()
    ).catch(() => ({ data: null as Partial<BudgetCycle> | null })),
    safeRates(),
  ]);

  const activeCycle = activeCycleRes?.data as Partial<BudgetCycle> | null;
  const cycleRange = getCycleDateRange(activeCycle, now);

  const cycleTxRes = await Promise.resolve(
    supabase
      .from("transactions")
      ?.select("id, amount, merchant_raw, category_name, created_at, type")
      ?.is?.("deleted_at", null)
      ?.eq?.("type", "expense")
      ?.gte?.("created_at", cycleRange.startDate.toISOString())
      ?.limit?.(1000)
  ).catch(() => ({ data: [] as Transaction[] }));

  const schedule = buildUpcomingSchedule(
    (recRes?.data || []) as RecurringItem[],
    (cycleTxRes?.data || []) as Transaction[],
    rates.USD,
    now,
    activeCycle?.start_date
  );

  const subscriptions = schedule.upcoming.slice(0, 20).map((u) => ({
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

  const events: Array<{
    date: string;
    type: string;
    title: string;
    amountUah: number | null;
  }> = [];

  let hasReit = false;
  for (const inv of (invRes?.data || []) as InvestmentAsset[]) {
    if (isInvestmentArchivedOrMatured(inv, todayIso)) continue;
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
            title: `Купон ${sanitizePromptText(inv.asset_name, 50)}`,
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
          title: `Погашення ${sanitizePromptText(inv.asset_name, 50)}`,
          amountUah: Math.round(
            convertToUah(Number(inv.current_value) || 0, inv.currency, rates)
          ),
        });
      }
    }
  }

  if (hasReit) {
    const [startY, startM] = todayIso.split("-").map(Number);
    for (let offsetM = 0; offsetM <= 6; offsetM++) {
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
      title: sanitizePromptText(ev.title, 60),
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
    unpaidSubscriptionsTotalUah: Math.round(
      schedule.metrics.remaining_this_month
    ),
    subscriptions,
    totalExpectedInflowUah,
    events: events.slice(0, 25),
  };
}
