/**
 * Єдиний модуль роботи з датами у часовому поясі Europe/Kyiv.
 */
export const KYIV_TIMEZONE = "Europe/Kyiv";

const kyivDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: KYIV_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Повертає дату у форматі YYYY-MM-DD у часовому поясі Europe/Kyiv.
 */
export function getKyivDateString(date: Date = new Date()): string {
  return kyivDateFormatter.format(date);
}

/**
 * Повертає ключ місяця YYYY-MM у часовому поясі Europe/Kyiv.
 */
export function getKyivMonthKey(date: Date = new Date()): string {
  return getKyivDateString(date).slice(0, 7);
}
