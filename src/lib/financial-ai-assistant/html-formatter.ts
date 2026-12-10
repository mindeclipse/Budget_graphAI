import { escapeHtml } from "@/lib/security";

/**
 * Санітизує та адаптує розмітку AI у валідний Telegram HTML.
 * Спершу екранує сирий HTML (захист від HTML-ін'єкцій та фішингових посилань з промпт-ін'єкцій),
 * а потім конвертує лише безпечний Markdown у <b>, <i>, <code>.
 */
export function formatTelegramAiHtml(rawText: string): string {
  // 1. Обов'язкове екранування сирого HTML до будь-якої Markdown-конвертації
  let text = escapeHtml(String(rawText || "").trim());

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

  return text;
}
