import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// Mock cookies
const mockCookieGet = vi.fn();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: mockCookieGet,
  }),
}));

// Mock verifySessionToken
const mockVerifySessionToken = vi.fn();
vi.mock("@/lib/session", () => ({
  verifySessionToken: (token?: string) => mockVerifySessionToken(token),
}));

const mockGetCommercialRates = vi.fn().mockResolvedValue({
  USD: 44.0,
  EUR: 48.0,
  PLN: 11.0,
  updatedAt: Date.now(),
  source: "monobank",
});

vi.mock("@/lib/currency", () => ({
  getCommercialRates: () => mockGetCommercialRates(),
}));

// Mock Supabase
const mockSelect = vi.fn();
const mockOrder = vi.fn();
const mockInsert = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
const mockEq = vi.fn();
const mockSingle = vi.fn();
const mockFrom = vi.fn();

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: mockFrom,
  }),
}));

import { GET, POST, PATCH, DELETE } from "@/app/api/recurring/route";

describe("/api/recurring API Handlers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe("GET /api/recurring", () => {
    it("відхиляє запит зі статусом 401, якщо сесія невалідна", async () => {
      mockCookieGet.mockReturnValue(undefined);
      mockVerifySessionToken.mockResolvedValue({ valid: false });

      const res = await GET(new Request("http://localhost/api/recurring"));
      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error).toBe("Unauthorized");
    });

    it("успішно повертає список постійних витрат із точною проєкцією колонок та Cache-Control", async () => {
      mockCookieGet.mockReturnValue({ value: "session_token" });
      mockVerifySessionToken.mockResolvedValue({ valid: true });

      const mockData = [
        {
          id: 1,
          title: "Netflix",
          amount: 400,
          currency: "UAH",
          category_name: "Підписки та сервіси",
          day_of_month: 5,
          is_active: true,
          created_at: "2026-09-01T00:00:00.000Z",
        },
      ];

      mockOrder.mockResolvedValue({ data: mockData, error: null });
      mockSelect.mockReturnValue({ order: mockOrder });
      mockFrom.mockReturnValue({ select: mockSelect });

      const res = await GET(new Request("http://localhost/api/recurring"));
      expect(res.status).toBe(200);

      expect(mockFrom).toHaveBeenCalledWith("recurring_templates");
      // Перевіряємо, що у select запитуються саме реальні колонки таблиці (title, currency, category_name)
      expect(mockSelect).toHaveBeenCalledWith(
        "id, title, amount, currency, category_name, day_of_month, is_active, created_at"
      );
      expect(mockOrder).toHaveBeenCalledWith("day_of_month", {
        ascending: true,
      });

      // Перевіряємо Cache-Control заголовок
      expect(res.headers.get("Cache-Control")).toBe(
        "private, max-age=60, stale-while-revalidate=300"
      );

      const json = await res.json();
      expect(json.items).toEqual(mockData);
    });

    it("повертає 500, якщо база даних викинула помилку", async () => {
      mockCookieGet.mockReturnValue({ value: "session_token" });
      mockVerifySessionToken.mockResolvedValue({ valid: true });

      mockOrder.mockResolvedValue({
        data: null,
        error: new Error("DB Query Error"),
      });
      mockSelect.mockReturnValue({ order: mockOrder });
      mockFrom.mockReturnValue({ select: mockSelect });

      const res = await GET(new Request("http://localhost/api/recurring"));
      expect(res.status).toBe(500);
      const json = await res.json();
      expect(json.error).toBeDefined();
    });
  });

  describe("POST /api/recurring", () => {
    it("відхиляє 401 для неавторизованого запиту", async () => {
      mockCookieGet.mockReturnValue(undefined);
      mockVerifySessionToken.mockResolvedValue({ valid: false });

      const req = new Request("http://localhost/api/recurring", {
        method: "POST",
        body: JSON.stringify({}),
      });

      const res = await POST(req);
      expect(res.status).toBe(401);
    });

    it("відхиляє 400, якщо валідація Zod не пройшла", async () => {
      mockCookieGet.mockReturnValue({ value: "valid" });
      mockVerifySessionToken.mockResolvedValue({ valid: true });

      const req = new Request("http://localhost/api/recurring", {
        method: "POST",
        body: JSON.stringify({
          title: "", // порожня назва
          amount: -50, // від'ємна сума
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBe("Validation failed");
    });

    it("успішно створює новий шаблон витрати", async () => {
      mockCookieGet.mockReturnValue({ value: "valid" });
      mockVerifySessionToken.mockResolvedValue({ valid: true });

      const validPayload = {
        title: "Spotify",
        amount: 150,
        currency: "UAH",
        category_name: "Підписки та сервіси",
        day_of_month: 10,
        is_active: true,
      };

      const createdItem = { id: 2, ...validPayload };
      mockSingle.mockResolvedValue({ data: createdItem, error: null });
      mockSelect.mockReturnValue({ single: mockSingle });
      mockInsert.mockReturnValue({ select: mockSelect });
      mockFrom.mockReturnValue({ insert: mockInsert });

      const req = new Request("http://localhost/api/recurring", {
        method: "POST",
        body: JSON.stringify(validPayload),
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.item).toEqual(createdItem);
    });
  });

  describe("PATCH /api/recurring", () => {
    it("відхиляє 400 при відсутності ID для оновлення", async () => {
      mockCookieGet.mockReturnValue({ value: "valid" });
      mockVerifySessionToken.mockResolvedValue({ valid: true });

      const req = new Request("http://localhost/api/recurring", {
        method: "PATCH",
        body: JSON.stringify({
          amount: 500,
        }),
      });

      const res = await PATCH(req);
      expect(res.status).toBe(400);
    });

    it("успішно оновлює існуючий шаблон", async () => {
      mockCookieGet.mockReturnValue({ value: "valid" });
      mockVerifySessionToken.mockResolvedValue({ valid: true });

      mockEq.mockResolvedValue({ error: null });
      mockUpdate.mockReturnValue({ eq: mockEq });
      mockFrom.mockReturnValue({ update: mockUpdate });

      const req = new Request("http://localhost/api/recurring", {
        method: "PATCH",
        body: JSON.stringify({
          id: 5,
          amount: 600,
        }),
      });

      const res = await PATCH(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(mockEq).toHaveBeenCalledWith("id", 5);
    });
  });

  describe("DELETE /api/recurring", () => {
    it("відхиляє 400, якщо не передано валідний числовий ID", async () => {
      mockCookieGet.mockReturnValue({ value: "valid" });
      mockVerifySessionToken.mockResolvedValue({ valid: true });

      const req = new Request("http://localhost/api/recurring?id=abc", {
        method: "DELETE",
      });

      const res = await DELETE(req);
      expect(res.status).toBe(400);
    });

    it("успішно видаляє шаблон за id", async () => {
      mockCookieGet.mockReturnValue({ value: "valid" });
      mockVerifySessionToken.mockResolvedValue({ valid: true });

      mockEq.mockResolvedValue({ error: null });
      mockDelete.mockReturnValue({ eq: mockEq });
      mockFrom.mockReturnValue({ delete: mockDelete });

      const req = new Request("http://localhost/api/recurring?id=7", {
        method: "DELETE",
      });

      const res = await DELETE(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(mockEq).toHaveBeenCalledWith("id", 7);
    });
  });

  describe("GET /api/cron/recurring", () => {
    it("працює за часом Europe/Kyiv, клемпить 29/30/31 числа в лютому, конвертує USD/EUR/PLN і НЕ дублює USD-підписку при retry", async () => {
      vi.stubEnv("CRON_SECRET", "cron-secret-123");
      vi.useFakeTimers();
      // 28 лютого 2026 о 21:30 UTC = 23:30 Europe/Kyiv (28 лютого — останній день місяця!)
      vi.setSystemTime(new Date("2026-02-28T21:30:00.000Z"));

      const insertedRecords: Record<string, unknown>[] = [];
      let gteDayFilterCalled: number | null = null;

      mockFrom.mockImplementation((table: string) => {
        if (table === "recurring_templates") {
          return {
            select: () => ({
              eq: () => ({
                gte: (_col: string, val: number) => {
                  gteDayFilterCalled = val;
                  return Promise.resolve({
                    data: [
                      {
                        id: 10,
                        title: "Netflix",
                        amount: 10,
                        currency: "USD",
                        category_name: "Підписки та сервіси",
                        day_of_month: 31,
                        is_active: true,
                      },
                      {
                        id: 11,
                        title: "iCloud+",
                        amount: 3,
                        currency: "EUR",
                        category_name: "Підписки та сервіси",
                        day_of_month: 30,
                        is_active: true,
                      },
                      {
                        id: 12,
                        title: "Allegro Smart",
                        amount: 15,
                        currency: "PLN",
                        category_name: "Підписки та сервіси",
                        day_of_month: 29,
                        is_active: true,
                      },
                    ],
                    error: null,
                  });
                },
              }),
            }),
          };
        }
        if (table === "budget_cycles") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: null, error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "transactions") {
          return {
            delete: () => ({
              not: () => ({
                lt: () => ({
                  select: async () => ({ data: [], error: null }),
                }),
              }),
            }),
            select: (cols: string) => {
              if (cols === "external_id") {
                return {
                  in: async () => ({
                    data: [],
                    error: null,
                  }),
                };
              }
              return {
                eq: () => ({
                  is: () => ({
                    gte: () => ({
                      // Симулюємо повторний запуск: Netflix ($10) вже є з metadata.recurring_id = 10!
                      lte: async () => ({
                        data: [
                          {
                            merchant_raw: "Netflix ($10)",
                            external_id: null,
                            metadata: { recurring_id: 10 },
                            created_at: "2026-02-28T10:00:00.000Z",
                          },
                        ],
                        error: null,
                      }),
                    }),
                  }),
                }),
              };
            },
            insert: (rows: Record<string, unknown>[]) => {
              insertedRecords.push(...rows);
              return {
                select: async () => ({ data: rows, error: null }),
              };
            },
          };
        }
        return {};
      });

      const { GET: cronGet } = await import("@/app/api/cron/recurring/route");
      const res = await cronGet(
        new NextRequest("http://localhost/api/cron/recurring", {
          headers: { Authorization: "Bearer cron-secret-123" },
        })
      );

      expect(res.status).toBe(200);
      const body = await res.json();

      // Останній день лютого (28) має підтягувати .gte("day_of_month", 28)
      expect(gteDayFilterCalled).toBe(28);
      // Netflix (id 10) НЕ дублюється, вставлено лише EUR (id 11) та PLN (id 12)
      expect(body.processed).toBe(2);
      expect(insertedRecords).toHaveLength(2);
      expect(insertedRecords[0]).toMatchObject({
        amount: 144, // 3 EUR * 48
        currency: "UAH",
        original_amount: 3,
        original_currency: "EUR",
        external_id: "recurring_11_2026-02",
        metadata: { recurring_id: 11 },
      });
      expect(insertedRecords[1]).toMatchObject({
        amount: 165, // 15 PLN * 11
        currency: "UAH",
        original_amount: 15,
        original_currency: "PLN",
        external_id: "recurring_12_2026-02",
        metadata: { recurring_id: 12 },
      });
    });
  });
});
