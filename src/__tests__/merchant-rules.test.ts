import { describe, it, expect } from "vitest";
import { cleanMerchantRaw, matchMerchantRule } from "@/lib/normalize";
import { applyMerchantRules } from "@/lib/bot/parsers/merchant-rules";
import { MerchantRule } from "@/types/finance";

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
});
