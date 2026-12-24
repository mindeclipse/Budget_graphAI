import {
  sendTelegramMessage,
  sendTelegramChatAction,
  getTelegramFile,
  TelegramInlineKeyboardButton,
} from "@/lib/telegram";
import {
  parseMultimodalReceipt,
  applyMerchantRules,
  recordTelegramTransaction,
  formatTransactionConfirmation,
  formatKyivDateTime,
} from "@/lib/telegram-bot";
import {
  parseReceiptCaption,
  findReceiptMatchCandidates,
  attachReceiptToTransaction,
} from "@/lib/bot/receipt-matcher";
import { createTelegramPendingAction } from "@/lib/bot/pending-actions";
import { AttachReceiptPendingPayload } from "@/lib/bot/callbacks/pending-actions";
import { escapeHtml } from "@/lib/security";
import {
  AllowedReceiptMimeType,
  detectReceiptMimeType,
  normalizeReceiptFileName,
} from "@/lib/receipt-validation";
import { uploadReceiptToStorage } from "@/lib/receipt-storage";
import { TransactionReceiptMetadata } from "@/types/finance";
import { SupabaseClient } from "@supabase/supabase-js";

interface TelegramPhotoItem {
  file_id: string;
}

interface TelegramDocumentItem {
  file_id: string;
  file_name?: string;
  mime_type?: string;
}

export interface TelegramReceiptMessage {
  message_id?: number;
  chat?: { id?: number | string };
  caption?: string;
  photo?: TelegramPhotoItem[];
  document?: TelegramDocumentItem;
}

function buildTelegramExternalId(
  message: TelegramReceiptMessage
): string | undefined {
  if (message.chat?.id && message.message_id) {
    return `tg_${message.chat.id}_${message.message_id}`;
  }
  return undefined;
}

async function sendTelegramChecked(
  text: string,
  replyMarkup?: Parameters<typeof sendTelegramMessage>[1]
): Promise<void> {
  const sent = await sendTelegramMessage(text, replyMarkup);
  if (!sent) {
    console.error("[ReceiptHandler] Failed to deliver Telegram message");
  }
}

async function buildStoredReceiptMetadata(
  supabaseAdmin: SupabaseClient,
  buffer: Buffer,
  fileName: string,
  mimeType: AllowedReceiptMimeType,
  extra: { bankName?: string; purpose?: string }
): Promise<TransactionReceiptMetadata> {
  const storagePath = await uploadReceiptToStorage(
    supabaseAdmin,
    buffer,
    fileName,
    mimeType
  );

  return {
    fileName,
    fileSize: buffer.length,
    mimeType,
    ...(storagePath
      ? { storagePath, hasContent: true }
      : { base64: buffer.toString("base64"), hasContent: true }),
    attachedAt: new Date().toISOString(),
    bankName: extra.bankName,
    purpose: extra.purpose,
  };
}

