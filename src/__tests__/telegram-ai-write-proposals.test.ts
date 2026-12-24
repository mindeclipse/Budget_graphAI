import { describe, it, expect, vi, beforeEach } from "vitest";
import { AI_TOOL_DECLARATIONS } from "@/lib/ai-tools/declarations";
import { isFinancialInquiry } from "@/lib/bot/parsers/inquiries";
import {
  executeTelegramProposalTool,
  TELEGRAM_PROPOSAL_TOOL_NAMES,
} from "@/lib/ai-tools/telegram-write-proposals";
import { handlePendingActionCallback } from "@/lib/bot/callbacks/pending-actions";

describe("Phase 3: Telegram AI Two-Phase Write Proposals", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.TELEGRAM_BOT_TOKEN = "test_bot_token";
    process.env.TELEGRAM_CHAT_ID = "280769950";
  });

  describe("Web AI vs Telegram AI isolation", () => {
    it("AI_TOOL_DECLARATIONS залишається суворо 8 read-only інструментів", () => {
      expect(AI_TOOL_DECLARATIONS).toHaveLength(8);
      const names = AI_TOOL_DECLARATIONS.map((d) => d.name);
      expect(names).not.toContain(
        TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_REIMBURSEMENT
      );
      expect(names).not.toContain(TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_EDIT);
      expect(names).not.toContain(TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_DELETE);
    });
  });

  describe("isFinancialInquiry routing for edit/reimbursement requests", () => {
    it("спрямовує запит про компенсацію/редагування в AI навіть без знака питання", () => {
      expect(
        isFinancialInquiry(
          "я сьогодні витратив 700 в Red Monkey, справжня витрата 350, подруга повернула половину. Відредагуй суму"
        )
      ).toBe(true);
      expect(
        isFinancialInquiry("виправ суму Red Monkey на 350")
      ).toBe(true);
      expect(
        isFinancialInquiry("видали транзакцію Сільпо 500")
      ).toBe(true);
    });
  });

  describe("executeTelegramProposalTool", () => {
    it("propose_reimbursement_offset створює pending action і НЕ змінює transactions напряму", async () => {
      const insertPendingSpy = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: 501 }, error: null }),
        }),
      });
      const updateTransactionsSpy = vi.fn();

      const makeTxSelect = (row: unknown) => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
      });

      let txCall = 0;
      const supabaseMock = {
        from: vi.fn().mockImplementation((table: string) => {
          if (table === "telegram_pending_actions") {
            return { insert: insertPendingSpy };
          }
          txCall += 1;
          if (txCall === 1) {
            return makeTxSelect({
              id: 10,
              amount: 700,
              type: "expense",
              merchant_raw: "Red Monkey",
              category_name: "Кафе та ресторани",
              tags: [],
              metadata: {},
            });
          }
          return makeTxSelect({
            id: 11,
            amount: 350,
            type: "income",
            merchant_raw: "Від: Ксенія Зібницька",
            category_name: "Інше",
            tags: [],
            metadata: {},
          });
        }),
      };

      const res = await executeTelegramProposalTool(
        TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_REIMBURSEMENT,
        {
          expenseTransactionId: 10,
          incomeTransactionId: 11,
          reason: "Повернення половини рахунку за рамен",
        },
        supabaseMock,
        280769950
      );

      expect(res.pendingActionId).toBe(501);
      expect(res.result.status).toBe("pending_user_confirmation");
      expect(updateTransactionsSpy).not.toHaveBeenCalled();
      expect(insertPendingSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          chat_id: "280769950",
          action_type: "ai_reimbursement_offset",
          status: "pending",
        })
      );
    });

    it("propose_transaction_edit відхиляє невалідну категорію та суму на спліт-транзакції", async () => {
      const supabaseMock = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          is: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 20,
              amount: 500,
              type: "expense",
              merchant_raw: "Сільпо",
              category_name: "Продукти",
              tags: ["розділена"],
              parent_transaction_id: null,
            },
            error: null,
          }),
        }),
      };

      const invalidCat = await executeTelegramProposalTool(
        TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_EDIT,
        { transactionId: 20, categoryName: "НеіснуючаКатегорія" },
        supabaseMock,
        280769950
      );
      expect(invalidCat.result.error).toBeDefined();
      expect(invalidCat.pendingActionId).toBeUndefined();

      const splitEdit = await executeTelegramProposalTool(
        TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_EDIT,
        { transactionId: 20, amount: 400 },
        supabaseMock,
        280769950
      );
      expect(splitEdit.result.error).toContain("спліт");
      expect(splitEdit.pendingActionId).toBeUndefined();
    });
  });

  describe("handlePendingActionCallback confirm for AI reimbursement", () => {
    it("застосовує взаємозалік при натисканні ✅ Підтвердити зміни", async () => {
      vi.spyOn(global, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true }),
      } as unknown as Response);

      const expTx = {
        id: 10,
        amount: 700,
        currency: "UAH",
        merchant_raw: "Red Monkey",
        category_name: "Кафе та ресторани",
        type: "expense",
        exclude_from_budget: false,
        tags: [],
        metadata: {},
      };
      const incTx = {
        id: 11,
        amount: 350,
        currency: "UAH",
        merchant_raw: "Від: Ксенія Зібницька",
        category_name: "Інше",
        type: "income",
        exclude_from_budget: false,
        tags: [],
        metadata: {},
      };

      const makeSelect = (row: unknown) => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
      });

      const expUpdate = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: { ...expTx, amount: 350 },
          error: null,
        }),
      });
      const incUpdate = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: { ...incTx, exclude_from_budget: true },
          error: null,
        }),
      });

      let step = 0;
      const mockSupabase = {
        rpc: vi.fn().mockResolvedValue({
          data: [
            {
              id: 501,
              chat_id: "280769950",
              action_type: "ai_reimbursement_offset",
              status: "consumed",
              payload: {
                expenseTxId: 10,
                incomeTxId: 11,
                offsetAmount: 350,
                beforeSnapshot: {
                  expenseMerchant: "Red Monkey",
                  expenseAmount: 700,
                  incomeMerchant: "Від: Ксенія Зібницька",
                  incomeAmount: 350,
                },
              },
            },
          ],
          error: null,
        }),
        from: vi.fn().mockImplementation(() => {
          step += 1;
          if (step === 1) return makeSelect(expTx);
          if (step === 2) return makeSelect(incTx);
          if (step === 3) return { update: expUpdate };
          return { update: incUpdate };
        }),
      };

      const res = await handlePendingActionCallback(
        "cbq_confirm_1",
        280769950,
        99,
        "tg_pa:501:confirm",
        mockSupabase as unknown as Parameters<
          typeof handlePendingActionCallback
        >[4]
      );

      expect(res).toBe(true);
      expect(expUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 350 })
      );
      expect(incUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ exclude_from_budget: true })
      );
    });
  });
});
