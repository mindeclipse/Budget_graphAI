import { describe, it, expect } from "vitest";
import {
  buildWealthSnapshot,
  formatWealthContextForPrompt,
} from "@/lib/wealth-snapshot";
import {
  formatWeeklyDigestHtml,
  formatCycleSummaryHtml,
} from "@/lib/telegram-digest/formatters";
import { InvestmentAsset, SavingsGoal } from "@/types/finance";

describe("Wealth Snapshot & Telegram Digest Stage 1", () => {
  const sampleInvestments: InvestmentAsset[] = [
    {
      id: 1,
      asset_name: "ОВДП 16.5%",
      asset_type: "bonds",
      invested_amount: 180000,
      current_value: 200000,
      currency: "UAH",
      yield_percent: 16.5,
      coupons: [
        { date: "2026-12-18", amount: 16500 },
        { date: "2027-06-18", amount: 16500 },
      ],
      is_archived: false,
      created_at: "2026-01-01T00:00:00.000Z",
    },
    {
      id: 2,
      asset_name: "Inzhur Житній",
      asset_type: "reit",
      invested_amount: 50000,
      current_value: 60000,
      currency: "UAH",
      yield_percent: 12,
      is_archived: false,
      created_at: "2026-01-01T00:00:00.000Z",
    },
    {
      id: 3,
      asset_name: "Погашена ОВДП",
      asset_type: "bonds",
      invested_amount: 50000,
      current_value: 50000,
      currency: "UAH",
      yield_percent: 15,
      is_archived: true,
      created_at: "2025-01-01T00:00:00.000Z",
    },
  ];

  const sampleGoals: SavingsGoal[] = [
    {
      id: 1,
      name: "Збереження $ Кеш",
      current_amount: 2000,
      target_amount: null,
      currency: "USD",
      created_at: "2026-01-01T00:00:00.000Z",
    },
    {
      id: 2,
      name: "Подушка UAH",
      current_amount: 20000,
      target_amount: null,
      currency: "UAH",
      created_at: "2026-01-01T00:00:00.000Z",
    },
  ];

  it("коректно рахує Net Worth, пасивний дохід, Runway та найближчі виплати (14 дн.)", () => {
    const snap = buildWealthSnapshot({
      investments: sampleInvestments,
      savingsGoals: sampleGoals,
      rates: { USD: 45, EUR: 49, PLN: 11 },
      avgCycleSpendUah: 35000,
      completedCyclesCount: 4,
      now: new Date("2026-12-08T10:00:00.000Z"),
    });

    // Інвестиції: 200 000 + 60 000 = 260 000 (архівна ігнорується)
    // Скарбнички: 2000 * 45 + 20 000 = 110 000
    // Net Worth: 370 000 ₴
    expect(snap.investmentsUah).toBe(260000);
    expect(snap.savingsUah).toBe(110000);
    expect(snap.netWorthUah).toBe(370000);
    expect(snap.netWorthUsd).toBe(Math.round(370000 / 45));

    // Пасивний дохід: (200k*16.5% + 60k*12%) / 12 = (33000 + 7200) / 12 = 3350 ₴/міс
    expect(snap.passiveIncomeMonthlyUah).toBe(3350);
    // Runway: 110 000 / 35 000 = 3.1 міс.
    expect(snap.runwayMonths).toBe(3.1);
    expect(snap.completedCyclesCount).toBe(4);

    // Структура активів (лише > 0 ₴)
    expect(snap.assetBreakdown.map((a) => a.key)).toEqual([
      "bonds",
      "savings",
      "reit",
    ]);

    // Найближчі виплати на 14 днів від 2026-12-08: Inzhur 2026-12-10 + ОВДП 2026-12-18
    expect(snap.upcomingPayouts.length).toBe(2);
    expect(snap.upcomingPayouts[0].dateIso).toBe("2026-12-10");
    expect(snap.upcomingPayouts[0].title).toContain("Inzhur");
    expect(snap.upcomingPayouts[1].dateIso).toBe("2026-12-18");
    expect(snap.upcomingPayouts[1].amountUah).toBe(16500);

    const promptText = formatWealthContextForPrompt({
      ...snap,
      deltaFromPrevious: {
        diffUah: 12500,
        diffPct: 3.5,
        previousDate: "2026-11-10",
      },
    });
    expect(promptText).toContain("Чистий капітал");
    expect(promptText).toContain("+3.5%");
    expect(promptText).toContain("ОВДП");
    expect(promptText).toContain("Inzhur");
  });

  it("тижневий дайджест НЕ містить Мікро-челендж та НЕ містить блок Капітал & Перспективи", () => {
    const html = formatWeeklyDigestHtml({
      currentWeekStart: new Date("2026-12-01T00:00:00.000Z"),
      now: new Date("2026-12-08T00:00:00.000Z"),
      thisWeekSpent: 8400,
      wowText: "-12% до минулого тижня",
      sortedCategories: [{ name: "Продукти", amount: 5000, percent: 60 }],
      totalInvestedThisWeek: 0,
      totalSavedThisWeek: 1000,
      cycleInfo: {
        remainingBudget: 20000,
        daysRemaining: 14,
        safeWeekdaySpend: 1200,
        safeWeekendSpend: 1600,
      },
      coachAdvice: {
        behavioralInsight: "Витрати тижня стабільні.",
        capitalFeedback: "Подушка поповнена на 1 000 ₴.",
      },
    });

    expect(html).toContain("Патерн тижня");
    expect(html).toContain("Капітал &amp; Сила волі");
    expect(html).not.toContain("Мікро-челендж");
    expect(html).not.toContain("Капітал &amp; Перспективи");
  });

  it("місячний Підсумок циклу рендерить блок Капітал & Перспективи з динамікою Net Worth", () => {
    const snap = buildWealthSnapshot({
      investments: sampleInvestments,
      savingsGoals: sampleGoals,
      rates: { USD: 45, EUR: 49, PLN: 11 },
      avgCycleSpendUah: 35000,
      completedCyclesCount: 4,
      now: new Date("2026-12-08T10:00:00.000Z"),
    });
    snap.deltaFromPrevious = {
      diffUah: 15000,
      diffPct: 4.2,
      previousDate: "2026-11-08",
    };

    const html = formatCycleSummaryHtml({
      cycleName: "Листопад–Грудень",
      cycleDurationDays: 30,
      budgetLimit: 35000,
      totalSpent: 31000,
      isSaved: true,
      savedAmount: 4000,
      savedPercent: "11.4",
      piggyBankAmount: 2800,
      topCategories: [
        { rank: 1, name: "Продукти", amount: 14000, percent: "45.2" },
      ],
      topPurchases: [],
      totalCycleInvested: 10000,
      totalCycleSaved: 4000,
      wealthSnapshot: snap,
      aiConclusion: "Цикл закрито з профіцитом.",
    });

    expect(html).toContain("Капітал &amp; Перспективи");
    expect(html).toContain("+4.2%");
    expect(html).toContain("ОВДП");
    expect(html).toContain("Inzhur");
    expect(html).toContain("Runway: <b>3.1 міс.</b>");
    expect(html).toContain("Найближчі виплати (14 дн.)");
  });
});
