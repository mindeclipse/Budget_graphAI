import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { timingSafeEqual } from "@/lib/security";

const mockFrom = vi.fn();

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: mockFrom,
  }),
}));

vi.mock("@/lib/currency", () => ({
  getUsdRate: vi.fn().mockResolvedValue(42.0),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn().mockReturnValue(undefined),
  }),
}));

describe("iOS Scriptable Widget Summary (/api/widget/summary)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("APP_API_SECRET", "widget-test-secret-999");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe("GET /api/widget/summary — математика темпу без подвійного віднімання todaySpent", () => {
    it("НЕ віднімає todaySpent двічі на останньому дні циклу (50.1% норми -> on_track, а не exceeded)", async () => {
      // Фіксуємо час на останньому дні циклу: середа, 30 вересня 2026, 12:00 UTC (15:00 Kyiv)
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-09-30T12:00:00.000Z"));

      mockFrom.mockImplementation((table: string) => {
        if (table === "budget_cycles") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: "cycle-sep-2026",
                        name: "Вересень 2026",
                        start_date: "2026-09-01T00:00:00.000Z",
                        // 23:59:59.999 за Києвом (UTC+3 влітку = 20:59:59.999Z)
                        end_date: "2026-09-30T20:59:59.999Z",
                        budget_limit: 30000,
                        is_active: true,
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "recurring_templates") {
          return {
            select: () => ({
              eq: async () => ({ data: [], error: null }),
            }),
          };
        }
        if (table === "transactions") {
          // До сьогодні витрачено 29 000 ₴ -> на початок 30 вересня залишалось рівно 1 000 ₴ на 1 день.
          // Сьогодні витрачено 501 ₴ (50.1% від денної норми 1 000 ₴).
          const rows = [
            {
              id: 2,
              amount: 501,
              created_at: "2026-09-30T09:00:00.000Z",
              type: "expense",
              source: "monobank",
              merchant_raw: "Обід",
              category_name: "Кафе та ресторани",
              exclude_from_budget: false,
              metadata: null,
            },
            {
              id: 1,
              amount: 29000,
              created_at: "2026-09-15T10:00:00.000Z",
              type: "expense",
              source: "monobank",
              merchant_raw: "Продукти та побут",
              category_name: "Продукти",
              exclude_from_budget: false,
              metadata: null,
            },
          ];
          return {
            select: () => ({
              is: () => ({
                gte: () => ({
                  order: () => ({
                    limit: async () => ({ data: rows, error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        return { select: () => ({}) };
      });

      const { GET } = await import("@/app/api/widget/summary/route");
      const req = new NextRequest("http://localhost:3000/api/widget/summary", {
        headers: { Authorization: "Bearer widget-test-secret-999" },
      });

      const res = await GET(req);
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.success).toBe(true);
      expect(body.safeDailySpend).toBe(1000);
      expect(body.todaySpent).toBe(501);
      expect(body.todayRemaining).toBe(499);
      expect(body.remainingBudget).toBe(499);
      expect(body.spendPaceStatus).toBe("on_track");
    });

    it("повертає 401 Unauthorized при відсутньому або невірному Bearer токені", async () => {
      const { GET } = await import("@/app/api/widget/summary/route");
      const req = new NextRequest("http://localhost:3000/api/widget/summary", {
        headers: { Authorization: "Bearer wrong-token" },
      });

      const res = await GET(req);
      expect(res.status).toBe(401);
    });
  });

  describe("Безпека авторизації Bearer токена", () => {
    it("успішно підтверджує коректний Bearer токен через timingSafeEqual", () => {
      const secret = "super_secret_widget_key_999";
      const header = `Bearer ${secret}`;

      expect(timingSafeEqual(header, `Bearer ${secret}`)).toBe(true);
      expect(
        timingSafeEqual("Bearer wrong_secret_key", `Bearer ${secret}`)
      ).toBe(false);
    });
  });

  describe("Виключення регулярних підписок з щоденних витрат (todaySpent через GET)", () => {
    it("виключає транзакції з source='recurring' та зіставлені підписки з todaySpent у реальному маршруті", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-09-18T10:00:00.000Z"));

      mockFrom.mockImplementation((table: string) => {
        if (table === "budget_cycles") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: "cycle-sep-2026",
                        name: "Вересень 2026",
                        start_date: "2026-09-01T00:00:00.000Z",
                        end_date: "2026-09-30T20:59:59.999Z",
                        budget_limit: 30000,
                        is_active: true,
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "recurring_templates") {
          return {
            select: () => ({
              eq: async () => ({
                data: [
                  {
                    id: 42,
                    title: "Spotify",
                    amount: 199,
                    currency: "UAH",
                    day_of_month: 18,
                    is_active: true,
                    category_name: "Підписки та сервіси",
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === "transactions") {
          const rows = [
            {
              id: 1001,
              amount: 199,
              currency: "UAH",
              type: "expense",
              source: "recurring",
              merchant_raw: "Spotify AB",
              category_name: "Підписки та сервіси",
              exclude_from_budget: false,
              created_at: "2026-09-18T08:00:00.000Z",
            },
            {
              id: 1002,
              amount: 85,
              currency: "UAH",
              type: "expense",
              source: "monobank",
              merchant_raw: "Coffee Spot",
              category_name: "Кафе",
              exclude_from_budget: false,
              created_at: "2026-09-18T09:30:00.000Z",
            },
          ];
          return {
            select: () => ({
              is: () => ({
                gte: () => ({
                  order: () => ({
                    limit: async () => ({ data: rows, error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        return { select: () => ({}) };
      });

      const { GET } = await import("@/app/api/widget/summary/route");
      const req = new NextRequest("http://localhost:3000/api/widget/summary", {
        headers: { Authorization: "Bearer widget-test-secret-999" },
      });

      const res = await GET(req);
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.todaySpent).toBe(85);
      expect(body.todayRecurringSpent).toBe(199);
    });
  });
});
