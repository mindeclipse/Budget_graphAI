import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatQuickSummary,
  getKyivDateString,
  DailyBudgetInfo,
} from "@/lib/classify-formatter";
import { getFastMerchantMatch } from "@/app/api/classify/heuristics";

describe("Classify API & QuickSummary Formatting", () => {
  it("формує коректний quickSummary з позитивним залишком на день", () => {
    const summary = formatQuickSummary("Сільпо", 450, "Продукти", 820);
    expect(summary).toBe("Сільпо: 450 ₴ (Продукти) • На день: 820 ₴");
  });

  it("формує коректний quickSummary, якщо денний ліміт вичерпано (0 грн)", () => {
    const summary = formatQuickSummary("OKKO АЗС", 2500, "Авто", 0);
    expect(summary).toBe("OKKO АЗС: 2 500 ₴ (Авто) • Денний бюджет вичерпано");
  });

  it("формує коректний quickSummary, якщо денний бюджет перевищено (від'ємний залишок)", () => {
    const summary = formatQuickSummary("АТБ", 304.27, "Продукти", -405);
    expect(summary).toBe(
      "АТБ: 304,27 ₴ (Продукти) • На день: -405 ₴ (переліміт)"
    );
  });

  it("підтримує об'єкт DailyBudgetInfo", () => {
    const info: DailyBudgetInfo = {
      todayRemaining: 122,
      todayTarget: 495,
      todaySpent: 373,
      cycleRemaining: 13485,
      daysRemaining: 28,
    };
    const summary = formatQuickSummary("Овація", 318.8, "Куріння", info, 1.2);
    expect(summary).toBe(
      "Овація: 318,8 ₴ (Куріння) • Подушка: +1,2 ₴ • На день: 122 ₴"
    );
  });

  it("підтримує об'єкт DailyBudgetInfo при переліміті", () => {
    const info: DailyBudgetInfo = {
      todayRemaining: -101,
      todayTarget: 495,
      todaySpent: 596,
      cycleRemaining: 13262,
      daysRemaining: 28,
    };
    const summary = formatQuickSummary("АЗС", 223.02, "Авто", info, 6.98);
    expect(summary).toBe(
      "АЗС: 223,02 ₴ (Авто) • Подушка: +6,98 ₴ • На день: -101 ₴ (переліміт)"
    );
  });

  it("формує базовий quickSummary, якщо розрахунок залишку недоступний (null)", () => {
    const summary = formatQuickSummary(
      "Netflix",
      390,
      "Підписки та сервіси",
      null
    );
    expect(summary).toBe("Netflix: 390 ₴ (Підписки та сервіси)");
  });

  it("коректно форматує дробові суми копійок", () => {
    const summary = formatQuickSummary(
      "Аптека АНЦ",
      185.5,
      "Здоров'я та догляд",
      540
    );
    expect(summary).toContain("Аптека АНЦ");
    expect(summary).toContain("Здоров'я та догляд");
    expect(summary).toContain("На день: 540 ₴");
  });

  describe("getKyivDateString", () => {
    it("повертає коректну дату в поясі Києва (YYYY-MM-DD)", () => {
      // 21:30 UTC on 2026-09-09 is 00:30 on 2026-09-10 in Kyiv (UTC+3)
      const dateUtc = new Date("2026-09-09T21:30:00Z");
      expect(getKyivDateString(dateUtc)).toBe("2026-09-10");

      // 20:30 UTC on 2026-09-09 is 23:30 on 2026-09-09 in Kyiv
      const datePrev = new Date("2026-09-09T20:30:00Z");
      expect(getKyivDateString(datePrev)).toBe("2026-09-09");
    });
  });

  describe("computeSafeDailyBudget (Математична узгодженість & Запобігання подвійному списанню)", () => {
    it("не списує повторно вже оплачені підписки та адаптує денний ліміт під день тижня", async () => {
      const { computeSafeDailyBudget } =
        await import("@/lib/classify-formatter");

      const fakeSupabase = {
        from: (table: string) => {
          if (table === "budget_cycles") {
            return {
              select: () => ({
                eq: () => ({
                  order: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({
                        data: {
                          budget_limit: 35000,
                          is_active: true,
                          start_date: "2026-09-08T00:00:00.000Z",
                          end_date: "2026-10-08T00:00:00.000Z",
                        },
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
                      id: 1,
                      title: "Оренда",
                      amount: 20000,
                      currency: "UAH",
                      day_of_month: 25,
                      is_active: true,
                      category_name: "Житло",
                    },
                    {
                      id: 2,
                      title: "Київстар",
                      amount: 250,
                      currency: "UAH",
                      day_of_month: 10,
                      is_active: true,
                      category_name: "Зв'язок",
                    },
                    {
                      id: 3,
                      title: "iCloud",
                      amount: 275,
                      currency: "UAH",
                      day_of_month: 20,
                      is_active: true,
                      category_name: "Підписки",
                    },
                  ],
                }),
              }),
            };
          }
          if (table === "transactions") {
            return {
              select: () => ({
                gte: () => ({
                  is: () => ({
                    order: async () => ({
                      data: [
                        // Оплачений Київстар у цьому циклі (10 вересня)
                        {
                          id: 101,
                          amount: 250,
                          currency: "UAH",
                          type: "expense",
                          merchant_raw: "Київстар",
                          category_name: "Зв'язок",
                          exclude_from_budget: false,
                          created_at: "2026-09-10T10:00:00.000Z",
                        },
                        // Інші витрати до сьогодні (17 вересня)
                        {
                          id: 102,
                          amount: 5017.09,
                          currency: "UAH",
                          type: "expense",
                          merchant_raw: "Супермаркет",
                          category_name: "Продукти",
                          exclude_from_budget: false,
                          created_at: "2026-09-12T14:00:00.000Z",
                        },
                      ],
                    }),
                  }),
                }),
              }),
            };
          }
          return { select: () => ({ eq: async () => ({ data: [] }) }) };
        },
      };

      // 17 вересня 2026 року — четвер (будній день)
      const testNow = new Date("2026-09-17T12:00:00.000Z");
      const result = await computeSafeDailyBudget(
        fakeSupabase as unknown as SupabaseClient,
        testNow
      );

      expect(result).not.toBeNull();
      // Вільний залишок = 35 000 - 5 267.09 (витрачено) - 20 275 (неоплачені зобов'язання) = 9 457.91 -> 9 458 ₴
      expect(result?.cycleRemaining).toBe(9458);
      // Неоплачені зобов'язання (Оренда 20 000 + iCloud 275) = 20 275 (Київстар 250 НЕ списується двічі)
      expect(result?.recurringTotal).toBe(20275);
      expect(result?.todaySpent).toBe(0);
      expect(result?.isTodayWeekend).toBe(false);
      expect(result?.todayTarget).toBeGreaterThan(0);
      expect(result?.todayRemaining).toBe(result?.todayTarget);
    });

    it("не включає списання регулярної підписки, що відбулося сьогодні, у todaySpent", async () => {
      const { computeSafeDailyBudget } =
        await import("@/lib/classify-formatter");

      const fakeSupabase = {
        from: (table: string) => {
          if (table === "budget_cycles") {
            return {
              select: () => ({
                eq: () => ({
                  order: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({
                        data: {
                          budget_limit: 30000,
                          is_active: true,
                          start_date: "2026-09-01T00:00:00.000Z",
                          end_date: "2026-09-30T23:59:59.999Z",
                        },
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
                }),
              }),
            };
          }
          if (table === "transactions") {
            return {
              select: () => ({
                gte: () => ({
                  is: () => ({
                    order: async () => ({
                      data: [
                        // Списання за Spotify сьогодні вранці
                        {
                          id: 201,
                          amount: 199,
                          currency: "UAH",
                          type: "expense",
                          source: "recurring",
                          merchant_raw: "Spotify",
                          category_name: "Підписки та сервіси",
                          exclude_from_budget: false,
                          created_at: "2026-09-18T08:00:00.000Z",
                        },
                        // Звичайна покупка сьогодні (дискреційна)
                        {
                          id: 202,
                          amount: 85,
                          currency: "UAH",
                          type: "expense",
                          source: "monobank",
                          merchant_raw: "Coffee Spot",
                          category_name: "Кафе",
                          exclude_from_budget: false,
                          created_at: "2026-09-18T09:30:00.000Z",
                        },
                      ],
                    }),
                  }),
                }),
              }),
            };
          }
          return { select: () => ({ eq: async () => ({ data: [] }) }) };
        },
      };

      const testNow = new Date("2026-09-18T12:00:00.000Z");
      const result = await computeSafeDailyBudget(
        fakeSupabase as unknown as SupabaseClient,
        testNow
      );

      expect(result).not.toBeNull();
      // todaySpent має містити виключно дискреційну витрату 85 грн, БЕЗ підписки 199 грн!
      expect(result?.todaySpent).toBe(85);
      expect(result?.todayRemaining).toBe(result!.todayTarget - 85);
    });
  });

  describe("getFastMerchantMatch (Ешелон 0: Улюбленці та захист від колізій)", () => {
    it("розпізнає популярні зоомагазини, ветаптеки та ветклініки в категорію 'Улюбленці'", () => {
      expect(getFastMerchantMatch("PETSLIKE.UA LVIV", "PETSLIKE.UA")).toEqual({
        cleanTitle: "Petslike",
        categoryName: "Улюбленці",
      });
      expect(getFastMerchantMatch("MASTERZOO #12", "MASTERZOO")).toEqual({
        cleanTitle: "MasterZoo",
        categoryName: "Улюбленці",
      });
      expect(getFastMerchantMatch("ZOOCOMPLEX", "ZOOCOMPLEX")).toEqual({
        cleanTitle: "ZooComplex",
        categoryName: "Улюбленці",
      });
      expect(getFastMerchantMatch("E-ZOO KYIV", "E-ZOO")).toEqual({
        cleanTitle: "E-ZOO",
        categoryName: "Улюбленці",
      });
      expect(getFastMerchantMatch("PETHOUSE.UA", "PETHOUSE.UA")).toEqual({
        cleanTitle: "PetHouse",
        categoryName: "Улюбленці",
      });
      expect(getFastMerchantMatch("ZOOBONUS", "ZOOBONUS")).toEqual({
        cleanTitle: "ZooBonus",
        categoryName: "Улюбленці",
      });
      expect(getFastMerchantMatch("4 ЛАПИ", "4 ЛАПИ")).toEqual({
        cleanTitle: "4 Лапи",
        categoryName: "Улюбленці",
      });
      expect(
        getFastMerchantMatch("ВЕТАПТЕКА АЙБОЛИТЬ", "Ветаптека Айболить")
      ).toEqual({
        cleanTitle: "Ветаптека Айболить",
        categoryName: "Улюбленці",
      });
      expect(getFastMerchantMatch("ВЕТФАРМ ПЛЮС", "Ветфарм Плюс")).toEqual({
        cleanTitle: "Ветфарм Плюс",
        categoryName: "Улюбленці",
      });
      expect(
        getFastMerchantMatch("ВЕТКЛІНІКА ДОБРОДІЙ", "Ветклініка Добродій")
      ).toEqual({
        cleanTitle: "Ветклініка Добродій",
        categoryName: "Улюбленці",
      });
      expect(
        getFastMerchantMatch("ЗООМАГАЗИН ЛАПКА", "Зоомагазин Лапка")
      ).toEqual({
        cleanTitle: "Зоомагазин Лапка",
        categoryName: "Улюбленці",
      });
    });

    it("не дає хибних спрацювань на ZOOM, Veterano Pizza, Petryk та людські аптеки чи доставку", () => {
      expect(getFastMerchantMatch("ZOOM.US", "ZOOM.US")).toBeNull();
      expect(getFastMerchantMatch("SUSHI ZOOM, LVIV", "SUSHI ZOOM")).toBeNull();
      expect(
        getFastMerchantMatch("VETERANO PIZZA", "VETERANO PIZZA")
      ).toBeNull();
      expect(getFastMerchantMatch("PETRYK", "PETRYK")).toBeNull();
      expect(
        getFastMerchantMatch("Доставка з Києва", "Доставка з Києва")
      ).toBeNull();
      expect(
        getFastMerchantMatch("Від: Єва Коваль", "Від: Єва Коваль")
      ).toBeNull();
      expect(getFastMerchantMatch("Станція кави", "Станція кави")).toBeNull();
      expect(getFastMerchantMatch("Канцтовари", "Канцтовари")).toBeNull();
      expect(getFastMerchantMatch("Finance App", "Finance App")).toBeNull();

      // При цьому реальні EVA та АНЦ коректно розпізнаються
      expect(getFastMerchantMatch("Eva1542", "Eva1542")).toEqual({
        cleanTitle: "EVA",
        categoryName: "Здоров'я та догляд",
      });
      expect(getFastMerchantMatch("АНЦ #5", "АНЦ")).toEqual({
        cleanTitle: "Аптека",
        categoryName: "Здоров'я та догляд",
      });
      expect(getFastMerchantMatch("АПТЕКА ПОДОРОЖНИК", "Подорожник")).toEqual({
        cleanTitle: "Аптека Подорожник",
        categoryName: "Здоров'я та догляд",
      });
      expect(getFastMerchantMatch("НОВА ПОШТА", "Нова Пошта")).toEqual({
        cleanTitle: "Нова Пошта",
        categoryName: "Доставка",
      });
    });

    it("коректно форматує іноземні валюти у formatQuickSummary", () => {
      expect(
        formatQuickSummary("Bolt", 10, "Транспорт", 540, null, "EUR")
      ).toBe("Bolt: 10 € (Транспорт) • На день: 540 ₴");
      expect(
        formatQuickSummary(
          "DigitalOcean",
          20,
          "Підписки та сервіси",
          null,
          null,
          "USD"
        )
      ).toBe("DigitalOcean: 20 $ (Підписки та сервіси)");
    });
  });
});
