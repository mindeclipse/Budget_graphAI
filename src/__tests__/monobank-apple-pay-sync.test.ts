import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { foldLatinDiacritics, matchMerchantRule } from "@/lib/normalize";
import {
  amountsMatchForSync,
  evaluateMerchantCompatibility,
  isNonPosMonobankTransaction,
  selectSyncCandidates,
  SyncCandidateRow,
} from "@/lib/monobank-apple-pay-sync";

// Моки для інтеграційного тесту POST /api/classify
const mockSupabaseFrom = vi.fn();
const mockProcessRoundup = vi.fn();
const mockCheckBudgetAlert = vi.fn();

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: mockSupabaseFrom,
  }),
}));

vi.mock("@/lib/roundup-utils", () => ({
  processExpenseRoundup: (...args: unknown[]) => mockProcessRoundup(...args),
}));

vi.mock("@/lib/budget-alerts", () => ({
  checkDailyBudgetThreshold: (...args: unknown[]) =>
    mockCheckBudgetAlert(...args),
}));

vi.mock("@/lib/classify-formatter", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/classify-formatter")>();
  return {
    ...original,
    computeSafeDailyBudget: vi.fn(async () => ({
      todayRemaining: 500,
      todayTarget: 800,
      todaySpent: 300,
      cycleRemaining: 12000,
      daysRemaining: 15,
    })),
  };
});

