import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Мокаємо залежності до імпорту роута
const mockUpsert = vi.fn();
const mockFrom = vi.fn();
const mockCheckDailyBudgetThreshold = vi.fn();

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: mockFrom,
  }),
}));

vi.mock("@/lib/budget-alerts", () => ({
  checkDailyBudgetThreshold: () => mockCheckDailyBudgetThreshold(),
}));

vi.mock("@/lib/currency", () => {
  const isoMap: Record<number, string> = {
    980: "UAH",
    840: "USD",
    978: "EUR",
    985: "PLN",
    826: "GBP",
  };
  return {
    getUsdRate: vi.fn(async () => 41.5),
    getCurrencyRate: vi.fn(async (currency: string) => {
      if (currency === "USD") return 41.5;
      if (currency === "EUR") return 45.0;
      return 1;
    }),
    isoCodeToCurrencyOrNull: (code: number) => isoMap[code] ?? null,
    isoCodeToCurrency: (code: number) => isoMap[code] ?? "UAH",
  };
});

describe("Monobank Webhook Handler (POST /api/webhooks/monobank)", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = {
      ...originalEnv,
      MONOBANK_WEBHOOK_SECRET: "test_secret_key_123",
    };

    mockUpsert.mockReturnValue({
      select: () => ({
        maybeSingle: async () => ({ data: { id: 101 }, error: null }),
      }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "merchant_rules") {
        return {
          select: async () => ({
            data: [
              {
                pattern: "wog",
                clean_merchant: "АЗС WOG",
                category_name: "Авто",
              },
              {
                pattern: "silpo",
                clean_merchant: "Сільпо",
                category_name: "Продукти",
              },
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
          upsert: mockUpsert,
          select: (cols: string) => {
            if (cols === "id") {
              return {
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              };
            }
            return {
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 101,
                    metadata: { apple_pay_synced: false },
                  },
                  error: null,
                }),
                eq: () => ({
                  is: () => ({
                    is: () => ({
                      gte: () => ({
                        lte: () => ({
                          order: () => ({
                            limit: async () => ({ data: [], error: null }),
                          }),
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            };
          },
        };
      }
      return { select: async () => ({ data: [] }) };
    });
  });

  it("відхиляє 401 Unauthorized, якщо секрет не передано або він невірний", async () => {
    const { POST, GET } = await import("@/app/api/webhooks/monobank/route");

    const reqGet = new NextRequest(
      "https://example.com/api/webhooks/monobank?secret=wrong_secret"
    );
    const resGet = await GET(reqGet);
    expect(resGet.status).toBe(401);

    const reqPost = new NextRequest(
      "https://example.com/api/webhooks/monobank?secret=wrong_secret",
      {
        method: "POST",
        body: JSON.stringify({ type: "StatementItem" }),
      }
    );
    const resPost = await POST(reqPost);
    expect(resPost.status).toBe(401);
  });

  it("успішно підтверджує валідацію вебхука GET 200 OK при вірному секреті", async () => {
    const { GET } = await import("@/app/api/webhooks/monobank/route");

    const req = new NextRequest(
      "https://example.com/api/webhooks/monobank?secret=test_secret_key_123"
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe("ok");
  });

  it("застосовує правило з merchant_rules замість стандартного MCC та зберігає mono_mcc", async () => {
    const { POST } = await import("@/app/api/webhooks/monobank/route");

    const payload = {
      type: "StatementItem",
      data: {
        account: "test_acc",
        statementItem: {
          id: "tx_001",
          time: 1726650000,
          description: "WOG AZS #42 Kyiv",
          mcc: 5411,
          amount: -120000,
          operationAmount: -120000,
          currencyCode: 980,
        },
      },
    };

    const req = new NextRequest(
      "https://example.com/api/webhooks/monobank?secret=test_secret_key_123",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    expect(mockUpsert).toHaveBeenCalledTimes(1);
    const insertedTx = mockUpsert.mock.calls[0][0];

    expect(insertedTx.merchant_raw).toBe("АЗС WOG");
    expect(insertedTx.category_name).toBe("Авто");
    expect(insertedTx.amount).toBe(1200);
    expect(insertedTx.currency).toBe("UAH");
    expect(insertedTx.source).toBe("monobank");
    expect(insertedTx.type).toBe("expense");
    expect(insertedTx.metadata.mono_mcc).toBe(5411);
  });

  it("коректно конвертує операції з валютних карток Monobank (USD/EUR, коли operationAmount === amount)", async () => {
    const { POST } = await import("@/app/api/webhooks/monobank/route");

    const payload = {
      type: "StatementItem",
      data: {
        account: "test_acc_usd",
        statementItem: {
          id: "tx_usd_99",
          time: 1726651000,
          description: "DigitalOcean Cloud",
          mcc: 7372,
          amount: -2000,
          operationAmount: -2000,
          currencyCode: 840,
        },
      },
    };

    const req = new NextRequest(
      "https://example.com/api/webhooks/monobank?secret=test_secret_key_123",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    expect(mockUpsert).toHaveBeenCalledTimes(1);
    const insertedTx = mockUpsert.mock.calls[0][0];

    expect(insertedTx.amount).toBe(830);
    expect(insertedTx.currency).toBe("UAH");
    expect(insertedTx.original_amount).toBe(20);
    expect(insertedTx.original_currency).toBe("USD");
  });

  it("НЕ множить повторно крос-бордер платежі з гривневої картки (currencyCode=978 EUR, amount у UAH)", async () => {
    const { POST } = await import("@/app/api/webhooks/monobank/route");

    const payload = {
      type: "StatementItem",
      data: {
        account: "test_acc_uah",
        statementItem: {
          id: "tx_crossborder_eur",
          time: 1726652000,
          description: "Airbnb Ireland",
          mcc: 7011,
          amount: -45000, // Списано з UAH картки 450.00 UAH
          operationAmount: -1000, // Оригінальна ціна 10.00 EUR
          currencyCode: 978, // У реальному API Monobank currencyCode = валюта operationAmount!
        },
      },
    };

    const req = new NextRequest(
      "https://example.com/api/webhooks/monobank?secret=test_secret_key_123",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const insertedTx = mockUpsert.mock.calls[0][0];
    expect(insertedTx.amount).toBe(450);
    expect(insertedTx.currency).toBe("UAH");
    expect(insertedTx.original_amount).toBe(10);
    expect(insertedTx.original_currency).toBe("EUR");
  });

  it("зберігає префікс 'Скасування.' та категорію 'Повернення / Кешбек' для повернень і не псує вхідні P2P ('Від: Єва')", async () => {
    const { POST } = await import("@/app/api/webhooks/monobank/route");

    const refundReq = new NextRequest(
      "https://example.com/api/webhooks/monobank?secret=test_secret_key_123",
      {
        method: "POST",
        body: JSON.stringify({
          type: "StatementItem",
          data: {
            statementItem: {
              id: "tx_refund_1",
              time: 1797951800,
              description: "Скасування. Döner Kebab",
              mcc: 5814,
              amount: 19000, // +190.00 UAH повернення
              currencyCode: 980,
            },
          },
        }),
      }
    );

    const resRefund = await POST(refundReq);
    expect(resRefund.status).toBe(200);
    const refundInserted = mockUpsert.mock.calls[0][0];
    expect(refundInserted.type).toBe("income");
    expect(refundInserted.merchant_raw).toBe("Скасування. Doner Kebab");
    expect(refundInserted.category_name).toBe("Повернення / Кешбек");

    const p2pIncomeReq = new NextRequest(
      "https://example.com/api/webhooks/monobank?secret=test_secret_key_123",
      {
        method: "POST",
        body: JSON.stringify({
          type: "StatementItem",
          data: {
            statementItem: {
              id: "tx_p2p_eva",
              time: 1797951900,
              description: "Від: Єва Коваль",
              mcc: 4829,
              amount: 50000, // +500.00 UAH
              currencyCode: 980,
            },
          },
        }),
      }
    );

    const resP2p = await POST(p2pIncomeReq);
    expect(resP2p.status).toBe(200);
    const p2pInserted = mockUpsert.mock.calls[1][0];
    expect(p2pInserted.merchant_raw).toBe("Від: Єва Коваль");
    expect(p2pInserted.category_name).toBe("Інше");
  });

  it("розпізнає правило 'doner kebab' для 'Döner Kebab' завдяки згортанню латинської діакритики", async () => {
    const { POST } = await import("@/app/api/webhooks/monobank/route");

    const req = new NextRequest(
      "https://example.com/api/webhooks/monobank?secret=test_secret_key_123",
      {
        method: "POST",
        body: JSON.stringify({
          type: "StatementItem",
          data: {
            statementItem: {
              id: "doner_umlaut_1",
              time: 1797951734,
              description: "Döner Kebab",
              mcc: 5814,
              amount: -19000,
              currencyCode: 980,
            },
          },
        }),
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
    const insertedTx = mockUpsert.mock.calls[0][0];
    expect(insertedTx.merchant_raw).toBe("Doner Kebab");
    expect(insertedTx.category_name).toBe("Кафе та ресторани");
    expect(insertedTx.metadata.classification_source).toBe("rule_engine");
  });

  it("дедуплікує з існуючою apple_pay-транзакцією та ігнорує повторний retry вебхука", async () => {
    const { POST } = await import("@/app/api/webhooks/monobank/route");

    const itemTime = 1797951734;
    const itemIso = new Date((itemTime + 4) * 1000).toISOString();
    const mockUpdate = vi.fn();
    let alreadyInsertedExternal = false;

    mockFrom.mockImplementation((table: string) => {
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
          upsert: mockUpsert,
          select: (cols: string) => {
            if (cols === "id") {
              return {
                eq: (col: string, val: string) => ({
                  maybeSingle: async () => ({
                    data:
                      alreadyInsertedExternal &&
                      col === "external_id" &&
                      val === "mono_race_001"
                        ? { id: 3090 }
                        : null,
                    error: null,
                  }),
                }),
              };
            }
            return {
              eq: () => ({
                eq: () => ({
                  is: () => ({
                    is: () => ({
                      gte: () => ({
                        lte: () => ({
                          order: () => ({
                            limit: async () => ({
                              data: [
                                {
                                  id: 3090,
                                  amount: "190.00",
                                  currency: "UAH",
                                  merchant_raw: "Doner Kebab",
                                  category_name: "Кафе та ресторани",
                                  source: "apple_pay",
                                  type: "expense",
                                  external_id: null,
                                  metadata: {
                                    raw_merchant: "Doner Kebab",
                                    classification_source: "rule_engine",
                                  },
                                  created_at: itemIso,
                                  deleted_at: null,
                                },
                              ],
                              error: null,
                            }),
                          }),
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            };
          },
          update: (patch: Record<string, unknown>) => {
            mockUpdate(patch);
            alreadyInsertedExternal = true;
            return {
              eq: () => ({
                eq: () => ({
                  is: () => ({
                    is: () => ({
                      select: () => ({
                        maybeSingle: async () => ({
                          data: { id: 3090, ...patch },
                          error: null,
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            };
          },
        };
      }
      return { select: async () => ({ data: [] }) };
    });

    const payloadBody = JSON.stringify({
      type: "StatementItem",
      data: {
        statementItem: {
          id: "race_001",
          time: itemTime,
          description: "Döner Kebab",
          mcc: 5814,
          amount: -19000,
          currencyCode: 980,
        },
      },
    });

    // 1-й виклик: зливає з apple_pay #3090
    const res1 = await POST(
      new NextRequest(
        "https://example.com/api/webhooks/monobank?secret=test_secret_key_123",
        { method: "POST", body: payloadBody }
      )
    );
    expect(res1.status).toBe(200);
    const json1 = await res1.json();
    expect(json1.deduplicated).toBe(true);
    expect(json1.id).toBe(3090);
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        external_id: "mono_race_001",
        source: "monobank",
        merchant_raw: "Doner Kebab",
        metadata: expect.objectContaining({
          apple_pay_synced: true,
          synced_sources: ["apple_pay", "monobank"],
        }),
      })
    );

    // 2-й виклик (retry того ж вебхука): спрацьовує ідемпотентність за external_id без повторного update
    const res2 = await POST(
      new NextRequest(
        "https://example.com/api/webhooks/monobank?secret=test_secret_key_123",
        { method: "POST", body: payloadBody }
      )
    );
    expect(res2.status).toBe(200);
    const json2 = await res2.json();
    expect(json2.deduplicated).toBe(true);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });
});
