import { FunctionDeclaration, Type } from "@google/genai";
import { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { CATEGORIES, CategoryType } from "@/constants/categories";
import { sanitizePromptText } from "@/lib/ai-context/sanitize";
import { createTelegramPendingAction } from "@/lib/bot/pending-actions";
import { Transaction } from "@/types/finance";

export const TELEGRAM_PROPOSAL_TOOL_NAMES = {
  PROPOSE_EDIT: "propose_transaction_edit",
  PROPOSE_REIMBURSEMENT: "propose_reimbursement_offset",
  PROPOSE_DELETE: "propose_transaction_delete",
} as const;

export const TELEGRAM_PROPOSAL_TOOL_LABELS: Record<string, string> = {
  [TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_EDIT]: "Підготовка редагування",
  [TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_REIMBURSEMENT]:
    "Підготовка взаємозаліку",
  [TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_DELETE]: "Підготовка видалення",
};

export const TELEGRAM_WRITE_PROPOSAL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_REIMBURSEMENT,
    description:
      "Створює безпечну пропозицію взаємозаліку (компенсації спільного чеку): зменшує суму витрати на суму повернення від друга і виключає вхідний переказ з бюджету (exclude_from_budget=true). НЕ змінює БД одразу — повертає ID пропозиції для підтвердження користувачем кнопкою. Перед викликом знайди точні ID обох транзакцій через search_transactions_history (type='all').",
    parameters: {
      type: Type.OBJECT,
      properties: {
        expenseTransactionId: {
          type: Type.INTEGER,
          description: "ID витрати, суму якої потрібно зменшити.",
        },
        incomeTransactionId: {
          type: Type.INTEGER,
          description: "ID вхідного переказу (повернення коштів від друга).",
        },
        offsetAmount: {
          type: Type.NUMBER,
          description:
            "Опціональна сума компенсації в ₴ (за замовчуванням береться сума вхідного переказу).",
        },
        reason: {
          type: Type.STRING,
          description: "Коротке пояснення причини для користувача.",
        },
      },
      required: ["expenseTransactionId", "incomeTransactionId"],
    },
  },
  {
    name: TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_EDIT,
    description:
      "Створює безпечну пропозицію редагування існуючої транзакції (сума, категорія, назва мерчанта, exclude_from_budget, теги або нотатка). НЕ змінює БД одразу — вимагає підтвердження користувачем кнопкою. Перед викликом знайди точний ID транзакції через search_transactions_history.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        transactionId: {
          type: Type.INTEGER,
          description: "ID транзакції для редагування.",
        },
        amount: {
          type: Type.NUMBER,
          description: "Нова сума в ₴ (> 0). Опціонально.",
        },
        categoryName: {
          type: Type.STRING,
          description: `Нова категорія зі списку: ${CATEGORIES.join(", ")}. Опціонально.`,
        },
        merchantRaw: {
          type: Type.STRING,
          description: "Нова назва мерчанта. Опціонально.",
        },
        excludeFromBudget: {
          type: Type.BOOLEAN,
          description:
            "Чи виключити транзакцію з розрахунків бюджету. Опціонально.",
        },
        note: {
          type: Type.STRING,
          description: "Новий коментар/нотатка до транзакції. Опціонально.",
        },
        reason: {
          type: Type.STRING,
          description: "Коротке пояснення причини зміни.",
        },
      },
      required: ["transactionId"],
    },
  },
  {
    name: TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_DELETE,
    description:
      "Створює безпечну пропозицію м'якого видалення (переміщення в кошик) транзакції. НЕ видаляє одразу — вимагає підтвердження користувачем кнопкою.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        transactionId: {
          type: Type.INTEGER,
          description: "ID транзакції для видалення в кошик.",
        },
        reason: {
          type: Type.STRING,
          description: "Причина видалення.",
        },
      },
      required: ["transactionId"],
    },
  },
];

const proposeReimbursementSchema = z.object({
  expenseTransactionId: z.coerce.number().int().positive(),
  incomeTransactionId: z.coerce.number().int().positive(),
  offsetAmount: z.coerce
    .number()
    .finite()
    .positive()
    .max(10_000_000)
    .optional(),
  reason: z.string().trim().max(240).optional(),
});

const proposeEditSchema = z.object({
  transactionId: z.coerce.number().int().positive(),
  amount: z.coerce.number().finite().positive().max(10_000_000).optional(),
  categoryName: z
    .string()
    .trim()
    .refine((v) => (CATEGORIES as readonly string[]).includes(v), {
      message: "Неприпустима категорія",
    })
    .optional(),
  merchantRaw: z.string().trim().min(1).max(200).optional(),
  excludeFromBudget: z.boolean().optional(),
  note: z.string().trim().max(300).optional(),
  reason: z.string().trim().max(240).optional(),
});

