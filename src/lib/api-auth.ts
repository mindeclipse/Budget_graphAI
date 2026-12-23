import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { verifySessionToken } from "./session";
import { timingSafeEqual } from "./security";

/**
 * Перевіряє активну сесію користувача через HttpOnly cookie `finance_session`.
 * Єдина точка перевірки замість 15+ дублюючих копій checkAuthSession().
 */
export async function checkAuthSession(): Promise<boolean> {
  try {
    const cookieStore = await cookies();
    const session = cookieStore.get("finance_session")?.value;
    const { valid } = await verifySessionToken(session);
    return valid;
  } catch {
    return false;
  }
}

/**
 * Авторизація Cron / автоматизованих задач:
 * 1. Bearer CRON_SECRET (fail-closed у проді)
 * 2. Або валідна сесія користувача (ручний запуск з інтерфейсу)
 * 3. Порожній CRON_SECRET дозволено ТІЛЬКИ в NODE_ENV === "test"
 */
export async function isCronOrSessionAuthorized(
  req: Request
): Promise<boolean> {
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (
    cronSecret &&
    authHeader &&
    timingSafeEqual(authHeader, `Bearer ${cronSecret}`)
  ) {
    return true;
  }

  if (await checkAuthSession()) {
    return true;
  }

  if (process.env.NODE_ENV === "test" && !cronSecret) {
    return true;
  }

  return false;
}

/**
 * Авторизація зовнішніх клієнтів (Apple Shortcuts / iOS Widget) через Bearer APP_API_SECRET
 * або веб-сесію користувача.
 */
export async function isApiKeyOrSessionAuthorized(
  req: Request
): Promise<boolean> {
  const authHeader = req.headers.get("authorization");
  const appSecret = process.env.APP_API_SECRET;

  if (
    appSecret &&
    authHeader &&
    timingSafeEqual(authHeader, `Bearer ${appSecret}`)
  ) {
    return true;
  }

  return checkAuthSession();
}

/**
 * Повертає безпечне повідомлення про помилку без витоку внутрішніх деталей у production.
 * Єдина точка замість 17 дублюючих копій getSafeErrorMessage().
 */
export function getSafeErrorMessage(
  error: unknown,
  fallback: string = "Помилка обробки запиту"
): string {
  if (process.env.NODE_ENV === "production") {
    return fallback;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return fallback;
}

export const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
} as const;

export function unauthorizedResponse(): NextResponse {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}
