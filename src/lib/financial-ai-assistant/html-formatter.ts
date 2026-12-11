import { escapeHtml } from "@/lib/security";

const TELEGRAM_SAFE_MAX_RAW_CHARS = 3500;
const TELEGRAM_SAFE_MAX_HTML_CHARS = 3950;

/**
 * Безпечно обрізає HTML-рядок до maxLen і закриває незакриті теги <b>, <i>, <code>,
 * щоб Telegram API ніколи не повернув 400 (message is too long / can't parse entities).
 */
function truncateTelegramHtmlSafely(html: string, maxLen: number): string {
  if (html.length <= maxLen) return html;

  let cut = html.slice(0, maxLen - 20);
  // Не обрізаємо посеред HTML-тега або HTML-ентіті (&amp; / &lt;)
  cut = cut.replace(/<[^>]*$/, "").replace(/&[a-zA-Z0-9#]*$/, "");

  const openTags: string[] = [];
  const tagRe = /<\/?(b|i|code)>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(cut)) !== null) {
    const full = match[0];
    const tag = match[1];
    if (full.startsWith("</")) {
      const idx = openTags.lastIndexOf(tag);
      if (idx !== -1) openTags.splice(idx, 1);
    } else {
      openTags.push(tag);
    }
  }

  const closing = openTags
    .reverse()
    .map((t) => `</${t}>`)
    .join("");
  return `${cut.trimEnd()}…${closing}`;
}

/**
 * Санітизує та адаптує розмітку AI у валідний Telegram HTML із захистом від ліміту 4096 символів.
 * Спершу екранує сирий HTML (захист від HTML-ін'єкцій та фішингових посилань з промпт-ін'єкцій),
 * а потім конвертує лише безпечний Markdown у <b>, <i>, <code>.
 */
export function formatTelegramAiHtml(rawText: string): string {
  const trimmedRaw = String(rawText || "").trim();
  const boundedRaw =
    trimmedRaw.length > TELEGRAM_SAFE_MAX_RAW_CHARS
      ? `${trimmedRaw.slice(0, TELEGRAM_SAFE_MAX_RAW_CHARS).trimEnd()}…`
      : trimmedRaw;

  // 1. Обов'язкове екранування сирого HTML до будь-якої Markdown-конвертації
  let text = escapeHtml(boundedRaw);

  // 2. Markdown-заголовки (### Заголовок -> <b>Заголовок</b>)
  text = text.replace(/^#{1,4}\s+(.+)$/gm, "<b>$1</b>");

  // 3. Подвійні зірочки **жирний** -> <b>жирний</b>
  text = text.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

  // 4. Одинарні зірочки *курсив* -> <i>курсив</i>
  text = text.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, "<i>$1</i>");

  // 5. `код` -> <code>код</code>
  text = text.replace(/`([^`]+)`/g, "<code>$1</code>");

  // 6. Прибираємо зайві порожні рядки (максимум 2 підряд)
  text = text.replace(/\n{3,}/g, "\n\n");

  // 7. Гарантований захист від ліміту Telegram API (4096 символів)
  return truncateTelegramHtmlSafely(text, TELEGRAM_SAFE_MAX_HTML_CHARS);
}
