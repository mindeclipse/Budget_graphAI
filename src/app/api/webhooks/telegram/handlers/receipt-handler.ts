import {
  sendTelegramMessage,
  sendTelegramChatAction,
  getTelegramFile,
} from "@/lib/telegram";
import {
  parseMultimodalReceipt,
  applyMerchantRules,
  recordTelegramTransaction,
  formatTransactionConfirmation,
  normalizeCategory,
} from "@/lib/telegram-bot";
import { CategoryType } from "@/constants/categories";
import { extractTagsAndComment } from "@/lib/tag-utils";
import {
  detectReceiptMimeType,
  normalizeReceiptFileName,
} from "@/lib/receipt-validation";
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
  caption?: string;
  photo?: TelegramPhotoItem[];
  document?: TelegramDocumentItem;
}

function parseCaption(captionText?: string): {
  tags: string[];
  comment?: string;
  category: CategoryType | null;
} {
  const caption = (captionText || "").trim();
  if (!caption) {
    return { tags: [], comment: undefined, category: null };
  }
  const parsed = extractTagsAndComment(caption);
  const normalized = normalizeCategory(parsed.comment || caption);
  return {
    tags: parsed.tags,
    comment: parsed.comment || undefined,
    category: normalized !== "Інше" ? normalized : null,
  };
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
    await sendTelegramMessage(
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
    await sendTelegramMessage(
      "⚠️ Отримано файл непідтримуваного формату. Надішліть фото у форматі JPEG, PNG або WEBP."
    );
    return;
  }

  const caption = (message.caption || "").trim();
  const {
    tags: captionTags,
    comment: captionComment,
    category: captionCategory,
  } = parseCaption(caption);

  const receipt = await parseMultimodalReceipt(
    downloaded.buffer,
    verifiedMime,
    new Date(),
    caption
  );

  if (!receipt) {
    await sendTelegramMessage(
      "⚠️ Не вдалося розпізнати чек на зображенні. Переконайтеся, що скріншот чіткий, або запишіть витрату текстом (наприклад: <i>«Сільпо 450»</i>)."
    );
    return;
  }

  // Застосовуємо правила користувача з бази
  const { merchant, category } = await applyMerchantRules(
    receipt.merchant,
    supabaseAdmin
  );

  const finalCategory =
    captionCategory || category || receipt.suggested_category;

  const safeFileName = normalizeReceiptFileName(
    downloaded.fileName || "Чек",
    verifiedMime
  );

  const receiptPayload: TransactionReceiptMetadata = {
    fileName: safeFileName,
    fileSize: downloaded.buffer.length,
    mimeType: verifiedMime,
    base64: downloaded.buffer.toString("base64"),
    attachedAt: new Date().toISOString(),
    bankName: receipt.bankName,
    purpose: receipt.purpose,
  };

  const { transaction, dailyBudget, roundupResult } =
    await recordTelegramTransaction(supabaseAdmin, {
      amount: receipt.amount,
      currency: receipt.currency,
      merchant,
      category: finalCategory,
      type: receipt.type,
      date: receipt.date,
      tags: captionTags.length > 0 ? captionTags : undefined,
      metadata: {
        source_type: "photo_receipt",
        file_name: safeFileName,
        receipt_items: receipt.items || [],
        comment: captionComment,
        note: captionComment,
        receipt: receiptPayload,
      },
    });

  const confirmation = formatTransactionConfirmation({
    transaction,
    dailyBudget,
    roundupResult,
    itemsCount: receipt.items?.length || 0,
  });

  await sendTelegramMessage(confirmation.text, confirmation.replyMarkup);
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
    await sendTelegramMessage(
      "⚠️ Підтримуються лише PDF-квитанції або зображення чеків (PNG, JPEG, WEBP)."
    );
    return;
  }

  const downloaded = await getTelegramFile(doc.file_id);
  if (!downloaded) {
    await sendTelegramMessage(
      "⚠️ Не вдалося завантажити документ. Спробуйте надіслати ще раз."
    );
    return;
  }

  const verifiedMime = detectReceiptMimeType(new Uint8Array(downloaded.buffer));
  if (!verifiedMime) {
    await sendTelegramMessage(
      "⚠️ Вміст документа не є дійсним PDF або зображенням (PNG, JPEG, WEBP)."
    );
    return;
  }

  const caption = (message.caption || "").trim();
  const {
    tags: captionTags,
    comment: captionComment,
    category: captionCategory,
  } = parseCaption(caption);

  const receipt = await parseMultimodalReceipt(
    downloaded.buffer,
    verifiedMime,
    new Date(),
    caption
  );

  if (!receipt) {
    await sendTelegramMessage(
      "⚠️ Не вдалося автоматично витягти дані з документа. Перевірте читабельність квитанції."
    );
    return;
  }

  const { merchant, category } = await applyMerchantRules(
    receipt.merchant,
    supabaseAdmin
  );

  const finalCategory =
    captionCategory || category || receipt.suggested_category;

  const safeFileName = normalizeReceiptFileName(
    doc.file_name || (verifiedMime === "application/pdf" ? "Квитанція" : "Чек"),
    verifiedMime
  );

  const receiptPayload: TransactionReceiptMetadata = {
    fileName: safeFileName,
    fileSize: downloaded.buffer.length,
    mimeType: verifiedMime,
    base64: downloaded.buffer.toString("base64"),
    attachedAt: new Date().toISOString(),
    bankName: receipt.bankName,
    purpose: receipt.purpose,
  };

  const { transaction, dailyBudget, roundupResult } =
    await recordTelegramTransaction(supabaseAdmin, {
      amount: receipt.amount,
      currency: receipt.currency,
      merchant,
      category: finalCategory,
      type: receipt.type,
      date: receipt.date,
      tags: captionTags.length > 0 ? captionTags : undefined,
      metadata: {
        source_type: "document_receipt",
        file_name: safeFileName,
        receipt_items: receipt.items || [],
        comment: captionComment,
        note: captionComment,
        receipt: receiptPayload,
      },
    });

  const confirmation = formatTransactionConfirmation({
    transaction,
    dailyBudget,
    roundupResult,
    itemsCount: receipt.items?.length || 0,
  });

  await sendTelegramMessage(confirmation.text, confirmation.replyMarkup);
}
