import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  detectReceiptMimeType,
  normalizeReceiptFileName,
} from "@/lib/receipt-validation";

const mockCheckAuthSession = vi.fn();
const mockUploadReceiptToStorage = vi.fn();
const mockTransactionsFrom = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  checkAuthSession: () => mockCheckAuthSession(),
}));

vi.mock("@/lib/receipt-storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/receipt-storage")>();
  return {
    ...actual,
    uploadReceiptToStorage: (...args: unknown[]) =>
      mockUploadReceiptToStorage(...args),
  };
});

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    from: (...args: unknown[]) => mockTransactionsFrom(...args),
  }),
}));

describe("Receipt Attachment Validation, API & Metadata Preservation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAuthSession.mockResolvedValue(true);
    mockUploadReceiptToStorage.mockResolvedValue("2026/12/test-uuid.pdf");
  });

  describe("detectReceiptMimeType & normalizeReceiptFileName", () => {
    it("розпізнає PDF на зміщенні 0 та з провідними байтами / BOM", () => {
      const stdPdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj");
      expect(detectReceiptMimeType(stdPdf)).toBe("application/pdf");

      const bomPdf = new Uint8Array([
        0xef,
        0xbb,
        0xbf,
        0x20,
        0x0a,
        ...new TextEncoder().encode("%PDF-1.4\n"),
      ]);
      expect(detectReceiptMimeType(bomPdf)).toBe("application/pdf");
    });

    it("розпізнає JPEG, PNG, WEBP та відхиляє невалідний вміст", () => {
      expect(
        detectReceiptMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))
      ).toBe("image/jpeg");
      expect(
        detectReceiptMimeType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))
      ).toBe("image/png");
      expect(
        detectReceiptMimeType(
          new Uint8Array([
            0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42,
            0x50,
          ])
        )
      ).toBe("image/webp");
      expect(
        detectReceiptMimeType(new TextEncoder().encode("<html>not pdf</html>"))
      ).toBeNull();
    });

    it("додає розширення до файлів без суфікса (напр. iOS Share Sheet)", () => {
      expect(
        normalizeReceiptFileName("Квитанція Monobank", "application/pdf")
      ).toBe("Квитанція Monobank.pdf");
      expect(normalizeReceiptFileName("receipt.PDF", "application/pdf")).toBe(
        "receipt.PDF"
      );
      expect(normalizeReceiptFileName("", "image/jpeg")).toBe("Квитанція.jpg");
    });
  });

  describe("POST /api/transactions/[id]/receipt", () => {
    it("відхиляє 401 без авторизованої сесії", async () => {
      mockCheckAuthSession.mockResolvedValueOnce(false);
      const { POST } =
        await import("@/app/api/transactions/[id]/receipt/route");

      const fd = new FormData();
      fd.append(
        "file",
        new Blob(["%PDF-1.4 test"], { type: "application/pdf" }),
        "receipt.pdf"
      );

      const res = await POST(
        new Request("http://localhost/api/transactions/3085/receipt", {
          method: "POST",
          body: fd,
        }),
        { params: Promise.resolve({ id: "3085" }) }
      );
      expect(res.status).toBe(401);
    });

    it("повертає 404, якщо транзакція не існує або видалена", async () => {
      mockTransactionsFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      });

      const { POST } =
        await import("@/app/api/transactions/[id]/receipt/route");
      const fd = new FormData();
      fd.append(
        "file",
        new Blob(["%PDF-1.4 test"], { type: "application/pdf" }),
        "receipt.pdf"
      );

      const res = await POST(
        new Request("http://localhost/api/transactions/99999/receipt", {
          method: "POST",
          body: fd,
        }),
        { params: Promise.resolve({ id: "99999" }) }
      );
      expect(res.status).toBe(404);
      expect(mockUploadReceiptToStorage).not.toHaveBeenCalled();
    });

    it("прикріплює PDF без розширення та з BOM, зберігаючи існуючі метадані (comment/note)", async () => {
      const updateEqMock = vi.fn().mockResolvedValue({ error: null });
      const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock });

      mockTransactionsFrom
        .mockReturnValueOnce({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          is: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 3085,
              metadata: {
                comment: "Дряпка murmur 85см #переїзд_киці",
                note: "Дряпка murmur 85см #переїзд_киці",
              },
            },
            error: null,
          }),
        })
        .mockReturnValueOnce({
          update: updateMock,
        });

      const { POST } =
        await import("@/app/api/transactions/[id]/receipt/route");
      const pdfBytes = new Uint8Array([
        0xef,
        0xbb,
        0xbf,
        ...new TextEncoder().encode("%PDF-1.4\nMonobank"),
      ]);
      const fd = new FormData();
      fd.append(
        "file",
        new Blob([pdfBytes], { type: "application/pdf" }),
        "Квитанція № 1MC0"
      );

      const res = await POST(
        new Request("http://localhost/api/transactions/3085/receipt", {
          method: "POST",
          body: fd,
        }),
        { params: Promise.resolve({ id: "3085" }) }
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.storedInBucket).toBe(true);
      expect(json.receipt.fileName).toBe("Квитанція № 1MC0.pdf");
      expect(json.receipt.storagePath).toBe("2026/12/test-uuid.pdf");

      expect(updateMock).toHaveBeenCalledWith({
        metadata: expect.objectContaining({
          comment: "Дряпка murmur 85см #переїзд_киці",
          note: "Дряпка murmur 85см #переїзд_киці",
          receipt: expect.objectContaining({
            fileName: "Квитанція № 1MC0.pdf",
            mimeType: "application/pdf",
            storagePath: "2026/12/test-uuid.pdf",
            hasContent: true,
          }),
        }),
      });
    });

    it("відхиляє 400 при некоректних magic bytes", async () => {
      const { POST } =
        await import("@/app/api/transactions/[id]/receipt/route");
      const fd = new FormData();
      fd.append(
        "file",
        new Blob(["not a valid pdf"], { type: "application/pdf" }),
        "fake.pdf"
      );

      const res = await POST(
        new Request("http://localhost/api/transactions/3085/receipt", {
          method: "POST",
          body: fd,
        }),
        { params: Promise.resolve({ id: "3085" }) }
      );
      expect(res.status).toBe(400);
    });
  });

  describe("updateTransactionRecord metadata.receipt protection", () => {
    it("не затирає існуючий base64 квитанції при збереженні з клієнтською копією без base64", async () => {
      const { updateTransactionRecord } =
        await import("@/app/api/transactions/mutations");

      const updateEqSelectMock = vi.fn().mockResolvedValue({
        data: [{ id: 3101 }],
        error: null,
      });
      const updateEqMock = vi
        .fn()
        .mockReturnValue({ select: updateEqSelectMock });
      const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock });

      const fakeSupabase = {
        from: vi
          .fn()
          .mockReturnValueOnce({
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: {
                metadata: {
                  receipt: {
                    fileName: "file_4.jpg",
                    fileSize: 33105,
                    mimeType: "image/jpeg",
                    base64: "REAL_BASE64_CONTENT",
                  },
                },
              },
            }),
          })
          .mockReturnValueOnce({
            update: updateMock,
          }),
      } as unknown as import("@supabase/supabase-js").SupabaseClient;

      await updateTransactionRecord(fakeSupabase, {
        id: 3101,
        metadata: {
          comment: "Коментар",
          receipt: {
            fileName: "file_4.jpg",
            fileSize: 33105,
            mimeType: "image/jpeg",
            hasContent: true,
          },
        },
      });

      expect(updateMock).toHaveBeenCalledWith({
        metadata: expect.objectContaining({
          comment: "Коментар",
          receipt: expect.objectContaining({
            base64: "REAL_BASE64_CONTENT",
          }),
        }),
      });
    });
  });

  describe("Stored XSS & Path Traversal Defenses (P0.2)", () => {
    it("GET /api/transactions/[id]/receipt блокує SVG/HTML XSS-пейлоади зі статусом 415", async () => {
      const xssHtmlB64 = Buffer.from(
        "<script>alert(document.cookie)</script>"
      ).toString("base64");

      mockTransactionsFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            metadata: {
              receipt: {
                fileName: "evil.html",
                mimeType: "text/html",
                base64: xssHtmlB64,
              },
            },
          },
          error: null,
        }),
      });

      const { GET } = await import("@/app/api/transactions/[id]/receipt/route");
      const res = await GET(
        new Request("http://localhost/api/transactions/3085/receipt"),
        { params: Promise.resolve({ id: "3085" }) }
      );
      expect(res.status).toBe(415);
    });

    it("GET /api/transactions/[id]/receipt ігнорує підроблений mimeType='text/html' і віддає верифікований application/pdf із суворим CSP", async () => {
      const validPdfB64 = Buffer.from("%PDF-1.7\n1 0 obj").toString("base64");

      mockTransactionsFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            metadata: {
              receipt: {
                fileName: "spoofed.html",
                mimeType: "text/html",
                base64: validPdfB64,
              },
            },
          },
          error: null,
        }),
      });

      const { GET } = await import("@/app/api/transactions/[id]/receipt/route");
      const res = await GET(
        new Request("http://localhost/api/transactions/3085/receipt"),
        { params: Promise.resolve({ id: "3085" }) }
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/pdf");
      expect(res.headers.get("Content-Security-Policy")).toContain(
        "default-src 'none'"
      );
    });

    it("boundedMetadataSchema та isValidReceiptStoragePath блокують SVG, HTML, фейковий base64 і path traversal", async () => {
      const { transactionCreateSchema } = await import("@/lib/validations");
      const { isValidReceiptStoragePath } =
        await import("@/lib/receipt-validation");

      expect(isValidReceiptStoragePath("2026/12/test-uuid.pdf")).toBe(true);
      expect(isValidReceiptStoragePath("../2026/12/test-uuid.pdf")).toBe(false);
      expect(isValidReceiptStoragePath("2026/12/../../secret.pdf")).toBe(false);
      expect(isValidReceiptStoragePath("2026/12/evil.svg")).toBe(false);

      // SVG mimeType -> rejected
      expect(
        transactionCreateSchema.safeParse({
          amount: 100,
          merchant_raw: "Test",
          metadata: {
            receipt: {
              fileName: "xss.svg",
              mimeType: "image/svg+xml",
              base64: Buffer.from("<svg onload=alert(1)>").toString("base64"),
            },
          },
        }).success
      ).toBe(false);

      // HTML base64 claiming application/pdf -> rejected
      expect(
        transactionCreateSchema.safeParse({
          amount: 100,
          merchant_raw: "Test",
          metadata: {
            receipt: {
              fileName: "xss.pdf",
              mimeType: "application/pdf",
              base64: Buffer.from(
                "<html><script>alert(1)</script></html>"
              ).toString("base64"),
            },
          },
        }).success
      ).toBe(false);

      // Справжній PDF base64 -> accepted
      expect(
        transactionCreateSchema.safeParse({
          amount: 100,
          merchant_raw: "Test",
          metadata: {
            receipt: {
              fileName: "real.pdf",
              mimeType: "application/pdf",
              base64: Buffer.from("%PDF-1.5\nreal receipt").toString("base64"),
            },
          },
        }).success
      ).toBe(true);
    });

    it("Telegram receipt-handler завантажує чек у Storage (receipts) і НЕ записує сирий base64 у metadata.receipt", async () => {
      vi.resetModules();
      const insertedPayloads: Record<string, unknown>[] = [];
      const uploadMock = vi.fn().mockResolvedValue("2026/12/tg-uuid.pdf");

      vi.doMock("@/lib/telegram", () => ({
        sendTelegramMessage: vi.fn().mockResolvedValue(true),
        sendTelegramChatAction: vi.fn().mockResolvedValue(true),
        getTelegramFile: vi.fn().mockResolvedValue({
          buffer: Buffer.from("%PDF-1.5\nTelegram receipt"),
          filePath: "documents/file_1.pdf",
          fileName: "квитанція.pdf",
        }),
      }));
      vi.doMock("@/lib/receipt-storage", () => ({
        uploadReceiptToStorage: uploadMock,
      }));
      vi.doMock("@/lib/telegram-bot", () => ({
        parseMultimodalReceipt: vi.fn().mockResolvedValue({
          amount: 320,
          currency: "UAH",
          merchant: "Сільпо",
          suggested_category: "Продукти",
          type: "expense",
          date: "2026-12-23T12:00:00Z",
          bankName: "Monobank",
          purpose: "Покупка",
        }),
        applyMerchantRules: vi
          .fn()
          .mockResolvedValue({ merchant: "Сільпо", category: "Продукти" }),
        recordTelegramTransaction: vi
          .fn()
          .mockImplementation(
            async (_sb: unknown, payload: Record<string, unknown>) => {
              insertedPayloads.push(payload);
              return {
                transaction: { id: 501, ...payload },
                dailyBudget: null,
                roundupResult: null,
              };
            }
          ),
        formatTransactionConfirmation: vi.fn().mockReturnValue({
          text: "OK",
          replyMarkup: undefined,
        }),
        normalizeCategory: (c: string) => c,
      }));

      const { handleDocumentReceipt } =
        await import("@/app/api/webhooks/telegram/handlers/receipt-handler");

      await handleDocumentReceipt(
        {
          document: {
            file_id: "tg-doc-1",
            file_name: "квитанція.pdf",
            mime_type: "application/pdf",
          },
        },
        {} as unknown as Parameters<typeof handleDocumentReceipt>[1]
      );

      expect(uploadMock).toHaveBeenCalledTimes(1);
      expect(insertedPayloads).toHaveLength(1);
      const savedReceipt = (
        insertedPayloads[0].metadata as {
          receipt?: {
            storagePath?: string;
            base64?: string;
            hasContent?: boolean;
          };
        }
      )?.receipt;
      expect(savedReceipt?.storagePath).toBe("2026/12/tg-uuid.pdf");
      expect(savedReceipt?.base64).toBeUndefined();
      expect(savedReceipt?.hasContent).toBe(true);
    });
  });
});
