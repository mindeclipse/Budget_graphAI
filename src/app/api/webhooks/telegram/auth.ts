import { NextRequest } from "next/server";
import { timingSafeEqual } from "@/lib/security";

/**
 * Сувора fail-closed валідація секретного токена вебхука від Telegram через timingSafeEqual.
 * Якщо TELEGRAM_WEBHOOK_SECRET не налаштовано — запит відхиляється (401).
 */
export function validateTelegramSecret(req: NextRequest): boolean {
  const secretHeader = req.headers.get("x-telegram-bot-api-secret-token");
  const configuredSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  if (!configuredSecret || !secretHeader) {
    if (!configuredSecret) {
      console.error(
        "[Telegram Webhook] TELEGRAM_WEBHOOK_SECRET is not configured — rejecting request (fail-closed)"
      );
    }
    return false;
  }

  return timingSafeEqual(secretHeader, configuredSecret);
}

/**
 * Перевіряє відповідність chatId авторизованому власнику (константне порівняння)
 */
export function isAuthorizedChat(
  chatId: string | number | undefined,
  authorizedChatId: string | undefined
): boolean {
  if (!authorizedChatId || !chatId) return false;
  return timingSafeEqual(String(chatId), String(authorizedChatId));
}
