import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { cleanMerchantRaw, matchMerchantRule } from "@/lib/normalize";
import { applyMerchantRules } from "@/lib/bot/parsers/merchant-rules";
import { MerchantRule } from "@/types/finance";

const mockCheckAuthSession = vi.fn<() => Promise<boolean>>();
const mockState = {
  existingRule: null as { id: number } | null,
  rulesList: [] as Array<{
    id: number;
    pattern: string;
    clean_merchant: string | null;
    category_name: string;
    created_at: string;
  }>,
  insertedPayload: null as Record<string, unknown> | null,
  updatedPayload: null as Record<string, unknown> | null,
  deletedPattern: null as string | null,
};

vi.mock("@/lib/api-auth", () => ({
  checkAuthSession: () => mockCheckAuthSession(),
  getSafeErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : "Unknown error",
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        order: async () => ({
          data: mockState.rulesList,
          error: null,
        }),
        eq: () => ({
          maybeSingle: async () => ({
            data: mockState.existingRule,
            error: null,
          }),
        }),
      }),
      insert: (payload: Record<string, unknown>) => {
        mockState.insertedPayload = payload;
        return {
          select: () => ({
            single: async () => ({
              data: { id: 99, ...payload },
              error: null,
            }),
          }),
        };
      },
      update: (payload: Record<string, unknown>) => {
        mockState.updatedPayload = payload;
        return {
          eq: () => ({
            select: () => ({
              single: async () => ({
                data: { id: mockState.existingRule?.id || 1, ...payload },
                error: null,
              }),
            }),
          }),
        };
      },
      delete: () => ({
        eq: async (_col: string, val: string) => {
          mockState.deletedPattern = val;
          return { error: null };
        },
      }),
    }),
  }),
}));

