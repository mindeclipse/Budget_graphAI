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
 * Спершу екранує сирий HTML (захист від HTML-ін'єкцій), далі захищає `код`,
 * а потім конвертує безпечний Markdown у <b>, <i>, <code> без ламання формул на кшталт 10 * 5.
 */
export function formatTelegramAiHtml(rawText: string): string {
  const trimmedRaw = String(rawText || "").trim();
  const boundedRaw =
    trimmedRaw.length > TELEGRAM_SAFE_MAX_RAW_CHARS
      ? `${trimmedRaw.slice(0, TELEGRAM_SAFE_MAX_RAW_CHARS).trimEnd()}…`
      : trimmedRaw;

  // 1. Обов'язкове екранування сирого HTML до будь-якої Markdown-конвертації
  let text = escapeHtml(boundedRaw);

  // 2. Виносимо `код` у плейсхолдери ДО обробки зірочок (* / **), щоб не пошкодити код
  const codeSpans: string[] = [];
  text = text.replace(/`([^`\n]+)`/g, (_m, inner: string) => {
    const idx = codeSpans.push(`<code>${inner}</code>`) - 1;
    return `%%CODE_SPAN_${idx}%%`;
  });

  // 3. Markdown bullet `* Пункт` -> `• Пункт` (до обробки курсиву)
  text = text.replace(/^\*\s+/gm, "• ");

  // 4. Markdown-заголовки (### Заголовок -> <b>Заголовок</b>)
  text = text.replace(/^#{1,4}\s+(.+)$/gm, "<b>$1</b>");

  // 5. Подвійні зірочки **жирний** -> <b>жирний</b>
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, "<b>$1</b>");

  // 6. Одинарні зірочки *курсив* -> <i>курсив</i> (вимагає не-пробіл на межах, не чіпає 10 * 5 = 50)
  text = text.replace(
    /(?<!\*)\*(?!\s|\*)([^*\n]*?[^\s*])\*(?!\*)/g,
    "<i>$1</i>"
  );

  // 7. Прибираємо випадкове подвійне вкладення <b><b>...</b></b>
  text = text.replace(/<b>\s*<b>/g, "<b>").replace(/<\/b>\s*<\/b>/g, "</b>");

  // 8. Повертаємо `код` на місце
  text = text.replace(
    /%%CODE_SPAN_(\d+)%%/g,
    (_m, idxStr: string) => codeSpans[Number(idxStr)] || ""
  );

  // 9. Прибираємо зайві порожні рядки (максимум 2 підряд)
  text = text.replace(/\n{3,}/g, "\n\n");

  // 10. Гарантований захист від ліміту Telegram API (4096 символів)
  return truncateTelegramHtmlSafely(text, TELEGRAM_SAFE_MAX_HTML_CHARS);
}
