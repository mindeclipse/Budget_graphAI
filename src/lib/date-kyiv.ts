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

const kyivDateTimePartsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: KYIV_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/**
 * Повертає дату у форматі YYYY-MM-DD у часовому поясі Europe/Kyiv.
 */
export function getKyivDateString(date: Date | string = new Date()): string {
  const parsed = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(parsed.getTime())) {
    return typeof date === "string" ? date.slice(0, 10) : "";
  }
  return kyivDateFormatter.format(parsed);
}

/**
 * Повертає ключ місяця YYYY-MM у часовому поясі Europe/Kyiv.
 */
export function getKyivMonthKey(date: Date = new Date()): string {
  return getKyivDateString(date).slice(0, 7);
}

/**
 * Повертає день тижня (0 = Нд .. 6 = Сб) у часовому поясі Europe/Kyiv.
 */
export function getKyivDayOfWeek(date: Date = new Date()): number {
  const [y, m, d] = getKyivDateString(date).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function getKyivOffsetMs(utcRef: Date): number {
  const parts = kyivDateTimePartsFormatter.formatToParts(utcRef);
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const p of parts) {
    if (p.type === "year") year = Number(p.value);
    else if (p.type === "month") month = Number(p.value);
    else if (p.type === "day") day = Number(p.value);
    else if (p.type === "hour") hour = Number(p.value);
    else if (p.type === "minute") minute = Number(p.value);
    else if (p.type === "second") second = Number(p.value);
  }
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return asUtc - Math.floor(utcRef.getTime() / 1000) * 1000;
}

/**
 * Конвертує локальний час у Europe/Kyiv (YYYY-MM-DD HH:mm:ss.SSS) у точний UTC Date,
 * незалежно від TZ сервера (UTC на Vercel/CI) чи браузера.
 */
export function kyivDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): Date {
  const guess = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second, ms)
  );
  const offset1 = getKyivOffsetMs(guess);
  const refined = new Date(guess.getTime() - offset1);
  const offset2 = getKyivOffsetMs(refined);
  return new Date(guess.getTime() - offset2);
}

/**
 * Повертає точні межі календарного місяця (year, month 1..12) [00:00:00.000 .. 23:59:59.999] у Europe/Kyiv.
 */
export function getKyivCalendarMonthRangeForYearMonth(
  year: number,
  month1To12: number
): {
  startDate: Date;
  endDate: Date;
} {
  const lastDay = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  return {
    startDate: kyivDateTimeToUtc(year, month1To12, 1, 0, 0, 0, 0),
    endDate: kyivDateTimeToUtc(year, month1To12, lastDay, 23, 59, 59, 999),
  };
}

/**
 * Повертає точні межі календарного місяця [00:00:00.000 .. 23:59:59.999] у Europe/Kyiv.
 */
export function getKyivCalendarMonthRange(date: Date = new Date()): {
  startDate: Date;
  endDate: Date;
} {
  const [year, month] = getKyivMonthKey(date).split("-").map(Number);
  return getKyivCalendarMonthRangeForYearMonth(year, month);
}

/**
 * Зсуває дату на deltaYears років у часовому поясі Europe/Kyiv без переповнення 29 лютого (2028-02-29 -> 2027-02-28).
 */
export function shiftKyivDateByYears(date: Date, deltaYears: number): Date {
  const parts = kyivDateTimePartsFormatter.formatToParts(date);
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const p of parts) {
    if (p.type === "year") year = Number(p.value);
    else if (p.type === "month") month = Number(p.value);
    else if (p.type === "day") day = Number(p.value);
    else if (p.type === "hour") hour = Number(p.value);
    else if (p.type === "minute") minute = Number(p.value);
    else if (p.type === "second") second = Number(p.value);
  }
  const targetYear = year + deltaYears;
  const maxDayInTargetMonth = new Date(
    Date.UTC(targetYear, month, 0)
  ).getUTCDate();
  const clampedDay = Math.min(day, maxDayInTargetMonth);
  const ms = date.getUTCMilliseconds();
  return kyivDateTimeToUtc(
    targetYear,
    month,
    clampedDay,
    hour,
    minute,
    second,
    ms
  );
}
