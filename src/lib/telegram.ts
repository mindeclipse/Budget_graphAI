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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function telegramApiRequest(
  method: string,
  body: Record<string, unknown> | FormData,
  options?: {
    timeoutMs?: number;
    token?: string;
    logLabel?: string;
    silent?: boolean;
    retries?: number;
  }
): Promise<{ ok: boolean; errorText?: string }> {
  const token = options?.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false };

  const isFormData = body instanceof FormData;
  const maxRetries = options?.retries ?? 2;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${token}/${method}`,
        {
          method: "POST",
          ...(isFormData
            ? { body }
            : {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              }),
          signal: AbortSignal.timeout(options?.timeoutMs ?? 8000),
        }
      );

      const rawText = typeof res.text === "function" ? await res.text() : "";
      let parsedJson: {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
      } | null = null;
      if (rawText && rawText.trim().startsWith("{")) {
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          parsedJson = null;
        }
      }

      if (res.ok && (!parsedJson || parsedJson.ok !== false)) {
        return { ok: true };
      }

      const errorText =
        parsedJson?.description || rawText || `HTTP ${res.status}`;
      const isRateLimited = res.status === 429;
      const isRetryableStatus = isRateLimited || res.status >= 500;

      if (isRetryableStatus && attempt < maxRetries) {
        const retryAfterMs =
          isRateLimited && parsedJson?.parameters?.retry_after
            ? Math.min(Number(parsedJson.parameters.retry_after) * 1000, 3000)
            : (attempt === 0 ? 300 : 800) + Math.floor(Math.random() * 120);
        await sleep(retryAfterMs);
        continue;
      }

      if (!options?.silent) {
        console.error(
          `Failed Telegram ${options?.logLabel ?? method}:`,
          errorText
        );
      }
      return { ok: false, errorText };
    } catch (error) {
      if (attempt < maxRetries) {
        const backoffMs =
          (attempt === 0 ? 300 : 800) + Math.floor(Math.random() * 120);
        await sleep(backoffMs);
        continue;
      }
      if (!options?.silent) {
        console.error(
          `Network error in Telegram ${options?.logLabel ?? method}:`,
          error
        );
      }
      return { ok: false };
    }
  }

  return { ok: false };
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

export function splitTelegramMessage(text: string, maxLength = 4000): string[] {
  if (text.length <= maxLength) return [text];

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > maxLength) {
    let splitIdx = remaining.lastIndexOf("\n", maxLength);
    if (splitIdx < maxLength * 0.4) {
      splitIdx = remaining.lastIndexOf(" ", maxLength);
    }
    if (splitIdx <= 0) {
      splitIdx = maxLength;
    }

    chunks.push(remaining.slice(0, splitIdx).trimEnd());
    remaining = remaining.slice(splitIdx).trimStart();
  }

  if (remaining.length > 0) {
    chunks.push(remaining);
  }
  return chunks;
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

  const chunks = splitTelegramMessage(text, 4000);
  let allOk = true;

  for (let i = 0; i < chunks.length; i++) {
    const chunkText = chunks[i];
    const isLast = i === chunks.length - 1;

    const payload: Record<string, unknown> = {
      chat_id: creds.chatId,
      text: chunkText,
      parse_mode: "HTML",
      ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
    };

    const res = await telegramApiRequest("sendMessage", payload, {
      token: creds.token,
      timeoutMs: 10000,
      logLabel: "sendMessage",
    });

    if (!res.ok && res.errorText?.includes("can't parse entities")) {
      const plainText = chunkText.replace(/<[^>]*>/g, "");
      const fallback = await telegramApiRequest(
        "sendMessage",
        {
          chat_id: creds.chatId,
          text: plainText,
          ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
        },
        {
          token: creds.token,
          timeoutMs: 10000,
          logLabel: "sendMessage (plain fallback)",
        }
      );
      if (!fallback.ok) allOk = false;
    } else if (!res.ok) {
      allOk = false;
    }
  }

  return allOk;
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
    timeoutMs: 8000,
    logLabel: "editMessageText",
  });
  if (!res.ok && res.errorText?.includes("can't parse entities")) {
    const plainText = text.replace(/<[^>]*>/g, "");
    const fallback = await telegramApiRequest(
      "editMessageText",
      {
        chat_id: chatId,
        message_id: messageId,
        text: plainText,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      },
      {
        timeoutMs: 8000,
        logLabel: "editMessageText (plain fallback)",
      }
    );
    return fallback.ok;
  }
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
    { token: creds.token, timeoutMs: 3000, silent: true, retries: 0 }
  );
  return res.ok;
}
