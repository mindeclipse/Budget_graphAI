import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockCheckAuthSession = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
const mockIsApiKeyOrSessionAuthorized = vi.hoisted(() =>
  vi.fn<() => Promise<boolean>>()
);
const mockCreditSavingsGoal = vi.hoisted(() => vi.fn());

interface DbRecord {
  id: number;
  [key: string]: unknown;
}

const mockDbState = vi.hoisted(() => ({
  rows: [] as DbRecord[],
  singleRow: null as DbRecord | null,
  lastAction: "" as string,
  lastPayload: null as unknown,
  lastDeleteFilter: null as { col: string; val: unknown } | null,
}));

vi.mock("@/lib/api-auth", () => ({
  checkAuthSession: mockCheckAuthSession,
  isApiKeyOrSessionAuthorized: mockIsApiKeyOrSessionAuthorized,
  getSafeErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : "Unknown error",
}));

vi.mock("@/lib/currency", () => ({
  getCommercialRates: async () => ({
    USD: 44,
    EUR: 48,
    PLN: 11,
    updatedAt: 0,
    source: "fallback" as const,
  }),
}));

vi.mock("@/lib/roundup-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/roundup-utils")>();
  return {
    ...actual,
    creditSavingsGoal: mockCreditSavingsGoal,
  };
});

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => ({
      select: () => ({
        order: () => {
          const orderedResult = {
            data: mockDbState.rows,
            error: null,
          };
          return Object.assign(Promise.resolve(orderedResult), {
            limit: () => ({
              maybeSingle: async () => ({
                data: mockDbState.singleRow,
                error: null,
              }),
            }),
          });
        },
        eq: () => ({
          single: async () => ({
            data: mockDbState.singleRow,
            error: mockDbState.singleRow ? null : { message: "Not found" },
          }),
          ilike: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: async () => ({
                  data: mockDbState.singleRow,
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
      insert: (payload: unknown) => {
        mockDbState.lastAction = `${table}:insert`;
        mockDbState.lastPayload = payload;
        const created = Array.isArray(payload) ? payload[0] : payload;
        return {
          select: () => ({
            single: async () => ({
              data: { id: 501, ...(created as Record<string, unknown>) },
              error: null,
            }),
          }),
        };
      },
      upsert: (payload: unknown) => {
        mockDbState.lastAction = `${table}:upsert`;
        mockDbState.lastPayload = payload;
        return {
          select: () => ({
            single: async () => ({
              data: { id: 12, ...(payload as Record<string, unknown>) },
              error: null,
            }),
          }),
        };
      },
      update: (payload: unknown) => {
        mockDbState.lastAction = `${table}:update`;
        mockDbState.lastPayload = payload;
        return {
          eq: () => ({
            select: () => ({
              single: async () => ({
                data: { id: 1, ...(payload as Record<string, unknown>) },
                error: null,
              }),
            }),
          }),
        };
      },
      delete: () => ({
        eq: async (col: string, val: unknown) => {
          mockDbState.lastAction = `${table}:delete`;
          mockDbState.lastDeleteFilter = { col, val };
          return { error: null };
        },
      }),
    }),
  }),
}));

describe("Financial CRUD Routes (/api/investments, /api/category-budgets, /api/cost-per-use, /api/roundup/balance)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAuthSession.mockResolvedValue(true);
    mockIsApiKeyOrSessionAuthorized.mockResolvedValue(true);
    mockCreditSavingsGoal.mockResolvedValue({
      updated: true,
      newBalance: 15007.4,
    });
    mockDbState.rows = [];
    mockDbState.singleRow = null;
    mockDbState.lastAction = "";
    mockDbState.lastPayload = null;
    mockDbState.lastDeleteFilter = null;
  });

  describe("/api/investments", () => {
    it("перевіряє 401, GET список, POST валідацію/створення, PATCH та DELETE", async () => {
      const { GET, POST, PATCH, DELETE } =
        await import("@/app/api/investments/route");

      mockCheckAuthSession.mockResolvedValueOnce(false);
      expect((await GET()).status).toBe(401);

      mockDbState.rows = [
        { id: 1, asset_name: "ОВДП 2027", current_value: 50000 },
      ];
      const getRes = await GET();
      expect(getRes.status).toBe(200);
      expect((await getRes.json()).investments).toHaveLength(1);

      const badPost = await POST(
        new NextRequest("http://localhost/api/investments", {
          method: "POST",
          body: JSON.stringify({ asset_name: "", asset_type: "bonds" }),
        })
      );
      expect(badPost.status).toBe(400);

      const okPost = await POST(
        new NextRequest("http://localhost/api/investments", {
          method: "POST",
          body: JSON.stringify({
            asset_name: "Inzhur Житній",
            asset_type: "reit",
            invested_amount: 40000,
            current_value: 43200,
            currency: "UAH",
          }),
        })
      );
      expect(okPost.status).toBe(200);
      expect(mockDbState.lastAction).toBe("investments:insert");

      const okPatch = await PATCH(
        new NextRequest("http://localhost/api/investments", {
          method: "PATCH",
          body: JSON.stringify({ id: 1, current_value: 52000 }),
        })
      );
      expect(okPatch.status).toBe(200);

      const badDel = await DELETE(
        new NextRequest("http://localhost/api/investments?id=0", {
          method: "DELETE",
        })
      );
      expect(badDel.status).toBe(400);

      const okDel = await DELETE(
        new NextRequest("http://localhost/api/investments?id=1", {
          method: "DELETE",
        })
      );
      expect(okDel.status).toBe(200);
      expect(mockDbState.lastDeleteFilter).toEqual({ col: "id", val: 1 });
    });
  });

  describe("/api/category-budgets", () => {
    it("перевіряє 401, GET, upsert через POST та DELETE за id і category_name", async () => {
      const { GET, POST, DELETE } =
        await import("@/app/api/category-budgets/route");

      mockCheckAuthSession.mockResolvedValueOnce(false);
      expect((await GET()).status).toBe(401);

      mockDbState.rows = [
        { id: 1, category_name: "Улюбленці", monthly_limit: 5000 },
      ];
      expect((await GET()).status).toBe(200);

      const badPost = await POST(
        new NextRequest("http://localhost/api/category-budgets", {
          method: "POST",
          body: JSON.stringify({
            category_name: "Улюбленці",
            monthly_limit: -10,
          }),
        })
      );
      expect(badPost.status).toBe(400);

      const okPost = await POST(
        new NextRequest("http://localhost/api/category-budgets", {
          method: "POST",
          body: JSON.stringify({
            category_name: "Улюбленці",
            monthly_limit: 6000,
          }),
        })
      );
      expect(okPost.status).toBe(200);
      expect(mockDbState.lastAction).toBe("category_budgets:upsert");

      const badDel = await DELETE(
        new NextRequest("http://localhost/api/category-budgets", {
          method: "DELETE",
        })
      );
      expect(badDel.status).toBe(400);

      const delByName = await DELETE(
        new NextRequest(
          "http://localhost/api/category-budgets?category_name=Улюбленці",
          { method: "DELETE" }
        )
      );
      expect(delByName.status).toBe(200);
      expect(mockDbState.lastDeleteFilter).toEqual({
        col: "category_name",
        val: "Улюбленці",
      });
    });
  });

  describe("/api/cost-per-use", () => {
    it("рахує ROI/current_cost_per_use у GET, підтримує log_use 404/200, PATCH і DELETE", async () => {
      const { GET, POST, PATCH, DELETE } =
        await import("@/app/api/cost-per-use/route");

      mockCheckAuthSession.mockResolvedValueOnce(false);
      expect((await GET()).status).toBe(401);

      mockDbState.rows = [
        {
          id: 10,
          item_name: "Дряпка для киці",
          category_name: "Улюбленці",
          purchase_price: 2000,
          currency: "UAH",
          purchase_date: "2026-12-20",
          total_uses: 50,
          benchmark_cost_per_use: 60,
        },
        {
          id: 11,
          item_name: "Переноска",
          category_name: "Улюбленці",
          purchase_price: 1500,
          currency: "UAH",
          purchase_date: "2026-12-21",
          total_uses: 0,
          benchmark_cost_per_use: null,
        },
      ];

      const getRes = await GET();
      expect(getRes.status).toBe(200);
      const getBody = await getRes.json();
      expect(getBody.items[0].current_cost_per_use).toBe(40);
      expect(getBody.items[0].money_saved).toBe(1000);
      expect(getBody.items[0].roi_percent).toBe(150);
      expect(getBody.items[1].current_cost_per_use).toBe(1500);
      expect(getBody.metrics.total_invested).toBe(3500);

      // log_use: 404 коли запис відсутній
      mockDbState.singleRow = null;
      const notFoundUse = await POST(
        new NextRequest("http://localhost/api/cost-per-use", {
          method: "POST",
          body: JSON.stringify({ id: 999, action: "log_use", increment: 1 }),
        })
      );
      expect(notFoundUse.status).toBe(404);

      // log_use: +2 використання
      mockDbState.singleRow = { id: 10, total_uses: 50 };
      const okUse = await POST(
        new NextRequest("http://localhost/api/cost-per-use", {
          method: "POST",
          body: JSON.stringify({ id: 10, action: "log_use", increment: 2 }),
        })
      );
      expect(okUse.status).toBe(200);
      expect(mockDbState.lastPayload).toMatchObject({ total_uses: 52 });

      const okPatch = await PATCH(
        new NextRequest("http://localhost/api/cost-per-use", {
          method: "PATCH",
          body: JSON.stringify({ id: 10, notes: "Оновлено" }),
        })
      );
      expect(okPatch.status).toBe(200);

      const okDel = await DELETE(
        new NextRequest("http://localhost/api/cost-per-use?id=10", {
          method: "DELETE",
        })
      );
      expect(okDel.status).toBe(200);
    });
  });

  describe("/api/roundup/balance", () => {
    it("перевіряє 401/400, пропускає рівний баланс (sweep=0) та атомарно нараховує решту в подушку", async () => {
      const { GET, POST } = await import("@/app/api/roundup/balance/route");

      mockIsApiKeyOrSessionAuthorized.mockResolvedValueOnce(false);
      expect(
        (await GET(new NextRequest("http://localhost/api/roundup/balance")))
          .status
      ).toBe(401);

      mockDbState.singleRow = {
        id: 3,
        name: "Фінансова подушка",
        current_amount: 15000,
      };
      const getRes = await GET(
        new NextRequest("http://localhost/api/roundup/balance")
      );
      expect(getRes.status).toBe(200);
      expect((await getRes.json()).goal.id).toBe(3);

      const badPost = await POST(
        new NextRequest("http://localhost/api/roundup/balance", {
          method: "POST",
          body: JSON.stringify({ cardBalance: -100 }),
        })
      );
      expect(badPost.status).toBe(400);

      const evenPost = await POST(
        new NextRequest("http://localhost/api/roundup/balance", {
          method: "POST",
          body: JSON.stringify({ cardBalance: 1250, step: 10 }),
        })
      );
      expect(evenPost.status).toBe(200);
      expect((await evenPost.json()).sweepAmount).toBe(0);
      expect(mockCreditSavingsGoal).not.toHaveBeenCalled();

      const sweepPost = await POST(
        new NextRequest("http://localhost/api/roundup/balance", {
          method: "POST",
          body: JSON.stringify({ cardBalance: 1257.4, step: 10 }),
        })
      );
      expect(sweepPost.status).toBe(200);
      const body = await sweepPost.json();
      expect(body.sweepAmount).toBe(7.4);
      expect(body.newCardBalance).toBe(1250);
      expect(body.newGoalBalance).toBe(15007.4);
      expect(mockCreditSavingsGoal).toHaveBeenCalledWith(
        expect.anything(),
        "Фінансова подушка",
        7.4
      );
    });
  });
});
