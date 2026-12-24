import { describe, it, expect, vi, beforeEach } from "vitest";
import { transactionUpdateSchema } from "@/lib/validations";
import {
  updateTransactionRecord,
  TransactionConflictError,
} from "@/app/api/transactions/mutations";
import {
  applyReimbursementOffset,
  revertReimbursementOffset,
  ReimbursementError,
} from "@/lib/transactions/reimbursement";

describe("Phase 2: Amount Editing Invariants & Reimbursement Offset", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("transactionUpdateSchema", () => {
    it("дозволяє валідне додатне amount і відхиляє <= 0 або > 10_000_000", () => {
      expect(
        transactionUpdateSchema.safeParse({ id: 1, amount: 350 }).success
      ).toBe(true);
      expect(
        transactionUpdateSchema.safeParse({ id: 1, amount: 0 }).success
      ).toBe(false);
      expect(
        transactionUpdateSchema.safeParse({ id: 1, amount: -50 }).success
      ).toBe(false);
      expect(
        transactionUpdateSchema.safeParse({ id: 1, amount: 15_000_000 }).success
      ).toBe(false);
    });
  });

  describe("updateTransactionRecord invariants", () => {
    it("блокує 409 Conflict при спробі змінити суму розділеної транзакції або спліта", async () => {
      const mockSupabase = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              amount: 1000,
              currency: "UAH",
              type: "expense",
              tags: ["розділена"],
              parent_transaction_id: null,
              exclude_from_budget: true,
              metadata: {},
            },
            error: null,
          }),
        }),
      };

      await expect(
        updateTransactionRecord(
          mockSupabase as unknown as Parameters<
            typeof updateTransactionRecord
          >[0],
          { id: 100, amount: 800 }
        )
      ).rejects.toBeInstanceOf(TransactionConflictError);
    });

    it("автоматично перераховує amortization.monthly_amount при зміні суми", async () => {
      const updateSpy = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          select: vi.fn().mockResolvedValue({
            data: [
              {
                id: 200,
                amount: 3000,
                metadata: { amortization: { months: 3, monthly_amount: 1000 } },
              },
            ],
            error: null,
          }),
        }),
      });

      const selectChain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: {
            amount: 6000,
            currency: "UAH",
            type: "expense",
            tags: [],
            parent_transaction_id: null,
            exclude_from_budget: false,
            metadata: {
              amortization: { months: 3, monthly_amount: 2000 },
            },
          },
          error: null,
        }),
      };

      const roundupLookupChain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockResolvedValue({ data: [], error: null }),
      };

      let call = 0;
      const mockSupabase = {
        from: vi.fn().mockImplementation(() => {
          call += 1;
          if (call === 1) return selectChain;
          if (call === 2) return { update: updateSpy };
          return roundupLookupChain;
        }),
      };

      await updateTransactionRecord(
        mockSupabase as unknown as Parameters<
          typeof updateTransactionRecord
        >[0],
        { id: 200, amount: 3000 }
      );

      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 3000,
          metadata: expect.objectContaining({
            amortization: expect.objectContaining({
              months: 3,
              monthly_amount: 1000,
            }),
          }),
        })
      );
    });
  });

  describe("applyReimbursementOffset & revertReimbursementOffset", () => {
    it("застосовує взаємозалік Red Monkey (-700) + повернення (+350) і коректно скасовує його", async () => {
      const expenseTx = {
        id: 10,
        amount: 700,
        currency: "UAH",
        merchant_raw: "Red Monkey",
        category_name: "Кафе та ресторани",
        type: "expense" as const,
        exclude_from_budget: false,
        tags: [],
        metadata: {},
      };
      const incomeTx = {
        id: 11,
        amount: 350,
        currency: "UAH",
        merchant_raw: "Від: Ксенія Зібницька",
        category_name: "Інше",
        type: "income" as const,
        exclude_from_budget: false,
        tags: [],
        metadata: {},
      };

      const expUpdatePayloads: Record<string, unknown>[] = [];
      const incUpdatePayloads: Record<string, unknown>[] = [];

      const makeSelectSingle = (row: unknown) => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
      });

      const makeUpdateSingle = (
        capture: Record<string, unknown>[],
        baseRow: Record<string, unknown>
      ) => ({
        update: vi
          .fn()
          .mockImplementation((payload: Record<string, unknown>) => {
            capture.push(payload);
            return {
              eq: vi.fn().mockReturnThis(),
              is: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: { ...baseRow, ...payload },
                error: null,
              }),
            };
          }),
      });

      let step = 0;
      const supabaseApply = {
        from: vi.fn().mockImplementation(() => {
          step += 1;
          if (step === 1) return makeSelectSingle(expenseTx);
          if (step === 2) return makeSelectSingle(incomeTx);
          if (step === 3) return makeUpdateSingle(expUpdatePayloads, expenseTx);
          return makeUpdateSingle(incUpdatePayloads, incomeTx);
        }),
      };

      const applied = await applyReimbursementOffset(
        supabaseApply as unknown as Parameters<
          typeof applyReimbursementOffset
        >[0],
        { expenseTxId: 10, incomeTxId: 11 }
      );

      expect(applied.offsetAmount).toBe(350);
      expect(expUpdatePayloads[0].amount).toBe(350);
      expect(expUpdatePayloads[0].tags).toContain("частково_компенсовано");
      expect(
        (
          expUpdatePayloads[0].metadata as {
            reimbursement?: { original_amount: number };
          }
        ).reimbursement?.original_amount
      ).toBe(700);

      expect(incUpdatePayloads[0].exclude_from_budget).toBe(true);
      expect(incUpdatePayloads[0].tags).toContain("компенсація");
      expect(
        (
          incUpdatePayloads[0].metadata as {
            reimbursement_for?: { expense_tx_id: number };
          }
        ).reimbursement_for?.expense_tx_id
      ).toBe(10);

      // Тепер скасовуємо компенсацію
      const updatedExp = applied.expense;
      const updatedInc = applied.income;
      const revertExpPayloads: Record<string, unknown>[] = [];
      const revertIncPayloads: Record<string, unknown>[] = [];

      let revStep = 0;
      const supabaseRevert = {
        from: vi.fn().mockImplementation(() => {
          revStep += 1;
          if (revStep === 1) return makeSelectSingle(updatedExp);
          if (revStep === 2) {
            return {
              update: vi
                .fn()
                .mockImplementation((payload: Record<string, unknown>) => {
                  revertExpPayloads.push(payload);
                  return {
                    eq: vi.fn().mockReturnThis(),
                    select: vi.fn().mockReturnThis(),
                    single: vi.fn().mockResolvedValue({
                      data: { ...updatedExp, ...payload },
                      error: null,
                    }),
                  };
                }),
            };
          }
          if (revStep === 3) return makeSelectSingle(updatedInc);
          return {
            update: vi
              .fn()
              .mockImplementation((payload: Record<string, unknown>) => {
                revertIncPayloads.push(payload);
                return {
                  eq: vi.fn().mockResolvedValue({ error: null }),
                };
              }),
          };
        }),
      };

      const reverted = await revertReimbursementOffset(
        supabaseRevert as unknown as Parameters<
          typeof revertReimbursementOffset
        >[0],
        10
      );

      expect(reverted.revertedIncomeIds).toEqual([11]);
      expect(revertExpPayloads[0].amount).toBe(700);
      expect(revertIncPayloads[0].exclude_from_budget).toBe(false);
    });

    it("відхиляє 409, якщо вхідний переказ уже прив'язаний до іншої витрати", async () => {
      const makeSelect = (row: unknown) => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
      });

      let step = 0;
      const supabaseMock = {
        from: vi.fn().mockImplementation(() => {
          step += 1;
          if (step === 1) {
            return makeSelect({
              id: 10,
              amount: 700,
              type: "expense",
              tags: [],
              metadata: {},
            });
          }
          return makeSelect({
            id: 11,
            amount: 350,
            type: "income",
            tags: ["компенсація"],
            metadata: {
              reimbursement_for: {
                expense_tx_id: 99,
                offset_amount: 350,
                applied_at: "2026-12-23T19:00:00Z",
              },
            },
          });
        }),
      };

      await expect(
        applyReimbursementOffset(
          supabaseMock as unknown as Parameters<
            typeof applyReimbursementOffset
          >[0],
          { expenseTxId: 10, incomeTxId: 11 }
        )
      ).rejects.toBeInstanceOf(ReimbursementError);
    });
  });
});