const proposeDeleteSchema = z.object({
  transactionId: z.coerce.number().int().positive(),
  reason: z.string().trim().max(240).optional(),
});

export interface AiEditPendingPayload {
  transactionId: number;
  patch: {
    amount?: number;
    category_name?: CategoryType;
    merchant_raw?: string;
    exclude_from_budget?: boolean;
    note?: string;
  };
  beforeSnapshot: {
    amount: number;
    category_name: string;
    merchant_raw: string;
    exclude_from_budget: boolean;
  };
  reason?: string;
}

export interface AiReimbursementPendingPayload {
  expenseTxId: number;
  incomeTxId: number;
  offsetAmount: number;
  beforeSnapshot: {
    expenseMerchant: string;
    expenseAmount: number;
    incomeMerchant: string;
    incomeAmount: number;
  };
  reason?: string;
}

export interface AiDeletePendingPayload {
  transactionId: number;
  beforeSnapshot: {
    amount: number;
    category_name: string;
    merchant_raw: string;
    type: string;
  };
  reason?: string;
}

function isSplitTx(
  tx: Pick<Transaction, "tags" | "parent_transaction_id">
): boolean {
  const tags = Array.isArray(tx.tags) ? tx.tags : [];
  return (
    tags.includes("розділена") ||
    (tx.parent_transaction_id != null && tags.includes("спліт"))
  );
}

/**
 * Безпечний виконавець proposal-інструментів для Telegram AI.
 * Ніколи не змінює таблицю `transactions` — лише валідує та створює `telegram_pending_actions`.
 */
