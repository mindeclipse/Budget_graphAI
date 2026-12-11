/**
 * Утиліти санітизації зовнішніх/користувацьких рядків перед ін'єкцією у промпти Gemini.
 * Захищає від prompt-injection та breakout із контейнера `<financial_data>...</financial_data>`.
 */

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Очищає рядок від керуючих символів, кутових дужок (<, >), переносів рядка та обрізає до maxLen.
 */
export function sanitizePromptText(
  value: unknown,
  maxLen: number = 120
): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(CONTROL_CHARS_RE, " ")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Санітизує масив тегів транзакції (максимум 6 тегів, до 32 символів кожен).
 */
export function sanitizePromptTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const result: string[] = [];
  for (const raw of tags) {
    const clean = sanitizePromptText(raw, 32).replace(/^#+/, "");
    if (clean) result.push(clean);
    if (result.length >= 6) break;
  }
  return result;
}