async function processParsedReceipt(params: {
  message: TelegramReceiptMessage;
  supabaseAdmin: SupabaseClient;
  buffer: Buffer;
  verifiedMime: AllowedReceiptMimeType;
  rawFileName: string;
  sourceType: "photo_receipt" | "document_receipt";
}): Promise<void> {
  const {
    message,
    supabaseAdmin,
    buffer,
    verifiedMime,
    rawFileName,
    sourceType,
  } = params;

  const caption = (message.caption || "").trim();
  const {
    tags: captionTags,
    comment: captionComment,
    category: captionCategory,
    attachIntent,
  } = parseReceiptCaption(caption);

  const now = new Date();
  const receipt = await parseMultimodalReceipt(
    buffer,
    verifiedMime,
    now,
    caption
  );

  if (!receipt) {
    const errorMsg =
      sourceType === "photo_receipt"
        ? "⚠️ Не вдалося розпізнати чек на зображенні. Переконайтеся, що скріншот чіткий, або запишіть витрату текстом (наприклад: <i>«Сільпо 450»</i>)."
        : "⚠️ Не вдалося автоматично витягти дані з документа. Перевірте читабельність квитанції.";
    await sendTelegramChecked(errorMsg);
    return;
  }

  const { merchant, category } = await applyMerchantRules(
    receipt.merchant,
    supabaseAdmin
  );

  const finalCategory =
    captionCategory || category || receipt.suggested_category;

  const safeFileName = normalizeReceiptFileName(rawFileName, verifiedMime);
  const receiptPayload = await buildStoredReceiptMetadata(
    supabaseAdmin,
    buffer,
    safeFileName,
    verifiedMime,
    {
      bankName: receipt.bankName,
      purpose: receipt.purpose,
    }
  );

  const candidates = await findReceiptMatchCandidates(supabaseAdmin, {
    amount: receipt.amount,
    currency: receipt.currency,
    merchant,
    receiptDateIso: receipt.date,
    attachIntent,
    referenceDate: now,
  });

  // 1. Явний інтент прикріплення ("прикріпи це до ...")
  if (attachIntent.isAttach) {
    const top = candidates[0];
    const second = candidates[1];
    const isUnambiguous =
      candidates.length === 1 ||
      (top && (!second || top.score - second.score >= 25));

    if (isUnambiguous && top) {
      const updated = await attachReceiptToTransaction(
        supabaseAdmin,
        top.transaction.id,
        {
          receipt: receiptPayload,
          receiptItems: receipt.items,
          tags: captionTags.length > 0 ? captionTags : undefined,
        }
      );

      if (updated) {
        const itemsCount = receipt.items?.length || 0;
        const buttons: TelegramInlineKeyboardButton[][] = [];
        if (itemsCount > 1) {
          buttons.push([
            {
              text: `✂️ Split (${itemsCount})`,
              callback_data: `tg_split:${updated.id}`,
            },
          ]);
        }

        await sendTelegramChecked(
          [
            `📎 <b>Чек прикріплено до існуючої транзакції!</b>`,
            ``,
            `💳 <b>${escapeHtml(updated.merchant_raw)}</b>: <b>${Number(updated.amount).toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴</b>`,
            `📅 ${formatKyivDateTime(updated.created_at)}`,
            `📄 ${escapeHtml(safeFileName)}`,
          ].join("\n"),
          buttons.length > 0 ? { inline_keyboard: buttons } : undefined
        );
        return;
      }
    }

    // Якщо кандидатів кілька або жодного — питаємо користувача через pending action (не створюємо тихий дубль)
    const chatId = message.chat?.id ?? process.env.TELEGRAM_CHAT_ID;
    if (chatId) {
      const pendingPayload: AttachReceiptPendingPayload = {
        receipt: receiptPayload,
        receiptItems: receipt.items,
        tags: captionTags.length > 0 ? captionTags : undefined,
        comment: captionComment,
        externalId: buildTelegramExternalId(message),
        candidateTxIds: candidates.map((c) => c.transaction.id),
        newTransactionDraft: {
          amount: receipt.amount,
          currency: receipt.currency,
          merchant,
          category: finalCategory,
          type: receipt.type,
          date: receipt.date,
          fileName: safeFileName,
          sourceType,
        },
      };

      const actionId = await createTelegramPendingAction(supabaseAdmin, {
        chatId,
        messageId: message.message_id ?? null,
        actionType: "attach_receipt",
        payload: pendingPayload as unknown as Record<string, unknown>,
      });

      if (actionId) {
        const keyboard: TelegramInlineKeyboardButton[][] = candidates.map(
          (c) => [
            {
              text: `📎 ${c.transaction.merchant_raw} (${Number(c.transaction.amount).toFixed(0)} ₴, ${formatKyivDateTime(c.transaction.created_at).slice(0, 5)})`,
              callback_data: `tg_pa:${actionId}:pick:${c.transaction.id}`,
            },
          ]
        );
        keyboard.push([
          {
            text: "➕ Створити як нову витрату",
            callback_data: `tg_pa:${actionId}:new`,
          },
          {
            text: "❌ Скасувати",
            callback_data: `tg_pa:${actionId}:cancel`,
          },
        ]);

        const promptText =
          candidates.length > 0
            ? `🔎 <b>Знайдено кілька схожих транзакцій для прикріплення чека</b> (${escapeHtml(merchant)}, ${receipt.amount.toFixed(2)} ₴).\nОберіть потрібну дію:`
            : `🤔 <b>Не вдалося однозначно знайти існуючу транзакцію для прикріплення чека</b> (${escapeHtml(merchant)}, ${receipt.amount.toFixed(2)} ₴).\nСтворити нову витрату з цим чеком?`;

        await sendTelegramChecked(promptText, { inline_keyboard: keyboard });
        return;
      }
    }
  }

  // 2. Автоматичний антидубль (якщо без явного інтенту знайдено існуючу транзакцію без чека)
  if (!attachIntent.isAttach && candidates.length > 0) {
    const chatId = message.chat?.id ?? process.env.TELEGRAM_CHAT_ID;
    if (chatId) {
      const pendingPayload: AttachReceiptPendingPayload = {
        receipt: receiptPayload,
        receiptItems: receipt.items,
        tags: captionTags.length > 0 ? captionTags : undefined,
        comment: captionComment,
        externalId: buildTelegramExternalId(message),
        candidateTxIds: candidates.map((c) => c.transaction.id),
        newTransactionDraft: {
          amount: receipt.amount,
          currency: receipt.currency,
          merchant,
          category: finalCategory,
          type: receipt.type,
          date: receipt.date,
          fileName: safeFileName,
          sourceType,
        },
      };

      const actionId = await createTelegramPendingAction(supabaseAdmin, {
        chatId,
        messageId: message.message_id ?? null,
        actionType: "attach_receipt",
        payload: pendingPayload as unknown as Record<string, unknown>,
      });

      if (actionId) {
        const keyboard: TelegramInlineKeyboardButton[][] = candidates.map(
          (c) => [
            {
              text: `📎 Прикріпити до ${c.transaction.merchant_raw} (${Number(c.transaction.amount).toFixed(0)} ₴)`,
              callback_data: `tg_pa:${actionId}:pick:${c.transaction.id}`,
            },
          ]
        );
        keyboard.push([
          {
            text: "➕ Створити нову",
            callback_data: `tg_pa:${actionId}:new`,
          },
          {
            text: "❌ Скасувати",
            callback_data: `tg_pa:${actionId}:cancel`,
          },
        ]);

        const top = candidates[0];
        await sendTelegramChecked(
          [
            `🛡️ <b>Можливий дубль транзакції!</b>`,
            `У базі вже є запис без чека: <b>${escapeHtml(top.transaction.merchant_raw)}</b> на <b>${Number(top.transaction.amount).toFixed(2)} ₴</b> (${formatKyivDateTime(top.transaction.created_at)}).`,
            ``,
            `Прикріпити цей чек до існуючої транзакції чи створити нову?`,
          ].join("\n"),
          { inline_keyboard: keyboard }
        );
        return;
      }
    }
  }

  // 3. Стандартне створення нової транзакції
  const { transaction, dailyBudget, roundupResult, isDuplicateRetry } =
    await recordTelegramTransaction(supabaseAdmin, {
      amount: receipt.amount,
      currency: receipt.currency,
      merchant,
      category: finalCategory,
      type: receipt.type,
      date: receipt.date,
      external_id: buildTelegramExternalId(message),
      tags: captionTags.length > 0 ? captionTags : undefined,
      metadata: {
        source_type: sourceType,
        file_name: safeFileName,
        receipt_items: receipt.items || [],
        comment: captionComment,
        note: captionComment,
        receipt: receiptPayload,
      },
    });

  if (isDuplicateRetry) {
    return;
  }

  const confirmation = formatTransactionConfirmation({
    transaction,
    dailyBudget,
    roundupResult,
    itemsCount: receipt.items?.length || 0,
  });

  await sendTelegramChecked(confirmation.text, confirmation.replyMarkup);
}