export async function executeTelegramProposalTool(
  toolName: string,
  args: Record<string, unknown>,
  supabase: Pick<SupabaseClient, "from">,
  chatId: string | number
): Promise<{ result: Record<string, unknown>; pendingActionId?: number }> {
  if (toolName === TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_REIMBURSEMENT) {
    const parsed = proposeReimbursementSchema.safeParse(args);
    if (!parsed.success) {
      return { result: { error: "Некоректні параметри для взаємозаліку" } };
    }

    const { expenseTransactionId, incomeTransactionId, offsetAmount, reason } =
      parsed.data;
    if (expenseTransactionId === incomeTransactionId) {
      return { result: { error: "ID витрати та доходу не можуть збігатися" } };
    }

    const [expRes, incRes] = await Promise.all([
      supabase
        .from("transactions")
        .select("*")
        .eq("id", expenseTransactionId)
        .is("deleted_at", null)
        .maybeSingle(),
      supabase
        .from("transactions")
        .select("*")
        .eq("id", incomeTransactionId)
        .is("deleted_at", null)
        .maybeSingle(),
    ]);

    const expTx = expRes.data as Transaction | null;
    const incTx = incRes.data as Transaction | null;
    if (!expTx || !incTx) {
      return {
        result: { error: "Одну або обидві транзакції не знайдено в БД" },
      };
    }
    if (expTx.type !== "expense" || incTx.type !== "income") {
      return {
        result: {
          error:
            "Для компенсації потрібні одна витрата (expense) та один вхідний переказ (income)",
        },
      };
    }
    if (isSplitTx(expTx) || isSplitTx(incTx)) {
      return {
        result: {
          error: "Неможливо застосувати компенсацію до спліт-транзакцій",
        },
      };
    }
    if (incTx.metadata?.reimbursement_for) {
      return {
        result: {
          error: "Цей вхідний переказ уже використано як компенсацію",
        },
      };
    }

    const expAmount = Number(expTx.amount || 0);
    const effectiveOffset =
      offsetAmount ?? Math.round(Number(incTx.amount || 0) * 100) / 100;
    if (effectiveOffset <= 0 || effectiveOffset >= expAmount) {
      return {
        result: {
          error: `Сума компенсації (${effectiveOffset} ₴) має бути > 0 і меншою за витрату (${expAmount} ₴)`,
        },
      };
    }

    const payload: AiReimbursementPendingPayload = {
      expenseTxId: expTx.id,
      incomeTxId: incTx.id,
      offsetAmount: effectiveOffset,
      beforeSnapshot: {
        expenseMerchant: sanitizePromptText(expTx.merchant_raw, 60),
        expenseAmount: expAmount,
        incomeMerchant: sanitizePromptText(incTx.merchant_raw, 60),
        incomeAmount: Number(incTx.amount || 0),
      },
      reason: reason ? sanitizePromptText(reason, 200) : undefined,
    };

    const actionId = await createTelegramPendingAction(supabase, {
      chatId,
      actionType: "ai_reimbursement_offset",
      payload: payload as unknown as Record<string, unknown>,
    });

    if (!actionId) {
      return {
        result: { error: "Не вдалося створити чернетку підтвердження" },
      };
    }

    const newExpenseAmount =
      Math.round((expAmount - effectiveOffset) * 100) / 100;
    return {
      pendingActionId: actionId,
      result: {
        status: "pending_user_confirmation",
        pendingActionId: actionId,
        summary: `Зменшити "${payload.beforeSnapshot.expenseMerchant}" з ${expAmount} ₴ до ${newExpenseAmount} ₴ та виключити "${payload.beforeSnapshot.incomeMerchant}" (+${payload.beforeSnapshot.incomeAmount} ₴) з бюджету.`,
      },
    };
  }

  if (toolName === TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_EDIT) {
    const parsed = proposeEditSchema.safeParse(args);
    if (!parsed.success) {
      return { result: { error: "Некоректні параметри редагування" } };
    }

    const {
      transactionId,
      amount,
      categoryName,
      merchantRaw,
      excludeFromBudget,
      note,
      reason,
    } = parsed.data;

    if (
      amount === undefined &&
      categoryName === undefined &&
      merchantRaw === undefined &&
      excludeFromBudget === undefined &&
      note === undefined
    ) {
      return { result: { error: "Не вказано жодного поля для зміни" } };
    }

    const { data: txData } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", transactionId)
      .is("deleted_at", null)
      .maybeSingle();

    const tx = txData as Transaction | null;
    if (!tx) {
      return { result: { error: "Транзакцію не знайдено в БД" } };
    }
    if (amount !== undefined && isSplitTx(tx)) {
      return {
        result: {
          error: "Неможливо змінити суму розділеної (спліт) транзакції",
        },
      };
    }

    const payload: AiEditPendingPayload = {
      transactionId: tx.id,
      patch: {
        ...(amount !== undefined ? { amount } : {}),
        ...(categoryName !== undefined
          ? { category_name: categoryName as CategoryType }
          : {}),
        ...(merchantRaw !== undefined
          ? { merchant_raw: sanitizePromptText(merchantRaw, 150) }
          : {}),
        ...(excludeFromBudget !== undefined
          ? { exclude_from_budget: excludeFromBudget }
          : {}),
        ...(note !== undefined ? { note: sanitizePromptText(note, 250) } : {}),
      },
      beforeSnapshot: {
        amount: Number(tx.amount || 0),
        category_name: tx.category_name,
        merchant_raw: sanitizePromptText(tx.merchant_raw, 60),
        exclude_from_budget: Boolean(tx.exclude_from_budget),
      },
      reason: reason ? sanitizePromptText(reason, 200) : undefined,
    };

    const actionId = await createTelegramPendingAction(supabase, {
      chatId,
      actionType: "ai_edit_transaction",
      payload: payload as unknown as Record<string, unknown>,
    });

    if (!actionId) {
      return {
        result: { error: "Не вдалося створити чернетку підтвердження" },
      };
    }

    return {
      pendingActionId: actionId,
      result: {
        status: "pending_user_confirmation",
        pendingActionId: actionId,
        before: payload.beforeSnapshot,
        proposedPatch: payload.patch,
      },
    };
  }

  if (toolName === TELEGRAM_PROPOSAL_TOOL_NAMES.PROPOSE_DELETE) {
    const parsed = proposeDeleteSchema.safeParse(args);
    if (!parsed.success) {
      return { result: { error: "Некоректний ID транзакції" } };
    }

    const { data: txData } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", parsed.data.transactionId)
      .is("deleted_at", null)
      .maybeSingle();

    const tx = txData as Transaction | null;
    if (!tx) {
      return { result: { error: "Транзакцію не знайдено в БД" } };
    }

    const payload: AiDeletePendingPayload = {
      transactionId: tx.id,
      beforeSnapshot: {
        amount: Number(tx.amount || 0),
        category_name: tx.category_name,
        merchant_raw: sanitizePromptText(tx.merchant_raw, 60),
        type: tx.type,
      },
      reason: parsed.data.reason
        ? sanitizePromptText(parsed.data.reason, 200)
        : undefined,
    };

    const actionId = await createTelegramPendingAction(supabase, {
      chatId,
      actionType: "ai_soft_delete_transaction",
      payload: payload as unknown as Record<string, unknown>,
    });

    if (!actionId) {
      return {
        result: { error: "Не вдалося створити чернетку підтвердження" },
      };
    }

    return {
      pendingActionId: actionId,
      result: {
        status: "pending_user_confirmation",
        pendingActionId: actionId,
        target: payload.beforeSnapshot,
      },
    };
  }

  return { result: { error: `Unknown Telegram proposal tool: ${toolName}` } };
}
