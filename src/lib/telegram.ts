export { escapeHtml } from "@/lib/security";

export interface TelegramInlineKeyboardButton {
  text: string;
  url?: string;
  web_app?: { url: string };
  callback_data?: string;
}

export interface TelegramKeyboardButton {
  text: string;
}

export interface TelegramReplyMarkup {
  inline_keyboard?: TelegramInlineKeyboardButton[][];
  keyboard?: TelegramKeyboardButton[][];
  resize_keyboard?: boolean;
  is_persistent?: boolean;
  one_time_keyboard?: boolean;
}

const MAX_TELEGRAM_FILE_BYTES = 5 * 1024 * 1024; // 5 МБ

function getTelegramCredentials(): { token: string; chatId: string } | null {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return null;
  return { token, chatId };
}

async function telegramApiRequest(
  method: string,
  body: Record<string, unknown> | FormData,
  options?: {
    timeoutMs?: number;
    token?: string;
    logLabel?: string;
    silent?: boolean;
  }
): Promise<{ ok: boolean; errorText?: string }> {
  const token = options?.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false };

  const isFormData = body instanceof FormData;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      ...(isFormData
        ? { body }
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
      signal: AbortSignal.timeout(options?.timeoutMs ?? 5000),
    });

    if (!res.ok) {
      const errorText = await res.text();
      if (!options?.silent) {
        console.error(
          `Failed Telegram ${options?.logLabel ?? method}:`,
          errorText
        );
      }
      return { ok: false, errorText };
    }
    return { ok: true };
  } catch (error) {
    if (!options?.silent) {
      console.error(
        `Network error in Telegram ${options?.logLabel ?? method}:`,
        error
      );
    }
    return { ok: false };
  }
}

export function getPersistentReplyKeyboard(): TelegramReplyMarkup {
  return {
    keyboard: [
      [{ text: "🎯 Мій темп" }, { text: "📊 Залишок циклу" }],
      [{ text: "🛡️ Подушка" }, { text: "💡 Що якщо...?" }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

export async function sendTelegramMessage(
  text: string,
  replyMarkup?: TelegramReplyMarkup
): Promise<boolean> {
  const creds = getTelegramCredentials();
  if (!creds) {
    console.warn("Telegram alert skipped: missing credentials in environment.");
    return false;
  }

  const payload: Record<string, unknown> = {
    chat_id: creds.chatId,
    text,
    parse_mode: "HTML",
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };

  const res = await telegramApiRequest("sendMessage", payload, {
    token: creds.token,
    logLabel: "sendMessage",
  });

  if (!res.ok && res.errorText?.includes("can't parse entities")) {
    const plainText = text.replace(/<[^>]*>/g, "");
    const fallback = await telegramApiRequest(
      "sendMessage",
      {
        chat_id: creds.chatId,
        text: plainText,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      },
      { token: creds.token, logLabel: "sendMessage (plain fallback)" }
    );
    return fallback.ok;
  }

  return res.ok;
}

export async function answerTelegramCallbackQuery(
  callbackQueryId: string,
  text?: string,
  showAlert = false
): Promise<boolean> {
  const payload: Record<string, unknown> = {
    callback_query_id: callbackQueryId,
    show_alert: showAlert,
    ...(text ? { text } : {}),
  };
  const res = await telegramApiRequest("answerCallbackQuery", payload, {
    logLabel: "answerCallbackQuery",
  });
  return res.ok;
}

export async function editTelegramMessageText(
  chatId: string | number,
  messageId: number,
  text: string,
  replyMarkup?: TelegramReplyMarkup
): Promise<boolean> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };
  const res = await telegramApiRequest("editMessageText", payload, {
    logLabel: "editMessageText",
  });
  return res.ok;
}

export async function editTelegramMessageReplyMarkup(
  chatId: string | number,
  messageId: number,
  replyMarkup: TelegramReplyMarkup
): Promise<boolean> {
  const res = await telegramApiRequest(
    "editMessageReplyMarkup",
    {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: replyMarkup,
    },
    {
      logLabel: "editMessageReplyMarkup",
    }
  );
  return res.ok;
}

export async function getTelegramFile(
  fileId: string
): Promise<{ buffer: Buffer; filePath: string; fileName: string } | null> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !fileId) return null;

  try {
    const metaRes = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!metaRes.ok) {
      console.error("Failed to get Telegram file info:", await metaRes.text());
      return null;
    }
    const metaData = await metaRes.json();
    const filePath = metaData.result?.file_path;
    const fileSize = Number(metaData.result?.file_size || 0);
    if (!filePath) return null;

    if (fileSize > MAX_TELEGRAM_FILE_BYTES) {
      console.warn(
        `[Telegram] File rejected: size ${fileSize} exceeds 5MB limit`
      );
      return null;
    }

    const fileName = filePath.split("/").pop() || "file";

    const fileRes = await fetch(
      `https://api.telegram.org/file/bot${token}/${filePath}`,
      { signal: AbortSignal.timeout(15000) }
    );
    if (!fileRes.ok) {
      console.error("Failed to download Telegram file:", await fileRes.text());
      return null;
    }

    const arrayBuffer = await fileRes.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_TELEGRAM_FILE_BYTES) {
      console.warn(
        `[Telegram] Downloaded file rejected: ${arrayBuffer.byteLength} bytes exceeds 5MB limit`
      );
      return null;
    }

    return {
      buffer: Buffer.from(arrayBuffer),
      filePath,
      fileName,
    };
  } catch (error) {
    console.error("Error downloading Telegram file:", error);
    return null;
  }
}