export async function handlePhotoReceipt(
  message: TelegramReceiptMessage,
  supabaseAdmin: SupabaseClient
): Promise<void> {
  if (!message.photo || message.photo.length === 0) return;
  await sendTelegramChatAction("upload_photo");
  const bestPhoto = message.photo[message.photo.length - 1];
  const downloaded = await getTelegramFile(bestPhoto.file_id);

  if (!downloaded) {
    await sendTelegramChecked(
      "⚠️ Не вдалося завантажити зображення з серверів Telegram. Спробуйте ще раз."
    );
    return;
  }

  const verifiedMime = detectReceiptMimeType(new Uint8Array(downloaded.buffer));
  if (
    !verifiedMime ||
    (verifiedMime !== "image/jpeg" &&
      verifiedMime !== "image/png" &&
      verifiedMime !== "image/webp")
  ) {
    await sendTelegramChecked(
      "⚠️ Отримано файл непідтримуваного формату. Надішліть фото у форматі JPEG, PNG або WEBP."
    );
    return;
  }

  await processParsedReceipt({
    message,
    supabaseAdmin,
    buffer: downloaded.buffer,
    verifiedMime,
    rawFileName: downloaded.fileName || "Чек",
    sourceType: "photo_receipt",
  });
}

export async function handleDocumentReceipt(
  message: TelegramReceiptMessage,
  supabaseAdmin: SupabaseClient
): Promise<void> {
  if (!message.document) return;
  await sendTelegramChatAction("upload_document");
  const doc = message.document;
  const mimeType = (doc.mime_type || "").toLowerCase();
  const fileName = (doc.file_name || "").toLowerCase();

  // Суворий allowlist без image/svg+xml та HTML
  const isPdf = mimeType === "application/pdf" || fileName.endsWith(".pdf");
  const isRasterImage =
    mimeType === "image/jpeg" ||
    mimeType === "image/png" ||
    mimeType === "image/webp" ||
    /\.(png|jpe?g|webp)$/i.test(fileName);

  if (!isPdf && !isRasterImage) {
    await sendTelegramChecked(
      "⚠️ Підтримуються лише PDF-квитанції або зображення чеків (PNG, JPEG, WEBP)."
    );
    return;
  }

  const downloaded = await getTelegramFile(doc.file_id);
  if (!downloaded) {
    await sendTelegramChecked(
      "⚠️ Не вдалося завантажити документ. Спробуйте надіслати ще раз."
    );
    return;
  }

  const verifiedMime = detectReceiptMimeType(new Uint8Array(downloaded.buffer));
  if (!verifiedMime) {
    await sendTelegramChecked(
      "⚠️ Вміст документа не є дійсним PDF або зображенням (PNG, JPEG, WEBP)."
    );
    return;
  }

  await processParsedReceipt({
    message,
    supabaseAdmin,
    buffer: downloaded.buffer,
    verifiedMime,
    rawFileName:
      doc.file_name ||
      (verifiedMime === "application/pdf" ? "Квитанція" : "Чек"),
    sourceType: "document_receipt",
  });
}
