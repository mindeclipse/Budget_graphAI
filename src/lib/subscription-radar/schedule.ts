import { Transaction, RecurringItem } from "@/types/finance";
import { cleanMerchantRaw } from "@/lib/normalize";
import {
  ScheduleItemStatus,
  UpcomingScheduleItem,
  SubscriptionRadarMetrics,
} from "./types";

/**
 * Будує графік майбутніх списань на поточний місяць та розраховує фінансові метрики.
 */
export function buildUpcomingSchedule(
  templates: RecurringItem[],
  currentMonthTransactions: Transaction[],
  usdRate: number = 44.0,
  referenceDate: Date = new Date(),
  cycleStartDate?: Date | string | null
): { upcoming: UpcomingScheduleItem[]; metrics: SubscriptionRadarMetrics } {
  const activeTemplates = templates.filter((t) => t.is_active);
  const currentDay = referenceDate.getDate();
  const daysInCurrentMonth = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth() + 1,
    0
  ).getDate();

  const parsedCycleStart =
    cycleStartDate != null ? new Date(cycleStartDate) : null;
  const hasValidCycleStart =
    parsedCycleStart !== null && !isNaN(parsedCycleStart.getTime());
  const refDayStart = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );

  // Витрати поточного місяця
  const monthExpenses = currentMonthTransactions.filter(
    (t) => t.type === "expense" && !t.exclude_from_budget
  );

  // Попередній індекс явних прив'язок metadata.recurring_id, щоб fuzzy-пошук не перехопив їх для іншого шаблону
  const explicitRecurringTxByTemplateId = new Map<number, Transaction>();
  const explicitlyClaimedTxIds = new Set<number>();

  for (const tx of monthExpenses) {
    const rawRecId = tx.metadata?.recurring_id;
    const parsedRecId = rawRecId != null ? Number(rawRecId) : NaN;
    if (Number.isFinite(parsedRecId) && parsedRecId > 0) {
      if (!explicitRecurringTxByTemplateId.has(parsedRecId)) {
        explicitRecurringTxByTemplateId.set(parsedRecId, tx);
        if (tx.id != null) {
          explicitlyClaimedTxIds.add(tx.id);
        }
      }
    }
  }

  const consumedTxIds = new Set<number>();
  const consumedTxRefs = new Set<Transaction>();

  const upcoming: UpcomingScheduleItem[] = [];

  let monthlyTotal = 0;
  let paidThisMonth = 0;
  let remainingThisMonth = 0;

  for (const tmpl of activeTemplates) {
    const isUsd = tmpl.currency === "USD";
    const expectedUah = isUsd
      ? Math.round(Number(tmpl.amount) * usdRate)
      : Number(tmpl.amount);

    monthlyTotal += expectedUah;

    // 0. Прямий збіг за ID шаблону в метаданих транзакції
    let matchedTx: Transaction | undefined =
      explicitRecurringTxByTemplateId.get(tmpl.id);

    // 1-2. Якщо явної прив'язки немає — шукаємо серед вільних транзакцій (кожна транзакція матчить максимум 1 шаблон)
    if (!matchedTx) {
      const rawTmplLower = tmpl.title.trim().toLowerCase();
      const cleanTmpl = cleanMerchantRaw(tmpl.title).trim().toLowerCase();

      matchedTx = monthExpenses.find((tx) => {
        if (consumedTxRefs.has(tx)) return false;
        if (
          tx.id != null &&
          (consumedTxIds.has(tx.id) || explicitlyClaimedTxIds.has(tx.id))
        ) {
          return false;
        }
        if (tx.metadata?.recurring_id != null) {
          return Number(tx.metadata.recurring_id) === tmpl.id;
        }

        const rawTxLower = (tx.merchant_raw || "").trim().toLowerCase();

        // 1. Якщо джерело 'recurring' і збігається непорожня назва
        if (
          tx.source === "recurring" &&
          rawTxLower.length >= 2 &&
          rawTmplLower.length >= 2 &&
          (rawTxLower.includes(rawTmplLower) ||
            rawTmplLower.includes(rawTxLower))
        ) {
          return true;
        }

        // 2. Якщо це звичайна транзакція з подібним мерчантом (мін. 2 символи) і сумою (±15%)
        const cleanTx = cleanMerchantRaw(tx.merchant_raw || "")
          .trim()
          .toLowerCase();

        const cleanNameMatch =
          cleanTx.length >= 2 &&
          cleanTmpl.length >= 2 &&
          (cleanTx.includes(cleanTmpl) || cleanTmpl.includes(cleanTx));

        const rawNameMatch =
          rawTxLower.length >= 2 &&
          rawTmplLower.length >= 2 &&
          (rawTxLower.includes(rawTmplLower) ||
            rawTmplLower.includes(rawTxLower));

        const amountMatch =
          Math.abs(Number(tx.amount) - expectedUah) /
            Math.max(1, expectedUah) <=
          0.15;

        return (cleanNameMatch || rawNameMatch) && amountMatch;
      });
    }

    if (matchedTx) {
      consumedTxRefs.add(matchedTx);
      if (matchedTx.id != null) {
        consumedTxIds.add(matchedTx.id);
      }
    }

    let status: ScheduleItemStatus;
    const clampedCalendarDueDay = Math.min(
      Math.max(1, tmpl.day_of_month),
      daysInCurrentMonth
    );
    let daysRemaining = clampedCalendarDueDay - currentDay;

    if (hasValidCycleStart && parsedCycleStart) {
      const startYear = parsedCycleStart.getFullYear();
      const startMonth = parsedCycleStart.getMonth();
      const startDay = parsedCycleStart.getDate();

      const targetMonthOffset = tmpl.day_of_month >= startDay ? 0 : 1;
      const targetYearMonth = new Date(
        startYear,
        startMonth + targetMonthOffset,
        1
      );
      const daysInTargetMonth = new Date(
        targetYearMonth.getFullYear(),
        targetYearMonth.getMonth() + 1,
        0
      ).getDate();
      const clampedDay = Math.min(
        Math.max(1, tmpl.day_of_month),
        daysInTargetMonth
      );
      const dueDate = new Date(
        targetYearMonth.getFullYear(),
        targetYearMonth.getMonth(),
        clampedDay
      );
      daysRemaining = Math.round(
        (dueDate.getTime() - refDayStart.getTime()) / 86400000
      );
    }

    if (matchedTx) {
      status = "paid";
      daysRemaining = 0;
      paidThisMonth += Number(matchedTx.amount);
    } else {
      if (daysRemaining === 0) {
        status = "due_today";
      } else if (daysRemaining > 0) {
        status = "upcoming";
      } else {
        status = "overdue";
      }
      remainingThisMonth += expectedUah;
    }

    upcoming.push({
      id: tmpl.id,
      title: tmpl.title,
      amount: Number(tmpl.amount),
      currency: tmpl.currency || "UAH",
      category_name: tmpl.category_name,
      day_of_month: tmpl.day_of_month,
      status,
      days_remaining: daysRemaining,
      paid_at: matchedTx?.created_at,
      paid_amount: matchedTx ? Number(matchedTx.amount) : undefined,
      matched_transaction_id: matchedTx ? matchedTx.id : undefined,
    });
  }

  // Сортуємо: спочатку актуальні та майбутні (сьогодні, найближчі дні), потім прострочені, в кінці вже сплачені
  const statusOrder: Record<ScheduleItemStatus, number> = {
    due_today: 0,
    upcoming: 1,
    overdue: 2,
    paid: 3,
  };

  upcoming.sort((a, b) => {
    if (statusOrder[a.status] !== statusOrder[b.status]) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    if (a.days_remaining !== b.days_remaining) {
      return a.days_remaining - b.days_remaining;
    }
    return a.day_of_month - b.day_of_month;
  });

  const annualTotal = monthlyTotal * 12;

  return {
    upcoming,
    metrics: {
      monthly_total: monthlyTotal,
      annual_total: annualTotal,
      paid_this_month: paidThisMonth,
      remaining_this_month: remainingThisMonth,
      detected_count: 0, // буде додано в контролері
    },
  };
}
