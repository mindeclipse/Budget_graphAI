import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  calculatePersonalCpi,
  DEFAULT_STAPLE_CATEGORIES,
  CpiTransaction,
} from "@/lib/personal-cpi";

const mockFrom = vi.fn();
const mockVerifySessionToken = vi.fn().mockResolvedValue({ valid: true });

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: mockFrom,
  }),
}));

vi.mock("@/lib/session", () => ({
  verifySessionToken: () => mockVerifySessionToken(),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn().mockReturnValue({ value: "valid-session" }),
  }),
}));

describe("Personal CPI Analytics Engine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifySessionToken.mockResolvedValue({ valid: true });
  });

  describe("Staple Categories Matching", () => {
    it("правильно визначає продукти і супермаркети", () => {
      const groceries = DEFAULT_STAPLE_CATEGORIES.find(
        (c) => c.key === "groceries"
      );
      expect(groceries?.matches("Продукти")).toBe(true);
      expect(groceries?.matches("продукти")).toBe(true);
      expect(groceries?.matches("Супермаркети")).toBe(true);
      expect(groceries?.matches("Продукти харчування")).toBe(true);
      expect(groceries?.matches("Кафе")).toBe(false);
    });

    it("правильно визначає категорію Куріння", () => {
      const smoking = DEFAULT_STAPLE_CATEGORIES.find(
        (c) => c.key === "smoking"
      );
      expect(smoking?.matches("Куріння")).toBe(true);
      expect(smoking?.matches("куріння")).toBe(true);
      expect(smoking?.matches("Тютюн")).toBe(true);
      expect(smoking?.matches("Сигарети")).toBe(true);
      expect(smoking?.matches("Одяг")).toBe(false);
    });

    it("правильно визначає кафе та ресторани", () => {
      const dining = DEFAULT_STAPLE_CATEGORIES.find((c) => c.key === "dining");
      expect(dining?.matches("Кафе та ресторани")).toBe(true);
      expect(dining?.matches("кафе")).toBe(true);
      expect(dining?.matches("Ресторан")).toBe(true);
      expect(dining?.matches("Фастфуд")).toBe(true);
      expect(dining?.matches("Шопінг")).toBe(false);
    });
  });

  describe("Розрахунок середнього чека, індексу Ласпейреса та фільтрація сплітів", () => {
    it("коректно розраховує зростання середнього чека між періодами", () => {
      const prevTransactions: CpiTransaction[] = [
        {
          amount: 400,
          category_name: "Продукти",
          created_at: "2026-01-10",
          type: "expense",
        },
        {
          amount: 600,
          category_name: "Продукти",
          created_at: "2026-01-15",
          type: "expense",
        },
      ];

      const currentTransactions: CpiTransaction[] = [
        {
          amount: 550,
          category_name: "Продукти",
          created_at: "2026-08-10",
          type: "expense",
        },
        {
          amount: 650,
          category_name: "Продукти",
          created_at: "2026-08-15",
          type: "expense",
        },
      ];

      const report = calculatePersonalCpi(
        currentTransactions,
        prevTransactions
      );
      const groceryStat = report.basketStats.find(
        (s) => s.categoryKey === "groceries"
      );

      expect(groceryStat?.previousAvgCheck).toBe(500);
      expect(groceryStat?.currentAvgCheck).toBe(600);
      expect(groceryStat?.inflationRate).toBe(20.0);
      expect(report.overallInflationRate).toBe(20.0);
    });

    it("виключає батьківські спліт-транзакції (exclude_from_budget: true) та видалені (deleted_at)", () => {
      const prevTransactions: CpiTransaction[] = [
        {
          amount: 1000,
          category_name: "Продукти",
          created_at: "2026-01-10",
          type: "expense",
          exclude_from_budget: true,
        },
        {
          amount: 500,
          category_name: "Продукти",
          created_at: "2026-01-10",
          type: "expense",
          exclude_from_budget: false,
        },
      ];

      const currentTransactions: CpiTransaction[] = [
        {
          amount: 2000,
          category_name: "Продукти",
          created_at: "2026-08-10",
          type: "expense",
          deleted_at: "2026-08-11T00:00:00Z",
        },
        {
          amount: 600,
          category_name: "Продукти",
          created_at: "2026-08-10",
          type: "expense",
          exclude_from_budget: false,
        },
      ];

      const report = calculatePersonalCpi(
        currentTransactions,
        prevTransactions
      );
      const groceryStat = report.basketStats.find(
        (s) => s.categoryKey === "groceries"
      );

      expect(groceryStat?.previousTxCount).toBe(1);
      expect(groceryStat?.currentTxCount).toBe(1);
      expect(groceryStat?.previousAvgCheck).toBe(500);
      expect(groceryStat?.currentAvgCheck).toBe(600);
      expect(groceryStat?.inflationRate).toBe(20.0);
    });

    it("стійкий до парадоксу Сімпсона: при 0% інфляції в кожній категорії індекс Ласпейреса = 0.0% навіть при різкій зміні частоти покупок", () => {
      // Базовий період: багато дрібних походів у кафе (10x 100 грн) та 1 закуп у супермаркеті (1x 1000 грн)
      const prevTransactions: CpiTransaction[] = [
        ...Array.from({ length: 10 }, () => ({
          amount: 100,
          category_name: "Кафе та ресторани",
          created_at: "2026-01-05",
          type: "expense",
        })),
        {
          amount: 1000,
          category_name: "Продукти",
          created_at: "2026-01-10",
          type: "expense",
        },
      ];

      // Поточний період: 1 кава (100 грн, 0% інфляції) та 10 закупів у супермаркеті (по 1000 грн, 0% інфляції)
      const currentTransactions: CpiTransaction[] = [
        {
          amount: 100,
          category_name: "Кафе та ресторани",
          created_at: "2026-08-05",
          type: "expense",
        },
        ...Array.from({ length: 10 }, () => ({
          amount: 1000,
          category_name: "Продукти",
          created_at: "2026-08-10",
          type: "expense",
        })),
      ];

      const report = calculatePersonalCpi(
        currentTransactions,
        prevTransactions
      );
      expect(
        report.basketStats.find((s) => s.categoryKey === "groceries")
          ?.inflationRate
      ).toBe(0.0);
      expect(
        report.basketStats.find((s) => s.categoryKey === "dining")
          ?.inflationRate
      ).toBe(0.0);
      // Стара формула через зведений середній чек помилково видавала > +400%!
      expect(report.overallInflationRate).toBe(0.0);
    });

    it("відсікає мікро-транзакції, якщо явно вказано minAmount", () => {
      const prevTransactions: CpiTransaction[] = [
        {
          amount: 10,
          category_name: "Продукти",
          created_at: "2026-01-05",
          type: "expense",
        },
        {
          amount: 500,
          category_name: "Продукти",
          created_at: "2026-01-10",
          type: "expense",
        },
      ];

      const currentTransactions: CpiTransaction[] = [
        {
          amount: 15,
          category_name: "Продукти",
          created_at: "2026-08-05",
          type: "expense",
        },
        {
          amount: 500,
          category_name: "Продукти",
          created_at: "2026-08-10",
          type: "expense",
        },
      ];

      const report = calculatePersonalCpi(
        currentTransactions,
        prevTransactions,
        { minAmount: 20 }
      );
      const groceryStat = report.basketStats.find(
        (s) => s.categoryKey === "groceries"
      );

      expect(groceryStat?.previousAvgCheck).toBe(500);
      expect(groceryStat?.currentAvgCheck).toBe(500);
      expect(groceryStat?.currentTxCount).toBe(1);
      expect(groceryStat?.previousTxCount).toBe(1);
      expect(groceryStat?.inflationRate).toBe(0.0);
    });

    it("за замовчуванням враховує всі реальні чеки (наприклад, булочка 18.28 грн)", () => {
      const prevTransactions: CpiTransaction[] = [
        {
          amount: 200,
          category_name: "Кафе та ресторани",
          created_at: "2026-08-10",
          type: "expense",
        },
      ];

      const currentTransactions: CpiTransaction[] = [
        {
          amount: 18.28,
          category_name: "Кафе та ресторани",
          created_at: "2026-09-12",
          type: "expense",
        },
        {
          amount: 180,
          category_name: "Кафе та ресторани",
          created_at: "2026-09-08",
          type: "expense",
        },
      ];

      const report = calculatePersonalCpi(
        currentTransactions,
        prevTransactions
      );
      const diningStat = report.basketStats.find(
        (s) => s.categoryKey === "dining"
      );

      expect(diningStat?.currentTxCount).toBe(2);
      expect(diningStat?.currentAvgCheck).toBe(99);
      expect(diningStat?.previousAvgCheck).toBe(200);
    });

    it("ігнорує доходи та інвестиції, враховує лише витрати (type === expense)", () => {
      const prevTransactions: CpiTransaction[] = [
        {
          amount: 5000,
          category_name: "Продукти",
          created_at: "2026-01-05",
          type: "income",
        },
        {
          amount: 200,
          category_name: "Продукти",
          created_at: "2026-01-10",
          type: "expense",
        },
      ];

      const currentTransactions: CpiTransaction[] = [
        {
          amount: 10000,
          category_name: "Продукти",
          created_at: "2026-08-05",
          type: "investment",
        },
        {
          amount: 250,
          category_name: "Продукти",
          created_at: "2026-08-10",
          type: "expense",
        },
      ];

      const report = calculatePersonalCpi(
        currentTransactions,
        prevTransactions
      );
      const groceryStat = report.basketStats.find(
        (s) => s.categoryKey === "groceries"
      );

      expect(groceryStat?.previousAvgCheck).toBe(200);
      expect(groceryStat?.currentAvgCheck).toBe(250);
      expect(groceryStat?.inflationRate).toBe(25.0);
    });

    it("коректно розраховує зважену інфляцію Ласпейреса для кількох категорій кошика", () => {
      const prevTransactions: CpiTransaction[] = [
        {
          amount: 500,
          category_name: "Продукти",
          created_at: "2026-01-10",
          type: "expense",
        },
        {
          amount: 150,
          category_name: "Куріння",
          created_at: "2026-01-12",
          type: "expense",
        },
      ];

      const currentTransactions: CpiTransaction[] = [
        {
          amount: 600,
          category_name: "Продукти",
          created_at: "2026-08-10",
          type: "expense",
        },
        {
          amount: 160,
          category_name: "Куріння",
          created_at: "2026-08-12",
          type: "expense",
        },
      ];

      const report = calculatePersonalCpi(
        currentTransactions,
        prevTransactions
      );

      expect(
        report.basketStats.find((s) => s.categoryKey === "groceries")
          ?.inflationRate
      ).toBe(20.0);
      expect(
        report.basketStats.find((s) => s.categoryKey === "smoking")
          ?.inflationRate
      ).toBe(6.7);
      expect(report.overallInflationRate).toBe(16.9);
      expect(report.totalCurrentBasketSpend).toBe(760);
      expect(report.totalPreviousBasketSpend).toBe(650);
    });

    it("безпечно обробляє порожні списки транзакцій без ділення на нуль", () => {
      const report = calculatePersonalCpi([], []);
      expect(report.overallInflationRate).toBeNull();
      expect(report.basketStats.every((s) => s.inflationRate === null)).toBe(
        true
      );
      expect(report.totalCurrentBasketSpend).toBe(0);
      expect(report.totalPreviousBasketSpend).toBe(0);
    });

    it("повертає null для категорії та не перекошує індекс, якщо в одному з періодів 0 покупок", () => {
      const prevTransactions: CpiTransaction[] = [
        {
          amount: 400,
          category_name: "Продукти",
          created_at: "2026-01-10",
          type: "expense",
        },
      ];
      const currentTransactions: CpiTransaction[] = [
        {
          amount: 400,
          category_name: "Продукти",
          created_at: "2026-08-10",
          type: "expense",
        },
        {
          amount: 300,
          category_name: "Кафе та ресторани",
          created_at: "2026-08-12",
          type: "expense",
        },
      ];

      const report = calculatePersonalCpi(
        currentTransactions,
        prevTransactions
      );
      const diningStat = report.basketStats.find(
        (s) => s.categoryKey === "dining"
      );

      expect(diningStat?.previousTxCount).toBe(0);
      expect(diningStat?.currentTxCount).toBe(1);
      expect(diningStat?.inflationRate).toBeNull();
      // Кафе без пари виключено із загального індексу, продукти = 0.0%
      expect(report.overallInflationRate).toBe(0.0);
    });

    it("підтримує налаштування режимів періоду (yoy, baseline, mom)", () => {
      const report = calculatePersonalCpi([], [], {
        periodMode: "yoy",
        currentPeriodLabel: "Серпень 2026",
        previousPeriodLabel: "Серпень 2025",
      });

      expect(report.periodMode).toBe("yoy");
      expect(report.periodLabel).toBe("Серпень 2026");
      expect(report.previousPeriodLabel).toBe("Серпень 2025");
    });
  });

  describe("GET /api/analytics/personal-cpi route", () => {
    it("фільтрує exclude_from_budget=false та не переповнює 29 лютого при високосному YoY", async () => {
      const recordedFilters: Array<{
        eqCalls: Array<[string, unknown]>;
        gte?: string;
        lte?: string;
      }> = [];

      mockFrom.mockImplementation(() => {
        const ctx: {
          eqCalls: Array<[string, unknown]>;
          gte?: string;
          lte?: string;
        } = { eqCalls: [] };
        recordedFilters.push(ctx);
        const builder = {
          select: () => builder,
          is: () => builder,
          eq: (col: string, val: unknown) => {
            ctx.eqCalls.push([col, val]);
            return builder;
          },
          gte: (_col: string, val: string) => {
            ctx.gte = val;
            return builder;
          },
          lte: (_col: string, val: string) => {
            ctx.lte = val;
            return builder;
          },
          order: () => builder,
          limit: async () => ({
            data: [
              {
                id: 1,
                amount: 500,
                category_name: "Продукти",
                created_at: "2028-02-15T12:00:00.000Z",
                type: "expense",
                exclude_from_budget: false,
              },
            ],
            error: null,
          }),
        };
        return builder;
      });

      const { GET } = await import("@/app/api/analytics/personal-cpi/route");
      // Лютий 2028 (високосний рік: 29 днів) -> YoY має бути лютий 2027 (1..28 лютого за Києвом, без 1 березня!)
      const req = new NextRequest(
        "http://localhost:3000/api/analytics/personal-cpi?year=2028&month=2"
      );

      const res = await GET(req);
      expect(res.status).toBe(200);

      // Обидва запити (поточний та YoY) мають передавати .eq("exclude_from_budget", false)
      expect(recordedFilters.length).toBeGreaterThanOrEqual(2);
      for (const f of recordedFilters) {
        expect(f.eqCalls).toContainEqual(["exclude_from_budget", false]);
      }

      const yoyFilter = recordedFilters[1];
      // Лютий 2027 закінчується 2027-02-28 23:59:59 Kyiv (UTC+2 = 2027-02-28T21:59:59.999Z)
      expect(yoyFilter.gte).toBe("2027-01-31T22:00:00.000Z");
      expect(yoyFilter.lte).toBe("2027-02-28T21:59:59.999Z");
    });

    it("повертає 400 при некоректному month параметрі", async () => {
      const { GET } = await import("@/app/api/analytics/personal-cpi/route");
      const req = new NextRequest(
        "http://localhost:3000/api/analytics/personal-cpi?year=2026&month=13"
      );
      const res = await GET(req);
      expect(res.status).toBe(400);
    });
  });
});