describe("Monobank <-> Apple Pay Synchronization & Diacritic Folding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProcessRoundup.mockResolvedValue(null);
    mockCheckBudgetAlert.mockResolvedValue({ alerted: false });
    process.env.APP_API_SECRET = "test_classify_secret";
  });

  describe("foldLatinDiacritics & matchMerchantRule", () => {
    it("згортає латинську діакритику та лігатури (Döner, Kebapçı, København, Cœur, GROẞ), зберігаючи 'й', 'ї', 'ё'", () => {
      expect(foldLatinDiacritics("Döner Kebab")).toBe("Doner Kebab");
      expect(foldLatinDiacritics("Diyarbakır Kebapçı")).toBe(
        "Diyarbakir Kebapci"
      );
      expect(foldLatinDiacritics("Crème Brûlée & Łódź & København")).toBe(
        "Creme Brulee & Lodz & Kobenhavn"
      );
      expect(foldLatinDiacritics("Cœur Æther GROẞ straße Đakovo")).toBe(
        "Coeur AEther GROSS strasse Dakovo"
      );
      expect(foldLatinDiacritics("Київський йогурт їжак ёлка")).toBe(
        "Київський йогурт їжак ёлка"
      );
    });

    it("знаходить правило merchant_rules з різницею в діакритиці й ігнорує порожні патерни", () => {
      const rules = [
        {
          pattern: "",
          clean_merchant: "Пусте",
          category_name: "Інше",
        },
        {
          pattern: "doner kebab",
          clean_merchant: "Doner Kebab",
          category_name: "Кафе та ресторани",
        },
      ];

      const matched = matchMerchantRule(rules, "Döner Kebab");
      expect(matched?.clean_merchant).toBe("Doner Kebab");
      expect(matched?.category_name).toBe("Кафе та ресторани");

      expect(matchMerchantRule(rules, "Подорожник")).toBeUndefined();
    });
  });

  describe("P2P Guards, Amounts & Candidate Selection", () => {
    it("розрізняє цілі копійки (190.00 != 190.01) та крос-валютні суми з точним кодом валюти", () => {
      const uahMono: SyncCandidateRow = {
        id: 3089,
        amount: "190.00",
        currency: "UAH",
        merchant_raw: "Döner Kebab",
        category_name: "Кафе та ресторани",
        source: "monobank",
        type: "expense",
        created_at: "2026-12-21T15:02:14.000Z",
      };

      expect(
        amountsMatchForSync(uahMono, {
          amount: 190,
          currency: "UAH",
          type: "expense",
        })
      ).toBe(true);

      // 1 копійка різниці НЕ повинна збігатися
      expect(
        amountsMatchForSync(uahMono, {
          amount: 190.01,
          currency: "UAH",
          type: "expense",
        })
      ).toBe(false);

      const eurMono: SyncCandidateRow = {
        id: 4001,
        amount: "450.00",
        currency: "UAH",
        original_amount: "10.00",
        original_currency: "EUR",
        merchant_raw: "bolt.eu",
        category_name: "Транспорт",
        source: "monobank",
        type: "expense",
        created_at: "2026-12-21T15:02:14.000Z",
      };

      expect(
        amountsMatchForSync(eurMono, {
          amount: 10,
          currency: "EUR",
          type: "expense",
        })
      ).toBe(true);

      // 10 USD не збігається з 10 EUR
      expect(
        amountsMatchForSync(eurMono, {
          amount: 10,
          currency: "USD",
          type: "expense",
        })
      ).toBe(false);
    });

    it("блокує кириличні P2P-перекази, поповнення, банки, карткові маски та MCC 4829/6011", () => {
      expect(isNonPosMonobankTransaction("Переказ на картку")).toBe(true);
      expect(isNonPosMonobankTransaction("Переказ")).toBe(true);
      expect(isNonPosMonobankTransaction("Поповнення рахунку")).toBe(true);
      expect(isNonPosMonobankTransaction("На банку На кицю")).toBe(true);
      expect(isNonPosMonobankTransaction("Зняття готівки")).toBe(true);
      expect(isNonPosMonobankTransaction("545708******1151")).toBe(true);
      expect(isNonPosMonobankTransaction("Олена К.", 4829)).toBe(true);
      expect(isNonPosMonobankTransaction("Döner Kebab", 5814)).toBe(false);

      expect(
        evaluateMerchantCompatibility("Переказ на картку", "Doner Kebab")
      ).toEqual({
        compatible: false,
        exactOrTokenMatch: false,
      });

      expect(
        evaluateMerchantCompatibility({
          monoRawMerchant: "Олена К.",
          monoMcc: 4829,
          appleRawMerchant: "Bulochka",
          type: "expense",
        })
      ).toEqual({
        compatible: false,
        exactOrTokenMatch: false,
      });

      // ФОП vs бренд без відомих конфліктуючих правил — дозволено у вузькому вікні 45 с
      expect(
        evaluateMerchantCompatibility({
          monoRawMerchant: "ФОП Швець О.В.",
          monoMcc: 5812,
          monoClassificationSource: "mcc_fallback",
          appleRawMerchant: "Bulochka",
          appleClassificationSource: "rule_engine",
          type: "expense",
        })
      ).toEqual({
        compatible: true,
        exactOrTokenMatch: false,
      });

      // Два різні відомі бренди (PrivatBank "АТБ" vs Monobank "Аптека Подорожник") — ЗАБОРОНЕНО зливати
      expect(
        evaluateMerchantCompatibility({
          monoRawMerchant: "Подорожник",
          monoDisplayMerchant: "Аптека Подорожник",
          monoClassificationSource: "fast_heuristics",
          appleRawMerchant: "Atb",
          appleCleanTitle: "АТБ",
          appleClassificationSource: "fast_heuristics",
          type: "expense",
        })
      ).toEqual({
        compatible: false,
        exactOrTokenMatch: false,
      });
    });

    it("дотримується 1-до-1 парінгу та відсікає zero-overlap збіги поза 45-секундним вікном", () => {
      const baseTime = new Date("2026-12-21T15:02:14.000Z").getTime();
      const rows: SyncCandidateRow[] = [
        {
          id: 3089,
          amount: "190.00",
          currency: "UAH",
          merchant_raw: "Döner Kebab",
          category_name: "Кафе та ресторани",
          source: "monobank",
          type: "expense",
          external_id: "mono_1",
          metadata: {
            apple_pay_synced: true,
            synced_sources: ["monobank", "apple_pay"],
          },
          created_at: new Date(baseTime).toISOString(),
          deleted_at: null,
        },
        {
          id: 3095,
          amount: "190.00",
          currency: "UAH",
          merchant_raw: "ФОП Коваленко",
          category_name: "Кафе та ресторани",
          source: "monobank",
          type: "expense",
          external_id: "mono_2",
          metadata: { classification_source: "mcc_fallback" },
          created_at: new Date(baseTime).toISOString(),
          deleted_at: null,
        },
      ];

      // За 120 с без спільних токенів ("ФОП Коваленко" vs "Bulochka") — поза 45 с вікном!
      const tooLateZeroOverlap = selectSyncCandidates(rows, {
        incomingSource: "apple_pay",
        targetTimestampMs: baseTime + 120_000,
        amount: 190,
        currency: "UAH",
        type: "expense",
        merchantForCompatibility: (row) => ({
          monoRawMerchant: row.merchant_raw,
          appleRawMerchant: "Bulochka",
          appleCleanTitle: "Bulochka",
        }),
      });
      expect(tooLateZeroOverlap).toHaveLength(0);

      // За 15 с — у межах 45 с вікна, ігнорує вже спарений 3089 і бере 3095
      const within45s = selectSyncCandidates(rows, {
        incomingSource: "apple_pay",
        targetTimestampMs: baseTime + 15_000,
        amount: 190,
        currency: "UAH",
        type: "expense",
        merchantForCompatibility: (row) => ({
          monoRawMerchant: row.merchant_raw,
          appleRawMerchant: "Bulochka",
          appleCleanTitle: "Bulochka",
        }),
      });
      expect(within45s.map((r) => r.id)).toEqual([3095]);
    });
  });

  describe("POST /api/classify deduplication, validation & race safety", () => {
    it("відхиляє підроблений source='monobank' зі статусом 400", async () => {
      const { POST } = await import("@/app/api/classify/route");

      const req = new NextRequest("https://example.com/api/classify", {
        method: "POST",
        headers: { authorization: "Bearer test_classify_secret" },
        body: JSON.stringify({
          rawMerchant: "Doner Kebab",
          amount: "190",
          source: "monobank",
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
    });

    it("зливає Apple Pay у Monobank-операцію, перевіряє PostgREST .or() фільтр і зберігає rule_engine", async () => {
      const { POST } = await import("@/app/api/classify/route");

      const mockInsert = vi.fn();
      const mockUpdate = vi.fn();
      const capturedOrFilters: string[] = [];
      const monoCreatedAt = new Date(Date.now() - 5_600).toISOString();

      mockSupabaseFrom.mockImplementation((table: string) => {
        if (table === "merchant_rules") {
          return {
            select: async () => ({
              data: [
                {
                  pattern: "doner kebab",
                  clean_merchant: "Doner Kebab",
                  category_name: "Кафе та ресторани",
                },
              ],
            }),
          };
        }
        if (table === "transactions") {
          return {
            insert: mockInsert,
            select: (cols: string) => {
              if (cols === "id") {
                return {
                  eq: () => ({
                    eq: () => ({
                      is: () => ({
                        limit: async () => ({ data: [], error: null }),
                      }),
                    }),
                  }),
                };
              }
              return {
                eq: (col1: string, val1: string) => ({
                  eq: (col2: string, val2: string) => {
                    expect(col1).toBe("source");
                    expect(val1).toBe("monobank");
                    expect(col2).toBe("type");
                    expect(val2).toBe("expense");
                    return {
                      is: () => ({
                        gte: () => ({
                          lte: () => ({
                            order: () => ({
                              limit: async () => ({
                                data: [
                                  {
                                    id: 3089,
                                    amount: "1 200.50".replace(" ", ""),
                                    currency: "UAH",
                                    merchant_raw: "Döner Kebab",
                                    category_name: "Кафе та ресторани",
                                    source: "monobank",
                                    type: "expense",
                                    external_id: "mono_x1wKGmX74oUPeogMfw",
                                    metadata: {
                                      mono_merchant_raw: "Döner Kebab",
                                      classification_source: "mcc_fallback",
                                    },
                                    created_at: monoCreatedAt,
                                    deleted_at: null,
                                  },
                                ],
                                error: null,
                              }),
                            }),
                          }),
                        }),
                      }),
                    };
                  },
                }),
              };
            },
            update: (patch: Record<string, unknown>) => {
              mockUpdate(patch);
              return {
                eq: () => ({
                  eq: () => ({
                    is: () => ({
                      or: (filterStr: string) => {
                        capturedOrFilters.push(filterStr);
                        return {
                          select: () => ({
                            maybeSingle: async () => ({
                              data: {
                                id: 3089,
                                amount: 1200.5,
                                currency: "UAH",
                                merchant_raw: patch.merchant_raw,
                                category_name: patch.category_name,
                                source: "monobank",
                                type: "expense",
                                external_id: "mono_x1wKGmX74oUPeogMfw",
                                metadata: patch.metadata,
                                created_at: monoCreatedAt,
                              },
                              error: null,
                            }),
                          }),
                        };
                      },
                    }),
                  }),
                }),
              };
            },
          };
        }
        return { select: async () => ({ data: [] }) };
      });

      const req = new NextRequest("https://example.com/api/classify", {
        method: "POST",
        headers: { authorization: "Bearer test_classify_secret" },
        body: JSON.stringify({
          rawMerchant: "  Doner Kebab  ",
          amount: "1 200,50 ₴",
          currency: "UAH",
          source: "apple_pay",
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(json.success).toBe(true);
      expect(json.id).toBe(3089);
      expect(json.amount).toBe(1200.5);
      expect(json.deduplicated).toBe(true);
      expect(mockInsert).not.toHaveBeenCalled();
      expect(capturedOrFilters).toEqual([
        "metadata.is.null,metadata->>apple_pay_synced.is.null,metadata->>apple_pay_synced.neq.true",
      ]);
      expect(mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          merchant_raw: "Doner Kebab",
          metadata: expect.objectContaining({
            raw_merchant: "Doner Kebab",
            classification_source: "rule_engine",
            apple_pay_synced: true,
          }),
        })
      );
    });

    it("відкочує захоплення чужої Monobank-транзакції у post-insert race, якщо insertedTx вже забраний (0 deleted rows)", async () => {
      const { POST } = await import("@/app/api/classify/route");

      const monoCreatedAt = new Date().toISOString();
      const rollbackUpdates: Array<Record<string, unknown>> = [];

      const mockInsert = vi
        .fn()
        .mockImplementation((payload: Record<string, unknown>) => ({
          select: () => ({
            single: async () => ({
              data: {
                id: 3111,
                ...payload,
                created_at: new Date().toISOString(),
              },
              error: null,
            }),
          }),
        }));

      let monoSelectCount = 0;
      mockSupabaseFrom.mockImplementation((table: string) => {
        if (table === "merchant_rules") {
          return {
            select: async () => ({
              data: [
                {
                  pattern: "doner kebab",
                  clean_merchant: "Doner Kebab",
                  category_name: "Кафе та ресторани",
                },
              ],
            }),
          };
        }
        if (table === "transactions") {
          return {
            insert: mockInsert,
            delete: () => ({
              eq: () => ({
                eq: () => ({
                  is: () => ({
                    select: () => ({
                      // Симулюємо, що вебхук #1 забрав 3111 у ту саму мить -> 0 рядків видалено!
                      maybeSingle: async () => ({ data: null, error: null }),
                    }),
                  }),
                }),
              }),
            }),
            select: (cols: string) => {
              if (cols === "id, source, external_id") {
                return {
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: 3111,
                        source: "apple_pay",
                        external_id: null,
                      },
                      error: null,
                    }),
                  }),
                };
              }
              if (cols === "id") {
                return {
                  eq: () => ({
                    eq: () => ({
                      is: () => ({
                        limit: async () => ({ data: [], error: null }),
                      }),
                    }),
                  }),
                };
              }
              return {
                eq: () => ({
                  eq: () => ({
                    is: () => ({
                      gte: () => ({
                        lte: () => ({
                          order: () => ({
                            limit: async () => {
                              monoSelectCount++;
                              if (monoSelectCount === 1) {
                                return { data: [], error: null };
                              }
                              return {
                                data: [
                                  {
                                    id: 3112,
                                    amount: "190.00",
                                    currency: "UAH",
                                    merchant_raw: "Doner Kebab",
                                    category_name: "Кафе та ресторани",
                                    source: "monobank",
                                    type: "expense",
                                    external_id: "mono_second_purchase",
                                    metadata: {
                                      classification_source: "rule_engine",
                                    },
                                    created_at: monoCreatedAt,
                                    deleted_at: null,
                                  },
                                ],
                                error: null,
                              };
                            },
                          }),
                        }),
                      }),
                    }),
                  }),
                }),
              };
            },
            update: (patch: Record<string, unknown>) => {
              return {
                eq: (col: string, idVal: number) => {
                  // Компенсуючий rollback не має .is()/.or()
                  if (
                    col === "id" &&
                    idVal === 3112 &&
                    !(patch.metadata as Record<string, unknown> | null)
                      ?.apple_pay_synced
                  ) {
                    rollbackUpdates.push(patch);
                    return Promise.resolve({ data: null, error: null });
                  }
                  return {
                    eq: () => ({
                      is: () => ({
                        or: () => ({
                          select: () => ({
                            maybeSingle: async () => ({
                              data: {
                                id: 3112,
                                amount: 190,
                                currency: "UAH",
                                merchant_raw: patch.merchant_raw,
                                category_name: patch.category_name,
                                source: "monobank",
                                type: "expense",
                                external_id: "mono_second_purchase",
                                metadata: patch.metadata,
                                created_at: monoCreatedAt,
                              },
                              error: null,
                            }),
                          }),
                        }),
                      }),
                    }),
                  };
                },
              };
            },
          };
        }
        return { select: async () => ({ data: [] }) };
      });

      const req = new NextRequest("https://example.com/api/classify", {
        method: "POST",
        headers: { authorization: "Bearer test_classify_secret" },
        body: JSON.stringify({
          rawMerchant: "Doner Kebab",
          amount: 190,
          currency: "UAH",
          source: "apple_pay",
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      const json = await res.json();

      // Повертає початковий 3111, а чужий 3112 відкочено до неспареного стану!
      expect(json.id).toBe(3111);
      expect(json.deduplicated).toBe(false);
      expect(rollbackUpdates).toHaveLength(1);
    });
  });
});
