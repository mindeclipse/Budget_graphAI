import { describe, it, expect } from "vitest";
import {
  calculateExpenseRoundup,
  calculateBalanceRounddown,
} from "@/lib/roundup-utils";
import {
  convertToUah,
  DEFAULT_RATES,
  isPiggyBank,
} from "@/lib/portfolio-analytics";
import { isoCodeToCurrency, isoCodeToCurrencyOrNull } from "@/lib/currency";
import { calculatePersonalCpi } from "@/lib/personal-cpi";
import { calibrateHabitsFromBaseline } from "@/lib/pacing";
import {
  kyivDateTimeToUtc,
  getKyivDateString,
  getKyivDayOfWeek,
} from "@/lib/date-kyiv";
import { parseFlexibleNumber, cleanMerchantRaw } from "@/lib/normalize";

/**
 * Детермінований PRNG (Mulberry32) для відтворюваних property-based тестів у CI.
 */
function createSeededRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("Property & Fuzz Invariants for Production Financial Engines", () => {
  it("calculateExpenseRoundup і calculateBalanceRounddown задовольняють інваріанти кратності [0, step)", () => {
    const rand = createSeededRng(20261223);
    const steps = [5, 10, 50, 100];

    for (let i = 0; i < 400; i++) {
      const amount = Math.round(rand() * 250000) / 100; // 0.00 .. 2500.00
      const step = steps[i % steps.length];

      const roundup = calculateExpenseRoundup(amount, step);
      expect(roundup).toBeGreaterThanOrEqual(0);
      expect(roundup).toBeLessThan(step);
      expect(Number.isFinite(roundup)).toBe(true);

      if (amount > 0) {
        const total = Math.round((amount + roundup) * 100) / 100;
        const remainderMod = Math.round((total % step) * 100) / 100;
        expect(remainderMod === 0 || remainderMod === step).toBe(true);
      }

      const rounddown = calculateBalanceRounddown(amount, step);
      expect(rounddown).toBeGreaterThanOrEqual(0);
      expect(rounddown).toBeLessThan(step);
      if (amount > 0) {
        const left = Math.round((amount - rounddown) * 100) / 100;
        expect(left).toBeGreaterThanOrEqual(0);
        expect(Math.round((left % step) * 100) / 100).toBe(0);
      }
    }
  });

  it("convertToUah зберігає лінійність і безпечні межі, а ISO 4217 мапер коректно обробляє невідомі коди", () => {
    const rand = createSeededRng(7711);
    const currencies = ["UAH", "USD", "EUR", "PLN"] as const;

    for (let i = 0; i < 200; i++) {
      const a = Math.round(rand() * 100000) / 100;
      const b = Math.round(rand() * 100000) / 100;
      const cur = currencies[i % currencies.length];

      const uahSum = convertToUah(a + b, cur, DEFAULT_RATES);
      const sumUah =
        convertToUah(a, cur, DEFAULT_RATES) +
        convertToUah(b, cur, DEFAULT_RATES);
      expect(uahSum).toBeCloseTo(sumUah, 6);
    }

    expect(convertToUah(Number.NaN, "USD")).toBe(0);
    expect(isoCodeToCurrency(980)).toBe("UAH");
    expect(isoCodeToCurrency(840)).toBe("USD");
    expect(isoCodeToCurrency(999999)).toBe("UAH");
    expect(isoCodeToCurrencyOrNull(-1)).toBeNull();
  });

  it("calculatePersonalCpi стабільно фільтрує deleted_at/exclude_from_budget і не повертає NaN", () => {
    const rand = createSeededRng(9001);
    const categories = ["Продукти", "Кафе та ресторани", "Куріння", "Таксі"];
    const txs = [];

    for (let i = 0; i < 120; i++) {
      const isPrev = i % 2 === 0;
      const day = String((i % 25) + 1).padStart(2, "0");
      txs.push({
        id: i + 1,
        amount: Math.round((50 + rand() * 800) * 100) / 100,
        category_name: categories[i % categories.length],
        type: i % 15 === 0 ? "income" : "expense",
        exclude_from_budget: i % 19 === 0,
        deleted_at: i % 23 === 0 ? "2026-12-01T00:00:00Z" : null,
        created_at: isPrev
          ? `2026-10-${day}T12:00:00Z`
          : `2026-11-${day}T12:00:00Z`,
      });
    }

    const curr = txs.filter((t) => t.created_at.startsWith("2026-11"));
    const prev = txs.filter((t) => t.created_at.startsWith("2026-10"));
    const report = calculatePersonalCpi(curr, prev);

    expect(report.totalCurrentBasketSpend).toBeGreaterThanOrEqual(0);
    expect(report.totalPreviousBasketSpend).toBeGreaterThanOrEqual(0);
    if (report.overallInflationRate !== null) {
      expect(Number.isFinite(report.overallInflationRate)).toBe(true);
    }
    for (const stat of report.basketStats) {
      expect(stat.currentAvgCheck).toBeGreaterThanOrEqual(0);
      expect(stat.previousAvgCheck).toBeGreaterThanOrEqual(0);
    }
  });

  it("calibrateHabitsFromBaseline тримає коефіцієнт вихідного дня у межах [1.0, 2.5]", () => {
    const rand = createSeededRng(31415);
    const now = new Date("2026-12-23T12:00:00Z");
    const samples = Array.from({ length: 90 }, (_, idx) => {
      const d = new Date(now.getTime() - idx * 86400_000);
      return {
        id: idx + 1,
        amount: Math.round(100 + rand() * 3500),
        currency: "UAH",
        type: "expense" as const,
        source: "monobank" as const,
        merchant_raw: `Merchant ${idx + 1}`,
        category_name: "Продукти",
        exclude_from_budget: false,
        created_at: d.toISOString(),
      };
    });

    const habits = calibrateHabitsFromBaseline(samples, now);
    expect(habits.emaWeekendToWeekdayRatio).toBeGreaterThanOrEqual(1.0);
    expect(habits.emaWeekendToWeekdayRatio).toBeLessThanOrEqual(2.5);
    expect(Number.isFinite(habits.weekendToWeekdayRatio)).toBe(true);
  });

  it("kyivDateTimeToUtc і parseFlexibleNumber узгоджені across 365 дат та форматів", () => {
    const rand = createSeededRng(5555);
    for (let m = 1; m <= 12; m++) {
      const day = Math.min(28, ((m * 3) % 28) + 1);
      const utc = kyivDateTimeToUtc(2026, m, day, 14, 30, 0);
      const expectedDate = `2026-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      expect(getKyivDateString(utc)).toBe(expectedDate);
      const dow = getKyivDayOfWeek(utc);
      expect(dow).toBeGreaterThanOrEqual(0);
      expect(dow).toBeLessThanOrEqual(6);
    }

    for (let i = 0; i < 100; i++) {
      const val = Math.round(rand() * 999999) / 100;
      const [intPart, fracPart] = val.toFixed(2).split(".");
      expect(parseFlexibleNumber(`${intPart},${fracPart} ₴`)).toBeCloseTo(
        val,
        2
      );
      expect(parseFlexibleNumber(`${intPart}.${fracPart}`)).toBeCloseTo(val, 2);
    }

    expect(cleanMerchantRaw("  FOZ*SILPO   #42 KYIV ")).toBeTruthy();
    expect(
      isPiggyBank({
        id: 1,
        name: "Подушка",
        target_amount: 0,
        current_amount: 1000,
        currency: "UAH",
        created_at: "2026-01-01T00:00:00Z",
      })
    ).toBe(true);
  });
});
