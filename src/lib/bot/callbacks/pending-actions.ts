import { SupabaseClient } from "@supabase/supabase-js";
import {
  answerTelegramCallbackQuery,
  editTelegramMessageText,
  TelegramInlineKeyboardButton,
} from "@/lib/telegram";
import { escapeHtml } from "@/lib/security";
import { consumeTelegramPendingAction } from "@/lib/bot/pending-actions";
import { attachReceiptToTransaction } from "@/lib/bot/receipt-matcher";
import { deleteReceiptFromStorage } from "@/lib/receipt-storage";
import { recordTelegramTransaction } from "@/lib/bot/db";
import {
  formatTransactionConfirmation,
  formatKyivDateTime,
} from "@/lib/bot/formatters";
import { CategoryType } from "@/constants/categories";
import { ParsedTelegramReceiptItem } from "@/lib/bot/types";
import { TransactionReceiptMetadata } from "@/types/finance";
import {
  applyReimbursementOffset,
  ReimbursementError,
} from "@/lib/transactions/reimbursement";
import {
  updateTransactionRecord,
  deleteTransactionRecord,
  TransactionConflictError,
} from "@/app/api/transactions/mutations";
import {
  AiDeletePendingPayload,
  AiEditPendingPayload,
  AiReimbursementPendingPayload,
} from "@/lib/ai-tools/telegram-write-proposals";

export interface AttachReceiptPendingPayload {
  receipt: TransactionReceiptMetadata;
  receiptItems?: ParsedTelegramReceiptItem[];
  tags?: string[];
  comment?: string;
  externalId?: string;
  candidateTxIds: number[];
  newTransactionDraft: {
    amount: number;
    currency: string;
    merchant: string;
    category: CategoryType;
    type: "expense" | "income" | "investment";
    date: string;
    fileName: string;
    sourceType: "photo_receipt" | "document_receipt";
  };
}

/**
 * Обробник callback_query для двофазних підтверджень `tg_pa:<actionId>:<choice>[:<arg>]`
 */
