import { BudgetCycle, Transaction } from "@/types/finance";
import {
  getKyivCalendarMonthRange,
  getKyivDateString,
  getKyivMonthKey,
} from "@/lib/date-kyiv";

export const DEFAULT_CYCLE_DURATION_DAYS = 30;
export const FALLBACK_BUDGET_LIMIT = 35000;
export const DEFAULT_BUDGET_LIMIT = FALLBACK_BUDGET_LIMIT;

/**
 * Обчислює ковзну початкову дату базової лінії звичок (за замовчуванням 120 днів),
 * гарантуючи включення старту активного циклу та запобігаючи необмеженим full-table scan.
 */
export function getRollingHabitBaselineIso(
  cycleStartDate: Date,
  now: Date = new Date(),
  lookbackDays: number = 120
): string {
  const rollingStart = new Date(
    now.getTime() - lookbackDays * 24 * 60 * 60 * 1000
  );
  const effective =
    cycleStartDate.getTime() < rollingStart.getTime()
      ? cycleStartDate
      : rollingStart;
  return effective.toISOString();
}

/**
 * Безпечно застосовує .order("created_at", { ascending: false }) та .limit(maxRows)
 * до Supabase-запиту (сумісно з реальним PostgREST-клієнтом та спрощеними тест-моками).
 */
export function applyCreatedAtOrderAndLimit<T>(
  query: T,
  maxRows: number = 1000
): T {
  let q: any = query;
  if (q && typeof q.order === "function") {
    q = q.order("created_at", { ascending: false });
  }
  if (q && typeof q.limit === "function") {
    q = q.limit(maxRows);
  }
  return q as T;
}

export interface CycleDateRange {
  startDate: Date;
  endDate: Date;
  startMs: number;
  endMs: number;
}

/**
 * Отримує YYYY-MM-DD для поточної дати за київським часом
 */
export function getKyivDateIso(d: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Kyiv",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  } catch {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
}

export interface EstimatedCycleEndResult {
  startDateIso: string;
  nominalEndDateIso: string;
  effectiveEndDateIso: string;
  isCompleted: boolean;
  isExtended: boolean;
}

/**
 * Розраховує орієнтовну або актуальну дату закінчення циклу:
 * 1. Якщо цикл завершено (є end_date), повертає збережену дату end_date.
 * 2. Якщо цикл активний (end_date немає):
 *    - За замовчуванням: орієнтовно рівно 1 місяць після start_date (наприклад 08.09 -> 08.10).
 *    - Якщо 1 місяць уже минув (сьогодні > номінального кінця), а новий цикл ще не розпочато,
 *      продовжує цикл далі і щодня оновлює дату кінця на поточну дату (todayIso).
 */
