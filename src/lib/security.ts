/**
 * Утиліти безпеки для запобігання Timing Attacks, безпечного отримання IP,
 * екранування HTML, захисту від Formula Injection та LIKE Wildcard Injection.
 */

/**
 * Константне за часом порівняння двох рядків (захист від атак за часом / Timing Attacks).
 * Не робить раннього виходу при невідповідності довжин (запобігає length oracle).
 * Працює як у середовищі Node.js, так і в Edge Runtime (proxy.ts).
 */
export function timingSafeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }

  const encoder = new TextEncoder();
  const bufA = encoder.encode(a);
  const bufB = encoder.encode(b);

  const lenA = bufA.length;
  const lenB = bufB.length;
  const maxLen = Math.max(lenA, lenB);

  let diff = lenA ^ lenB;
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < lenA ? bufA[i] : 0;
    const byteB = i < lenB ? bufB[i] : 0;
    diff |= byteA ^ byteB;
  }

  return diff === 0;
}

function normalizeTrustedIpToken(candidate: string | null): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 64) return null;
  // Дозволяємо лише IPv4 / IPv6 символи (цифри, a-f/A-F, крапки та двокрапки)
  if (!/^[0-9a-fA-F:.]+$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Надійне вилучення справжнього IP клієнта із заголовків проксі.
 * Пріоритет:
 * 1. x-vercel-forwarded-for (довірений заголовок Vercel Edge, не підроблюваний клієнтом)
 * 2. cf-connecting-ip / x-real-ip (встановлюється зворотним проксі)
 * 3. Правий (останній) IP з x-forwarded-for (доданий проксі, а не підробний лівий клієнта)
 */
export function getClientIp(headers: Headers): string {
  const vercelForwarded = headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const parts = vercelForwarded
      .split(",")
      .map((s) => normalizeTrustedIpToken(s))
      .filter((s): s is string => Boolean(s));
    if (parts.length > 0) return parts[parts.length - 1];
  }

  const cfIp = normalizeTrustedIpToken(headers.get("cf-connecting-ip"));
  if (cfIp) {
    return cfIp;
  }

  const realIp = normalizeTrustedIpToken(headers.get("x-real-ip"));
  if (realIp) {
    return realIp;
  }

  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    const parts = forwardedFor
      .split(",")
      .map((s) => normalizeTrustedIpToken(s))
      .filter((s): s is string => Boolean(s));
    if (parts.length > 0) return parts[parts.length - 1];
  }

  return "127.0.0.1";
}

/**
 * Екранування спеціальних HTML-символів для безпечного виклику Telegram Bot API
 */
export function escapeHtml(str: string): string {
  if (!str) return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Екранування спецсимволів PostgreSQL LIKE/ILIKE (%, _, \)
 * для захисту від wildcard injection у PostgREST .ilike() запитах.
 */
export function escapeLikePattern(str: string): string {
  if (!str) return "";
  return str.replace(/[\\%_]/g, "\\$&");
}

/**
 * Захист від Formula Injection (CSV / Excel / LibreOffice Injection).
 * Видаляє провідний BOM/zero-width символи та екранує небезпечні префікси (=, +, -, @, Tab, CR, LF, |).
 */
export function sanitizeFormulaInjection(text: string): string {
  const str = String(text ?? "");
  const withoutBom = str.replace(/^[\uFEFF\u200B-\u200D]+/, "");
  const trimmed = withoutBom.trim();
  const dangerousPrefix = /^[=+\-@\t\r\n|]/;
  if (
    dangerousPrefix.test(str) ||
    dangerousPrefix.test(withoutBom) ||
    dangerousPrefix.test(trimmed)
  ) {
    return `'${trimmed}`;
  }
  return trimmed;
}