export async function handlePendingActionCallback(
  queryId: string,
  chatId: number,
  messageId: number,
  data: string,
  supabaseAdmin: SupabaseClient
): Promise<boolean> {
  const parts = data.split(":");
  if (parts.length < 3 || !/^\d+$/.test(parts[1])) {
    await answerTelegramCallbackQuery(queryId, "Некоректний запит", true);
    return false;
  }

  const actionId = Number(parts[1]);
  const choice = parts[2];
  const arg = parts[3];

  if (!Number.isSafeInteger(actionId) || actionId <= 0) {
    await answerTelegramCallbackQuery(
      queryId,
      "Некоректний ідентифікатор",
      true
    );
    return false;
  }

  if (choice === "cancel") {
    const consumed =
      await consumeTelegramPendingAction<AttachReceiptPendingPayload>(
        supabaseAdmin,
        actionId,
        chatId,
        "cancelled"
      );

    if (!consumed) {
      await answerTelegramCallbackQuery(
        queryId,
        "Дію вже виконано або термін підтвердження минув",
        true
      );
      return false;
    }

    if (
      consumed.action_type === "attach_receipt" &&
      consumed.payload?.receipt?.storagePath
    ) {
      await deleteReceiptFromStorage(
        supabaseAdmin,
        consumed.payload.receipt.storagePath
      );
    }

    await editTelegramMessageText(
      chatId,
      messageId,
      "❌ <b>Дію скасовано.</b>"
    );
    await answerTelegramCallbackQuery(queryId, "Скасовано");
    return true;
  }

  const consumed =
    await consumeTelegramPendingAction<AttachReceiptPendingPayload>(
      supabaseAdmin,
      actionId,
      chatId,
      "consumed"
    );

  if (!consumed) {
    await answerTelegramCallbackQuery(
      queryId,
      "Дію вже виконано або термін підтвердження минув",
      true
    );
    return false;
  }

  if (consumed.action_type === "attach_receipt") {
    const payload = consumed.payload;

    if (choice === "pick") {
      const targetTxId = Number(arg);
      if (
        !Number.isSafeInteger(targetTxId) ||
        !Array.isArray(payload.candidateTxIds) ||
        !payload.candidateTxIds.includes(targetTxId)
      ) {
        await answerTelegramCallbackQuery(
          queryId,
          "Неприпустима транзакція для прикріплення",
          true
        );
        return false;
      }

      const updated = await attachReceiptToTransaction(
        supabaseAdmin,
        targetTxId,
        {
          receipt: payload.receipt,
          receiptItems: payload.receiptItems,
          tags: payload.tags,
        }
      );

      if (!updated) {
        await editTelegramMessageText(
          chatId,
          messageId,
          "⚠️ <b>Не вдалося прикріпити чек — транзакцію не знайдено або видалено.</b>"
        );
        await answerTelegramCallbackQuery(
          queryId,
          "Помилка прикріплення",
          true
        );
        return false;
      }

      const itemsCount = payload.receiptItems?.length || 0;
      const buttons: TelegramInlineKeyboardButton[][] = [];
      if (itemsCount > 1) {
        buttons.push([
          {
            text: `✂️ Split (${itemsCount})`,
            callback_data: `tg_split:${updated.id}`,
          },
        ]);
      }

      await editTelegramMessageText(
        chatId,
        messageId,
        [
          `📎 <b>Чек прикріплено до існуючої транзакції!</b>`,
          ``,
          `💳 <b>${escapeHtml(updated.merchant_raw)}</b>: <b>${Number(updated.amount).toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴</b>`,
          `📅 ${formatKyivDateTime(updated.created_at)}`,
          `📄 ${escapeHtml(payload.receipt.fileName)}`,
        ].join("\n"),
        buttons.length > 0 ? { inline_keyboard: buttons } : undefined
      );
      await answerTelegramCallbackQuery(queryId, "Чек прикріплено");
      return true;
    }

    if (choice === "new") {
      const draft = payload.newTransactionDraft;
      const { transaction, dailyBudget, roundupResult } =
        await recordTelegramTransaction(supabaseAdmin, {
          amount: draft.amount,
          currency: draft.currency,
          merchant: draft.merchant,
          category: draft.category,
          type: draft.type,
          date: draft.date,
          external_id: payload.externalId,
          tags:
            payload.tags && payload.tags.length > 0 ? payload.tags : undefined,
          metadata: {
            source_type: draft.sourceType,
            file_name: draft.fileName,
            receipt_items: payload.receiptItems || [],
            comment: payload.comment,
            note: payload.comment,
            receipt: payload.receipt,
          },
        });

      const confirmation = formatTransactionConfirmation({
        transaction,
        dailyBudget,
        roundupResult,
        itemsCount: payload.receiptItems?.length || 0,
      });

      await editTelegramMessageText(
        chatId,
        messageId,
        confirmation.text,
        confirmation.replyMarkup
      );
      await answerTelegramCallbackQuery(queryId, "Створено нову транзакцію");
      return true;
    }
  }

  if (choice === "confirm") {
    if (consumed.action_type === "ai_reimbursement_offset") {
      const payload =
        consumed.payload as unknown as AiReimbursementPendingPayload;
      try {
        const result = await applyReimbursementOffset(supabaseAdmin, {
          expenseTxId: payload.expenseTxId,
          incomeTxId: payload.incomeTxId,
          offsetAmount: payload.offsetAmount,
        });

        await editTelegramMessageText(
          chatId,
          messageId,
          [
            `✅ <b>Взаємозалік застосовано!</b>`,
            ``,
            `• <b>${escapeHtml(result.expense.merchant_raw)}</b>: ${payload.beforeSnapshot.expenseAmount.toFixed(2)} ₴ ➔ <b>${Number(result.expense.amount).toFixed(2)} ₴</b>`,
            `• <b>${escapeHtml(result.income.merchant_raw)}</b> (+${payload.beforeSnapshot.incomeAmount.toFixed(2)} ₴): приховано з розрахунків бюджету`,
          ].join("\n")
        );
        await answerTelegramCallbackQuery(queryId, "Взаємозалік застосовано");
        return true;
      } catch (err) {
        const msg =
          err instanceof ReimbursementError
            ? err.message
            : "Не вдалося застосувати взаємозалік";
        await editTelegramMessageText(
          chatId,
          messageId,
          `⚠️ <b>Помилка:</b> ${escapeHtml(msg)}`
        );
        await answerTelegramCallbackQuery(queryId, msg, true);
        return false;
      }
    }

    if (consumed.action_type === "ai_edit_transaction") {
      const payload = consumed.payload as unknown as AiEditPendingPayload;
      try {
        const updated = await updateTransactionRecord(supabaseAdmin, {
          id: payload.transactionId,
          amount: payload.patch.amount,
          category_name: payload.patch.category_name,
          merchant_raw: payload.patch.merchant_raw,
          exclude_from_budget: payload.patch.exclude_from_budget,
          ...(payload.patch.note !== undefined
            ? {
                metadata: {
                  comment: payload.patch.note,
                  note: payload.patch.note,
                  ai_edited_at: new Date().toISOString(),
                },
              }
            : {
                metadata: {
                  ai_edited_at: new Date().toISOString(),
                },
              }),
        });

        await editTelegramMessageText(
          chatId,
          messageId,
          [
            `✅ <b>Транзакцію оновлено!</b>`,
            ``,
            `💳 <b>${escapeHtml(updated?.merchant_raw || payload.beforeSnapshot.merchant_raw)}</b>: <b>${Number(updated?.amount ?? payload.patch.amount ?? payload.beforeSnapshot.amount).toFixed(2)} ₴</b>`,
            `🏷 Категорія: <b>${escapeHtml(updated?.category_name || payload.patch.category_name || payload.beforeSnapshot.category_name)}</b>`,
          ].join("\n")
        );
        await answerTelegramCallbackQuery(queryId, "Зміни застосовано");
        return true;
      } catch (err) {
        const msg =
          err instanceof TransactionConflictError
            ? err.message
            : "Не вдалося оновити транзакцію";
        await editTelegramMessageText(
          chatId,
          messageId,
          `⚠️ <b>Помилка:</b> ${escapeHtml(msg)}`
        );
        await answerTelegramCallbackQuery(queryId, msg, true);
        return false;
      }
    }

    if (consumed.action_type === "ai_soft_delete_transaction") {
      const payload = consumed.payload as unknown as AiDeletePendingPayload;
      const res = await deleteTransactionRecord(supabaseAdmin, {
        id: String(payload.transactionId),
      });

      if ("error" in res && res.status) {
        await editTelegramMessageText(
          chatId,
          messageId,
          `⚠️ <b>Помилка:</b> ${escapeHtml(res.error)}`
        );
        await answerTelegramCallbackQuery(queryId, res.error, true);
        return false;
      }

      await editTelegramMessageText(
        chatId,
        messageId,
        `🗑️ <b>Транзакцію переміщено до кошика:</b> ${escapeHtml(payload.beforeSnapshot.merchant_raw)} (${payload.beforeSnapshot.amount.toFixed(2)} ₴)`
      );
      await answerTelegramCallbackQuery(queryId, "Переміщено в кошик");
      return true;
    }
  }

  await answerTelegramCallbackQuery(queryId, "Невідома дія", true);
  return false;
}
