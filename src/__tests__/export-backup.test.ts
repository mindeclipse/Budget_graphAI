import { describe, it, expect, vi, beforeEach } from "vitest";
import { exportFinancialDataToExcel } from "@/lib/export-excel";
import {
  fetchAllRowsFromTable,
  generateBackupData,
} from "@/lib/backup-service";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import * as XLSX from "xlsx";
import { Transaction, InvestmentAsset, SavingsGoal } from "@/types/finance";

const mockUpsert = vi.fn().mockResolvedValue({ error: null });
const mockFrom = vi.fn(() => ({
  upsert: mockUpsert,
}));

vi.mock("@/lib/api-auth", () => ({
  checkAuthSession: vi.fn().mockResolvedValue(true),
  getSafeErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : "Internal error",
}));

vi.mock("@/lib/rate-limiter", () => ({
  checkAiRateLimit: vi.fn().mockReturnValue({
    allowed: true,
    retryAfterSeconds: 0,
  }),
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: vi.fn(() => ({
    from: mockFrom,
  })),
}));

vi.mock("xlsx", async () => {
  const actual = await vi.importActual<typeof import("xlsx")>("xlsx");
  return {
    ...actual,
    writeFile: vi.fn(),
  };
});

describe("Excel Export & JSON Backup Integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpsert.mockResolvedValue({ error: null });
  });

  it("генерує валідну структуру Excel книги та екранує формули у created_at і currency", () => {
    const mockTransactions: Transaction[] = [
      {
        id: 101,
        created_at: "=CMD('calc')",
        amount: 850,
        currency: '=HYPERLINK("http://evil")',
        merchant_raw: "Сільпо",
        category_name: "Продукти",
        source: "manual",
        type: "expense",
        tags: ["їжа"],
      },
    ];

    const mockInvestments: InvestmentAsset[] = [
      {
        id: 1,
        asset_name: "ОВДП 2027",
        asset_type: "bonds",
        invested_amount: 50000,
        current_value: 55000,
        currency: "+1+1",
        yield_percent: 16,
        created_at: "2026-09-01T00:00:00Z",
      },
    ];

    const mockGoals: SavingsGoal[] = [
      {
        id: 1,
        name: "Резерв",
        target_amount: 100000,
        current_amount: 20000,
        currency: "@SUM(A1:A2)",
        created_at: "2026-09-01T00:00:00Z",
      },
    ];

    expect(() => {
      exportFinancialDataToExcel({
        transactions: mockTransactions,
        investments: mockInvestments,
        savingsGoals: mockGoals,
        filename: "test_export.xlsx",
      });
    }).not.toThrow();

    expect(XLSX.writeFile).toHaveBeenCalledTimes(1);
    const writtenWorkbook = vi.mocked(XLSX.writeFile).mock.calls[0][0];
    const txSheet = writtenWorkbook.Sheets["Транзакції"];
    const invSheet = writtenWorkbook.Sheets["Інвестиції"];
    const goalsSheet = writtenWorkbook.Sheets["Скарбнички"];

    expect(String(txSheet["B2"]?.v)).toMatch(/^'=/);
    expect(String(txSheet["F2"]?.v)).toMatch(/^'=/);
    expect(String(invSheet["H2"]?.v)).toMatch(/^'\+/);
    expect(String(goalsSheet["E2"]?.v)).toMatch(/^'@/);
  });

  it("fetchAllRowsFromTable коректно вибирає всі сторінки, якщо кількість рядків перевищує 1000", async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
    const page2 = Array.from({ length: 250 }, (_, i) => ({ id: 1000 + i + 1 }));

    const mockSupabase = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            range: vi.fn().mockImplementation((from: number) => {
              if (from === 0) {
                return Promise.resolve({ data: page1, error: null });
              } else if (from === 1000) {
                return Promise.resolve({ data: page2, error: null });
              }
              return Promise.resolve({ data: [], error: null });
            }),
          }),
        }),
      }),
    } as unknown as ReturnType<typeof getSupabaseAdmin>;

    const results = await fetchAllRowsFromTable<{ id: number }>(
      mockSupabase,
      "transactions",
      "id",
      true
    );
    expect(results).toHaveLength(1250);
    expect(results[0].id).toBe(1);
    expect(results[1249].id).toBe(1250);
  });

  describe("POST /api/backup strict schema validation", () => {
    it("відхиляє бекап із вбудованим XSS (text/html або image/svg+xml) у metadata.receipt зі статусом 400", async () => {
      const { POST } = await import("@/app/api/backup/route");
      const maliciousBackup = {
        version: "1.0",
        app: "BudgetGraph",
        data: {
          transactions: [
            {
              id: 1,
              amount: 250,
              currency: "UAH",
              category_name: "Продукти",
              merchant_raw: "Сільпо",
              source: "manual",
              type: "expense",
              metadata: {
                receipt: {
                  fileName: "evil.html",
                  fileSize: 42,
                  mimeType: "text/html",
                  base64: Buffer.from("<script>alert(1)</script>").toString(
                    "base64"
                  ),
                },
              },
            },
          ],
        },
      };

      const req = new Request("http://localhost:3000/api/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(maliciousBackup),
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it("відхиляє бекап із некоректною валютою (формула) або javascript: URL у wishlist_items", async () => {
      const { POST } = await import("@/app/api/backup/route");

      const badCurrencyReq = new Request("http://localhost:3000/api/backup", {
        method: "POST",
        body: JSON.stringify({
          data: {
            savings_goals: [
              {
                id: 1,
                name: "Подушка",
                current_amount: 1000,
                currency: "=CMD()",
              },
            ],
          },
        }),
      });
      const badCurrencyRes = await POST(badCurrencyReq);
      expect(badCurrencyRes.status).toBe(400);

      const badUrlReq = new Request("http://localhost:3000/api/backup", {
        method: "POST",
        body: JSON.stringify({
          data: {
            wishlist_items: [
              {
                id: 1,
                title: "Навушники",
                estimated_price: 5000,
                currency: "UAH",
                category_name: "Техніка",
                url: "javascript:alert(1)",
                cooling_days: 14,
                cooling_end_date: "2026-12-31T00:00:00Z",
                status: "cooling",
              },
            ],
          },
        }),
      });
      const badUrlRes = await POST(badUrlReq);
      expect(badUrlRes.status).toBe(400);
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it("відхиляє завеликий бекап (> 25 МБ за Content-Length) зі статусом 413", async () => {
      const { POST } = await import("@/app/api/backup/route");
      const req = new Request("http://localhost:3000/api/backup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(30 * 1024 * 1024),
        },
        body: JSON.stringify({ data: {} }),
      });

      const res = await POST(req);
      expect(res.status).toBe(413);
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it("успішно відновлює валідний бекап та відкидає невідомі (ін'єктовані) колонки", async () => {
      const { POST } = await import("@/app/api/backup/route");
      const validBackup = {
        version: "1.0",
        app: "BudgetGraph",
        data: {
          budget_cycles: [
            {
              id: "550e8400-e29b-41d4-a716-446655440000",
              name: "Грудень 2026",
              start_date: "2026-12-01T00:00:00+00:00",
              end_date: null,
              budget_limit: 45000,
              is_active: true,
              injected_admin_flag: true,
            },
          ],
          transactions: [
            {
              id: 3089,
              amount: 190,
              currency: "UAH",
              category_name: "Кафе та ресторани",
              merchant_raw: "Doner Kebab",
              source: "telegram_bot",
              type: "expense",
              created_at: "2026-12-21T15:02:00+00:00",
              unexpected_column: "DROP TABLE",
            },
          ],
        },
      };

      const req = new Request("http://localhost:3000/api/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validBackup),
      });

      const res = await POST(req);
      const body = await res.json();
      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.restored.budget_cycles).toBe(1);
      expect(body.restored.transactions).toBe(1);

      // Переконуємося, що ін'єктовані колонки були вирізані схемою Zod
      const cycleUpsertPayload = mockUpsert.mock.calls[0][0][0];
      const txUpsertPayload = mockUpsert.mock.calls[1][0][0];
      expect(cycleUpsertPayload).not.toHaveProperty("injected_admin_flag");
      expect(txUpsertPayload).not.toHaveProperty("unexpected_column");
    });
  });

  describe("generateBackupData receipt base64 stripping", () => {
    it("зрізає важкий base64 із metadata.receipt у JSON-бекапі, зберігаючи storagePath і hasContent", async () => {
      vi.mocked(getSupabaseAdmin).mockReturnValueOnce({
        from: (table: string) => ({
          select: () => ({
            order: () => ({
              range: async (from: number) => {
                if (from > 0) return { data: [], error: null };
                if (table === "transactions") {
                  return {
                    data: [
                      {
                        id: 901,
                        amount: 500,
                        currency: "UAH",
                        merchant_raw: "Petslike",
                        category_name: "Улюбленці",
                        source: "telegram_bot",
                        type: "expense",
                        metadata: {
                          receipt: {
                            fileName: "pet-receipt.pdf",
                            fileSize: 2048,
                            mimeType: "application/pdf",
                            storagePath: "2026/12/uuid-1.pdf",
                            base64: "JVBERi0xLjQK" + "A".repeat(200),
                          },
                        },
                      },
                    ],
                    error: null,
                  };
                }
                return { data: [], error: null };
              },
            }),
          }),
        }),
      } as unknown as ReturnType<typeof getSupabaseAdmin>);

      const backup = await generateBackupData();
      expect(backup.counts.transactions).toBe(1);
      const tx = backup.data.transactions[0] as {
        metadata?: {
          receipt?: {
            base64?: string;
            storagePath?: string;
            hasContent?: boolean;
          };
        };
      };
      expect(tx.metadata?.receipt?.base64).toBeUndefined();
      expect(tx.metadata?.receipt?.storagePath).toBe("2026/12/uuid-1.pdf");
      expect(tx.metadata?.receipt?.hasContent).toBe(true);
    });
  });
});