export function calculateEstimatedCycleEnd(
  startDateStr: string,
  endDateStr?: string | null,
  todayIso: string = getKyivDateIso()
): EstimatedCycleEndResult {
  const startDateIso = startDateStr.slice(0, 10);

  if (endDateStr) {
    const closedEndIso = endDateStr.slice(0, 10);
    return {
      startDateIso,
      nominalEndDateIso: closedEndIso,
      effectiveEndDateIso: closedEndIso,
      isCompleted: true,
      isExtended: false,
    };
  }

  // Розрахунок 1 місяця після дати початку:
  const [y, m, d] = startDateIso.split("-").map(Number);
  let targetYear = y;
  let targetMonth = m + 1; // 1-indexed: наступний місяць
  if (targetMonth > 12) {
    targetMonth = 1;
    targetYear += 1;
  }
  const daysInTargetMonth = new Date(targetYear, targetMonth, 0).getDate();
  const clampedDay = Math.min(d, daysInTargetMonth);
  const nominalEndDateIso = `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;

  const isExtended = todayIso > nominalEndDateIso;
  const effectiveEndDateIso = isExtended ? todayIso : nominalEndDateIso;

  return {
    startDateIso,
    nominalEndDateIso,
    effectiveEndDateIso,
    isCompleted: false,
    isExtended,
  };
}

/**
 * Отримує точні межі періоду для активного циклу або календарного місяця (якщо цикл відсутній).
 */
export function getCycleDateRange(
  cycle?: Partial<BudgetCycle> | null,
  fallbackDate: Date = new Date()
): CycleDateRange {
  if (cycle && cycle.start_date) {
    const startDate = new Date(cycle.start_date);
    const endDate = cycle.end_date
      ? new Date(cycle.end_date)
      : new Date(
          startDate.getTime() +
            DEFAULT_CYCLE_DURATION_DAYS * 24 * 60 * 60 * 1000
        );

    return {
      startDate,
      endDate,
      startMs: startDate.getTime(),
      endMs: endDate.getTime(),
    };
  }

  const { startDate, endDate } = getKyivCalendarMonthRange(fallbackDate);

  return {
    startDate,
    endDate,
    startMs: startDate.getTime(),
    endMs: endDate.getTime(),
  };
}

/**
 * Розраховує кількість днів, що залишилися до кінця активного циклу або поточного місяця.
 */
export function calculateCycleDaysRemaining(
  cycle?: Partial<BudgetCycle> | null,
  fallbackDate: Date = new Date(),
  now: Date = new Date()
): number {
  const isCurrentMonth = getKyivMonthKey(now) === getKyivMonthKey(fallbackDate);

  if (cycle && cycle.start_date && isCurrentMonth) {
    const range = getCycleDateRange(cycle, fallbackDate);
    const diffMs = range.endDate.getTime() - now.getTime();
    const msPerDay = 1000 * 60 * 60 * 24;
    return Math.max(0, Math.ceil(diffMs / msPerDay));
  }

  if (isCurrentMonth) {
    const [year, month, day] = getKyivDateString(now).split("-").map(Number);
    const totalDaysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return Math.max(1, totalDaysInMonth - day + 1);
  }

  return 0;
}

/**
 * Фільтрує список сутностей (транзакцій) за часовим вікном [startMs, endMs].
 */
export function filterTransactionsByDateRange<T extends { created_at: string }>(
  items: T[],
  startMs: number,
  endMs: number
): T[] {
  return items.filter((item) => {
    const time = new Date(item.created_at).getTime();
    return time >= startMs && time <= endMs;
  });
}

/**
 * Знаходить зарплатний цикл, що відповідає обраному календарному місяцю (за датою старту в часовому поясі Києва).
 */
export function findCycleForMonth(
  cycles: BudgetCycle[] | null | undefined,
  activeCycle: BudgetCycle | null | undefined,
  selectedDate: Date,
  now: Date = new Date()
): BudgetCycle | null {
  const isCurrentMonth =
    now.getFullYear() === selectedDate.getFullYear() &&
    now.getMonth() === selectedDate.getMonth();

  if (isCurrentMonth && activeCycle) {
    return activeCycle;
  }

  if (!cycles || cycles.length === 0) {
    return isCurrentMonth ? activeCycle || null : null;
  }

  const targetMonthKey = `${selectedDate.getFullYear()}-${String(
    selectedDate.getMonth() + 1
  ).padStart(2, "0")}`;

  const matched = cycles.find((c) => {
    if (!c.start_date) return false;
    const startKyivIso = getKyivDateIso(new Date(c.start_date));
    return startKyivIso.slice(0, 7) === targetMonthKey;
  });

  return matched || null;
}

/**
 * Фільтрує транзакції, що входять у ліміт витрат активного або обраного історичного циклу (витрати, що не виключені з бюджету).
 */
export function filterBudgetTransactions(
  transactions: Transaction[],
  activeCycle: Partial<BudgetCycle> | null | undefined,
  isCurrentMonth: boolean,
  monthTransactions: Transaction[]
): Transaction[] {
  if (
    !activeCycle ||
    !activeCycle.start_date ||
    (!isCurrentMonth && !activeCycle.end_date)
  ) {
    return monthTransactions;
  }

  const cycleStart = new Date(activeCycle.start_date).getTime();
  const cycleEnd = activeCycle.end_date
    ? new Date(activeCycle.end_date).getTime()
    : Infinity;

  return transactions.filter((t) => {
    if (t.exclude_from_budget || t.type !== "expense") return false;
    const txTime = new Date(t.created_at).getTime();
    return txTime >= cycleStart && txTime <= cycleEnd;
  });
}

export interface HistoricalCycleBurnResult {
  averageCycleSpend: number;
  completedCyclesCount: number;
}

/**
 * Розраховує середню суму бюджетних витрат по всіх попередніх (завершених/неактивних) циклах у базі.
 * Активний цикл виключається, щоб у перші дні нового циклу Runway не завищувався.
 * Порожні цикли (0 ₴) ігноруються, щоб не спотворювати середнє.
 */
export function calculateAveragePreviousCyclesSpend(
  cycles: Partial<BudgetCycle>[] | null | undefined,
  transactions: Array<
    Pick<
      Transaction,
      "amount" | "created_at" | "type" | "exclude_from_budget"
    > & {
      deleted_at?: string | null;
    }
  >,
  activeCycle?: Partial<BudgetCycle> | null
): HistoricalCycleBurnResult {
  if (!cycles || cycles.length === 0 || transactions.length === 0) {
    return { averageCycleSpend: 0, completedCyclesCount: 0 };
  }

  const sortedAllCycles = [...cycles]
    .filter((c): c is Partial<BudgetCycle> & { start_date: string } =>
      Boolean(c.start_date)
    )
    .sort(
      (a, b) =>
        new Date(a.start_date).getTime() - new Date(b.start_date).getTime()
    );

  // Попередні цикли = неактивні та не рівні activeCycle
  const previousCycles = sortedAllCycles.filter(
    (c) => !c.is_active && (activeCycle?.id == null || c.id !== activeCycle.id)
  );

  if (previousCycles.length === 0) {
    return { averageCycleSpend: 0, completedCyclesCount: 0 };
  }

  // Попередньо фільтруємо лише релевантні бюджетні витрати
  const eligibleExpenses: Array<{ time: number; amount: number }> = [];
  for (const t of transactions) {
    if (t.deleted_at) continue;
    if (t.exclude_from_budget || t.type !== "expense") continue;
    const amount = Number(t.amount) || 0;
    if (amount <= 0) continue;
    const time = new Date(t.created_at).getTime();
    if (!Number.isNaN(time)) {
      eligibleExpenses.push({ time, amount });
    }
  }

  if (eligibleExpenses.length === 0) {
    return { averageCycleSpend: 0, completedCyclesCount: 0 };
  }

  let totalSpendAcrossCycles = 0;
  let countedCycles = 0;

  for (const cycle of previousCycles) {
    const startMs = new Date(cycle.start_date).getTime();
    if (Number.isNaN(startMs)) continue;

    let endMs: number;
    if (cycle.end_date) {
      endMs = new Date(cycle.end_date).getTime();
    } else {
      // Якщо end_date не заповнено, беремо старт наступного хронологічного циклу або +30 днів
      const idx = sortedAllCycles.indexOf(cycle);
      const nextCycle =
        idx >= 0 && idx + 1 < sortedAllCycles.length
          ? sortedAllCycles[idx + 1]
          : null;
      endMs = nextCycle
        ? new Date(nextCycle.start_date).getTime() - 1
        : startMs + DEFAULT_CYCLE_DURATION_DAYS * 24 * 60 * 60 * 1000;
    }

    if (Number.isNaN(endMs) || endMs < startMs) continue;

    let cycleSpend = 0;
    for (const tx of eligibleExpenses) {
      if (tx.time >= startMs && tx.time <= endMs) {
        cycleSpend += tx.amount;
      }
    }

    if (cycleSpend > 0) {
      totalSpendAcrossCycles += cycleSpend;
      countedCycles += 1;
    }
  }

  if (countedCycles === 0) {
    return { averageCycleSpend: 0, completedCyclesCount: 0 };
  }

  return {
    averageCycleSpend: Math.round(totalSpendAcrossCycles / countedCycles),
    completedCyclesCount: countedCycles,
  };
}