export async function sendTelegramDocument(
  fileData: string | Buffer | Uint8Array,
  fileName: string,
  caption?: string
): Promise<boolean> {
  const creds = getTelegramCredentials();
  if (!creds) {
    console.warn(
      "Telegram document skipped: missing credentials in environment."
    );
    return false;
  }

  const formData = new FormData();
  formData.append("chat_id", creds.chatId);
  const blob =
    typeof fileData === "string"
      ? new Blob([fileData], { type: "application/json" })
      : new Blob([fileData as BlobPart]);
  formData.append("document", blob, fileName);
  if (caption) {
    formData.append("caption", caption);
    formData.append("parse_mode", "HTML");
  }

  const res = await telegramApiRequest("sendDocument", formData, {
    token: creds.token,
    timeoutMs: 15000,
    logLabel: "sendDocument",
  });
  return res.ok;
}

export async function sendTelegramPhoto(
  photoData: Buffer | Uint8Array | Blob,
  caption?: string,
  replyMarkup?: TelegramReplyMarkup
): Promise<boolean> {
  const creds = getTelegramCredentials();
  if (!creds) {
    console.warn("Telegram photo skipped: missing credentials in environment.");
    return false;
  }

  const formData = new FormData();
  formData.append("chat_id", creds.chatId);
  const blob =
    photoData instanceof Blob
      ? photoData
      : new Blob([photoData as BlobPart], { type: "image/png" });
  formData.append("photo", blob, "dashboard.png");
  if (caption) {
    formData.append("caption", caption);
    formData.append("parse_mode", "HTML");
  }
  if (replyMarkup) {
    formData.append("reply_markup", JSON.stringify(replyMarkup));
  }

  const res = await telegramApiRequest("sendPhoto", formData, {
    token: creds.token,
    timeoutMs: 15000,
    logLabel: "sendPhoto",
  });
  return res.ok;
}

/**
 * Надсилає індикатор дії (наприклад "typing" - набір тексту) у Telegram-чат
 */
export async function sendTelegramChatAction(
  action:
    "typing" | "upload_photo" | "record_voice" | "upload_document" = "typing"
): Promise<boolean> {
  const creds = getTelegramCredentials();
  if (!creds) return false;

  const res = await telegramApiRequest(
    "sendChatAction",
    { chat_id: creds.chatId, action },
    { token: creds.token, timeoutMs: 3000, silent: true }
  );
  return res.ok;
}
