import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseReceiptCaption } from "@/lib/bot/receipt-matcher";
import { formatTransactionConfirmation } from "@/lib/bot/formatters/responses";
import { sendTelegramMessage, editTelegramMessageText } from "@/lib/telegram";
import { handlePendingActionCallback } from "@/lib/bot/callbacks/pending-actions";

describe("Phase 1: Telegram Receipt Attachment, Anti-Duplicate & Delivery", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.TELEGRAM_BOT_TOKEN = "test_bot_token";
    process.env.TELEGRAM_CHAT_ID = "280769950";
  });

  describe("parseReceiptCaption", () => {
    it("розпізнає інтент прикріплення 'прикріпи це до вчорашньої транзакці Pethouse' і не записує команду в comment", () => {
      const res = parseReceiptCaption(
        "прикріпи це до вчорашньої транзакці Pethouse"
      );
      expect(res.attachIntent.isAttach).toBe(true);
      expect(res.attachIntent.dayHint).toBe("yesterday");
      expect(res.attachIntent.hintMerchant?.toLowerCase()).toContain(
        "pethouse"
      );
      expect(res.comment).toBeUndefined();
      expect(res.category).toBeNull();
    });

    it("витягує категорію з 'Продукти #акція' і не засмічує comment", () => {
      const res = parseReceiptCaption("Продукти #акція");
      expect(res.category).toBe("Продукти");
      expect(res.tags).toEqual(["акція"]);
      expect(res.comment).toBeUndefined();
    });

    it("не записує чисті хештеги '#переїзд_киці' у comment", () => {
      const res = parseReceiptCaption("#переїзд_киці");
      expect(res.tags).toEqual(["переїзд_киці"]);
      expect(res.comment).toBeUndefined();
    });

    it("зберігає справжню нотатку без хештегів у comment", () => {
      const res = parseReceiptCaption("Корм на місяць #кішка");
      expect(res.tags).toEqual(["кішка"]);
      expect(res.comment).toBe("Корм на місяць");
    });
  });

  describe("formatTransactionConfirmation (past-date protection)", () => {
    it("не показує 'Переліміт за сьогодні' для транзакції за минулу дату", () => {
      const res = formatTransactionConfirmation({
        transaction: {
          id: 901,
          amount: 648,
          merchant_raw: "Rozetka",
          category_name: "Улюбленці",
          type: "expense",
          created_at: "2026-12-21T12:48:00.000Z",
        },
        dailyBudget: {
          todayRemaining: -12,
          todayTarget: 500,
          todaySpent: 512,
          daysRemaining: 5,
          cycleRemaining: 2500,
        },
      });

      expect(res.text).not.toContain("Переліміт за сьогодні");
      expect(res.text).toContain("Враховано в бюджеті за");
    });
  });

  describe("Telegram delivery retries & HTML fallback", () => {
    it("повторює sendTelegramMessage при 500/429 і успішно доставляє", async () => {
      const fetchSpy = vi
        .spyOn(global, "fetch")
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          text: async () => "Internal Server Error",
        } as unknown as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true }),
        } as unknown as Response);

      const ok = await sendTelegramMessage("<b>Тест</b>");
      expect(ok).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("editTelegramMessageText виконує plain-text fallback при can't parse entities", async () => {
      const fetchSpy = vi
        .spyOn(global, "fetch")
        .mockResolvedValueOnce({
          ok: false,
          status: 400,
          text: async () =>
            JSON.stringify({
              ok: false,
              description: "Bad Request: can't parse entities",
            }),
        } as unknown as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true }),
        } as unknown as Response);

      const ok = await editTelegramMessageText(
        280769950,
        10,
        "<b>Некоректний <тег</b>"
      );
      expect(ok).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe("handlePendingActionCallback security & attach flow", () => {
    it("блокує підміну txId поза candidateTxIds", async () => {
      vi.spyOn(global, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true }),
      } as unknown as Response);

      const mockSupabase = {
        rpc: vi.fn().mockResolvedValue({
          data: [
            {
              id: 77,
              chat_id: "280769950",
              action_type: "attach_receipt",
              status: "consumed",
              payload: {
                receipt: {
                  fileName: "pethouse.pdf",
                  fileSize: 1024,
                  mimeType: "application/pdf",
                  storagePath: "2026/12/uuid.pdf",
                  hasContent: true,
                  attachedAt: "2026-12-23T18:10:00.000Z",
                },
                candidateTxIds: [3085],
                newTransactionDraft: {
                  amount: 4763,
                  currency: "UAH",
                  merchant: "PetHouse",
                  category: "Улюбленці",
                  type: "expense",
                  date: "2026-12-22T17:23:00.000Z",
                  fileName: "pethouse.pdf",
                  sourceType: "document_receipt",
                },
              },
            },
          ],
          error: null,
        }),
        from: vi.fn(),
      };

      const res = await handlePendingActionCallback(
        "cbq_1",
        280769950,
        55,
        "tg_pa:77:pick:99999",
        mockSupabase as unknown as Parameters<
          typeof handlePendingActionCallback
        >[4]
      );

      expect(res).toBe(false);
      expect(mockSupabase.from).not.toHaveBeenCalled();
    });

    it("видаляє тимчасовий файл зі Storage при натисканні cancel", async () => {
      vi.spyOn(global, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true }),
      } as unknown as Response);

      const removeMock = vi.fn().mockResolvedValue({ error: null });
      const mockSupabase = {
        rpc: vi.fn().mockResolvedValue({
          data: [
            {
              id: 88,
              chat_id: "280769950",
              action_type: "attach_receipt",
              status: "cancelled",
              payload: {
                receipt: {
                  fileName: "pethouse.pdf",
                  fileSize: 1024,
                  mimeType: "application/pdf",
                  storagePath: "2026/12/temp-cancel.pdf",
                  hasContent: true,
                  attachedAt: "2026-12-23T18:10:00.000Z",
                },
                candidateTxIds: [3085],
              },
            },
          ],
          error: null,
        }),
        storage: {
          from: vi.fn().mockReturnValue({ remove: removeMock }),
        },
        from: vi.fn(),
      };

      const res = await handlePendingActionCallback(
        "cbq_2",
        280769950,
        56,
        "tg_pa:88:cancel",
        mockSupabase as unknown as Parameters<
          typeof handlePendingActionCallback
        >[4]
      );

      expect(res).toBe(true);
      expect(removeMock).toHaveBeenCalledWith(["2026/12/temp-cancel.pdf"]);
    });
  });

  describe("handleDocumentReceipt end-to-end attachment", () => {
    it("прикріплює PDF з підписом 'прикріпи це до вчорашньої транзакці Pethouse' до існуючої транзакції без створення дубля", async () => {
      vi.resetModules();

      const existingTx = {
        id: 3085,
        amount: 4763,
        currency: "UAH",
        merchant_raw: "PetHouse",
        category_name: "Улюбленці",
        source: "monobank",
        type: "expense",
        created_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        tags: [],
        metadata: {
          comment: "Дряпка murmur",
          note: "Дряпка murmur",
        },
      };

      const sendMock = vi.fn().mockResolvedValue(true);
      const recordMock = vi.fn();
      const updatedSingleMock = vi.fn().mockResolvedValue({
        data: {
          ...existingTx,
          metadata: {
            ...existingTx.metadata,
            receipt: {
              fileName: "xBR-JRV8CIg.pdf",
              storagePath: "2026/12/pethouse.pdf",
              hasContent: true,
            },
          },
        },
        error: null,
      });

      const selectChainForSearch = {
        select: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [existingTx], error: null }),
      };

      const selectChainForAttach = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        maybeSingle: vi
          .fn()
          .mockResolvedValue({ data: existingTx, error: null }),
      };

      const updateChainForAttach = {
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: updatedSingleMock,
      };

      let callIdx = 0;
      const supabaseMock = {
        from: vi.fn().mockImplementation(() => {
          callIdx += 1;
          if (callIdx === 1) return selectChainForSearch;
          if (callIdx === 2) return selectChainForAttach;
          return updateChainForAttach;
        }),
      };

      vi.doMock("@/lib/telegram", () => ({
        sendTelegramMessage: sendMock,
        sendTelegramChatAction: vi.fn().mockResolvedValue(true),
        getTelegramFile: vi.fn().mockResolvedValue({
          buffer: Buffer.from("%PDF-1.7\nPetHouse receipt"),
          filePath: "documents/file_1.pdf",
          fileName: "xBR-JRV8CIg.pdf",
        }),
      }));

      vi.doMock("@/lib/receipt-storage", () => ({
        uploadReceiptToStorage: vi
          .fn()
          .mockResolvedValue("2026/12/pethouse.pdf"),
      }));

      vi.doMock("@/lib/telegram-bot", () => ({
        parseMultimodalReceipt: vi.fn().mockResolvedValue({
          amount: 4763,
          currency: "UAH",
          merchant: "ТОВ УКРЗООГРУП",
          suggested_category: "Улюбленці",
          type: "expense",
          date: existingTx.created_at,
        }),
        applyMerchantRules: vi.fn().mockResolvedValue({
          merchant: "ТОВ УКРЗООГРУП",
          category: "Улюбленці",
        }),
        recordTelegramTransaction: recordMock,
        formatTransactionConfirmation: vi.fn(),
        formatKyivDateTime: vi.fn().mockReturnValue("22.12.2026 19:23"),
      }));

      const { handleDocumentReceipt } =
        await import("@/app/api/webhooks/telegram/handlers/receipt-handler");

      await handleDocumentReceipt(
        {
          message_id: 777,
          chat: { id: 280769950 },
          caption: "прикріпи це до вчорашньої транзакці Pethouse",
          document: {
            file_id: "doc_pethouse",
            file_name: "xBR-JRV8CIg.pdf",
            mime_type: "application/pdf",
          },
        },
        supabaseMock as unknown as Parameters<typeof handleDocumentReceipt>[1]
      );

      expect(recordMock).not.toHaveBeenCalled();
      expect(updateChainForAttach.update).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            comment: "Дряпка murmur",
            note: "Дряпка murmur",
            receipt: expect.objectContaining({
              storagePath: "2026/12/pethouse.pdf",
            }),
          }),
        })
      );
      expect(sendMock).toHaveBeenCalledWith(
        expect.stringContaining("Чек прикріплено до існуючої транзакції"),
        undefined
      );
    });

    it("створює pending action з кнопками при автоматичному антидублі без підпису", async () => {
      vi.resetModules();

      const existingTx = {
        id: 4090,
        amount: 648,
        currency: "UAH",
        merchant_raw: "Rozetka",
        category_name: "Улюбленці",
        source: "monobank",
        type: "expense",
        created_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        tags: [],
        metadata: {},
      };

      const sendMock = vi.fn().mockResolvedValue(true);
      const recordMock = vi.fn();
      const insertPendingSpy = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: 912 }, error: null }),
        }),
      });

      const selectChainForSearch = {
        select: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [existingTx], error: null }),
      };

      const supabaseMock = {
        from: vi.fn().mockImplementation((table: string) => {
          if (table === "telegram_pending_actions") {
            return { insert: insertPendingSpy };
          }
          return selectChainForSearch;
        }),
      };

      vi.doMock("@/lib/telegram", () => ({
        sendTelegramMessage: sendMock,
        sendTelegramChatAction: vi.fn().mockResolvedValue(true),
        getTelegramFile: vi.fn().mockResolvedValue({
          buffer: Buffer.from("%PDF-1.7\nRozetka"),
          filePath: "documents/rozetka.pdf",
          fileName: "rozetka.pdf",
        }),
      }));

      vi.doMock("@/lib/receipt-storage", () => ({
        uploadReceiptToStorage: vi
          .fn()
          .mockResolvedValue("2026/12/rozetka.pdf"),
      }));

      vi.doMock("@/lib/telegram-bot", () => ({
        parseMultimodalReceipt: vi.fn().mockResolvedValue({
          amount: 648,
          currency: "UAH",
          merchant: "Rozetka",
          suggested_category: "Улюбленці",
          type: "expense",
          date: existingTx.created_at,
        }),
        applyMerchantRules: vi.fn().mockResolvedValue({
          merchant: "Rozetka",
          category: "Улюбленці",
        }),
        recordTelegramTransaction: recordMock,
        formatTransactionConfirmation: vi.fn(),
        formatKyivDateTime: vi.fn().mockReturnValue("23.12.2026 14:48"),
      }));

      const { handleDocumentReceipt } =
        await import("@/app/api/webhooks/telegram/handlers/receipt-handler");

      await handleDocumentReceipt(
        {
          message_id: 778,
          chat: { id: 280769950 },
          document: {
            file_id: "doc_rozetka",
            file_name: "rozetka.pdf",
            mime_type: "application/pdf",
          },
        },
        supabaseMock as unknown as Parameters<typeof handleDocumentReceipt>[1]
      );

      expect(recordMock).not.toHaveBeenCalled();
      expect(insertPendingSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          action_type: "attach_receipt",
          chat_id: "280769950",
        })
      );
      expect(sendMock).toHaveBeenCalledWith(
        expect.stringContaining("Можливий дубль транзакції"),
        expect.objectContaining({
          inline_keyboard: expect.arrayContaining([
            [
              expect.objectContaining({
                callback_data: "tg_pa:912:pick:4090",
              }),
            ],
            [
              expect.objectContaining({ callback_data: "tg_pa:912:new" }),
              expect.objectContaining({ callback_data: "tg_pa:912:cancel" }),
            ],
          ]),
        })
      );
    });
  });
});