describe("Merchant Rules Auto-Categorization Engine (Production Implementation)", () => {
  const mockRules: MerchantRule[] = [
    {
      pattern: "СІЛЬПО",
      normalized_name: "Сільпо",
      category_name: "Продукти",
    },
    {
      pattern: "SILPO",
      normalized_name: "Сільпо",
      category_name: "Продукти",
    },
    {
      pattern: "UBER",
      normalized_name: "Uber",
      category_name: "Транспорт",
    },
    {
      pattern: "NOVA POSHTA",
      normalized_name: "Нова Пошта",
      category_name: "Доставка",
    },
    {
      pattern: "APTEKA",
      normalized_name: "Аптека",
      category_name: "Здоров'я та догляд",
    },
  ];

  it("знаходить точний або частковий збіг за патерном мерчанта через matchMerchantRule", () => {
    const rawSilpo = "ТОВ СІЛЬПО ФУД КИЇВ";
    const resultSilpo = matchMerchantRule(
      mockRules,
      rawSilpo,
      cleanMerchantRaw(rawSilpo)
    );
    expect(resultSilpo).toBeDefined();
    expect(resultSilpo?.normalized_name).toBe("Сільпо");
    expect(resultSilpo?.category_name).toBe("Продукти");

    const rawUber = "UBER *TRIP HELP.UBER.COM";
    const resultUber = matchMerchantRule(
      mockRules,
      rawUber,
      cleanMerchantRaw(rawUber)
    );
    expect(resultUber).toBeDefined();
    expect(resultUber?.normalized_name).toBe("Uber");
    expect(resultUber?.category_name).toBe("Транспорт");
  });

  it("ігнорує регістр символів, зайві пробіли та порожні патерни", () => {
    const rulesWithPadding: MerchantRule[] = [
      { pattern: "   ", clean_merchant: "Пусте", category_name: "Інше" },
      {
        pattern: "   doner   ",
        clean_merchant: "Короткий Doner",
        category_name: "Кафе та ресторани",
      },
      {
        pattern: "doner king",
        clean_merchant: "Doner King",
        category_name: "Кафе та ресторани",
      },
    ];

    // trimmed-довжина "doner king" (10) більша за "doner" (5), незважаючи на пробіли
    const resKing = matchMerchantRule(rulesWithPadding, "Döner  King #4");
    expect(resKing?.clean_merchant).toBe("Doner King");

    const resLower = matchMerchantRule(mockRules, "silpo supermarket");
    expect(resLower?.category_name).toBe("Продукти");

    expect(
      matchMerchantRule(mockRules, "SOME UNKNOWN STORE 123")
    ).toBeUndefined();
  });

  it("очищує pattern за допомогою cleanMerchantRaw", () => {
    const dirtyPattern = "  ТОВ  Сільпо-Фуд  KYIV #12  ";
    expect(cleanMerchantRaw(dirtyPattern)).toBe("Сільпо-Фуд");
  });

  it("applyMerchantRules застосовує cleanMerchantRaw для збігу крізь міські/термінальні мітки", async () => {
    const fakeSupabase = {
      from: () => ({
        select: async () => ({
          data: [
            {
              pattern: "doner kebab",
              clean_merchant: "Doner Kebab",
              category_name: "Кафе та ресторани",
            },
            {
              pattern: "dk shevchenka",
              clean_merchant: "Doner Kebab на Шевченка",
              category_name: "Кафе та ресторани",
            },
          ],
        }),
      }),
    };

    // "LVIV" і "#12" знаходяться всередині рядка — після cleanMerchantRaw залишається "Döner Kebab"
    const resMidNoise = await applyMerchantRules(
      "Döner #12 LVIV Kebab",
      fakeSupabase
    );
    expect(resMidNoise).toEqual({
      merchant: "Doner Kebab",
      category: "Кафе та ресторани",
      ruleMatched: true,
    });

    const resShev = await applyMerchantRules(
      "Dk Shevchenka 8, Львів",
      fakeSupabase
    );
    expect(resShev.merchant).toBe("Doner Kebab на Шевченка");
    expect(resShev.ruleMatched).toBe(true);
  });

  it("надає вищий пріоритет довшим патернам і детерміновано розв'язує однакову довжину", () => {
    const rules: MerchantRule[] = [
      {
        pattern: "blyzenko",
        clean_merchant: "Близенько",
        category_name: "Продукти",
      },
      {
        pattern: "blyzenko ekspres",
        clean_merchant: "Близенько Експрес",
        category_name: "Продукти",
      },
    ];

    const raw = "Blyzenko LVIV Ekspres #12";
    const matched = matchMerchantRule(rules, raw, cleanMerchantRaw(raw));
    expect(matched?.clean_merchant).toBe("Близенько Експрес");
  });

  describe("/api/merchant-rules Route Handlers", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockCheckAuthSession.mockResolvedValue(true);
      mockState.existingRule = null;
      mockState.insertedPayload = null;
      mockState.updatedPayload = null;
      mockState.deletedPattern = null;
      mockState.rulesList = [
        {
          id: 1,
          pattern: "silpo",
          clean_merchant: "Сільпо",
          category_name: "Продукти",
          created_at: "2026-12-01T00:00:00Z",
        },
      ];
    });

    it("GET повертає 401 без сесії та нормалізує clean_merchant/normalized_name із БД", async () => {
      const { GET } = await import("@/app/api/merchant-rules/route");

      mockCheckAuthSession.mockResolvedValueOnce(false);
      const unauth = await GET();
      expect(unauth.status).toBe(401);

      const res = await GET();
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.rules).toEqual([
        expect.objectContaining({
          pattern: "silpo",
          clean_merchant: "Сільпо",
          normalized_name: "Сільпо",
        }),
      ]);
    });

    it("POST валідує payload (400), створює нове правило та оновлює існуюче за normalized pattern", async () => {
      const { POST } = await import("@/app/api/merchant-rules/route");

      const badRes = await POST(
        new NextRequest("http://localhost/api/merchant-rules", {
          method: "POST",
          body: JSON.stringify({ pattern: "", category_name: "Продукти" }),
        })
      );
      expect(badRes.status).toBe(400);

      const insertRes = await POST(
        new NextRequest("http://localhost/api/merchant-rules", {
          method: "POST",
          body: JSON.stringify({
            pattern: "  ZooShop  ",
            normalized_name: "ЗооМаркет",
            category_name: "Улюбленці",
          }),
        })
      );
      expect(insertRes.status).toBe(200);
      expect(mockState.insertedPayload).toEqual({
        pattern: "zooshop",
        clean_merchant: "ЗооМаркет",
        category_name: "Улюбленці",
      });

      mockState.existingRule = { id: 1 };
      const updateRes = await POST(
        new NextRequest("http://localhost/api/merchant-rules", {
          method: "POST",
          body: JSON.stringify({
            pattern: "SILPO",
            clean_merchant: "Сільпо Супермаркет",
            category_name: "Продукти",
          }),
        })
      );
      expect(updateRes.status).toBe(200);
      expect(mockState.updatedPayload).toEqual({
        pattern: "silpo",
        clean_merchant: "Сільпо Супермаркет",
        category_name: "Продукти",
      });
    });

    it("DELETE повертає 400 без pattern та видаляє правило в нижньому регістрі", async () => {
      const { DELETE } = await import("@/app/api/merchant-rules/route");

      const badRes = await DELETE(
        new NextRequest("http://localhost/api/merchant-rules", {
          method: "DELETE",
        })
      );
      expect(badRes.status).toBe(400);

      const okRes = await DELETE(
        new NextRequest(
          "http://localhost/api/merchant-rules?pattern=%20SILPO%20",
          {
            method: "DELETE",
          }
        )
      );
      expect(okRes.status).toBe(200);
      expect(mockState.deletedPattern).toBe("silpo");
    });
  });
});
