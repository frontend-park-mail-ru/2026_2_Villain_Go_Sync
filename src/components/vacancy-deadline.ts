const calendarDate = /^\d{4}-\d{2}-\d{2}$/;
const dateOptions = { day: 'numeric', month: 'long', year: 'numeric' } as const;
const localDateFormat = new Intl.DateTimeFormat('ru-RU', dateOptions);
const utcDateFormat = new Intl.DateTimeFormat('ru-RU', { ...dateOptions, timeZone: 'UTC' });

/**
 * @param value Срок из API в виде даты или даты со временем.
 * @returns Корректная дата и признак календарного срока.
 */
function readDeadline(value?: string | null): { date: Date; isCalendarDate: boolean } | null {
  if (!value) { return null; }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) { return null; }
  const isCalendarDate = calendarDate.test(value);
  if (isCalendarDate && date.toISOString().slice(0, 10) !== value) { return null; }
  return { date, isCalendarDate };
}

/**
 * Определяет, закончился ли приём откликов. Дата без времени включает весь указанный день.
 * @param value Срок приёма откликов из вакансии.
 * @param now Текущее локальное время.
 * @returns Истёк ли указанный срок.
 */
export function hasVacancyDeadlinePassed(value?: string | null, now = new Date()): boolean {
  const deadline = readDeadline(value);
  if (!deadline) { return false; }
  if (deadline.isCalendarDate) {
    return deadline.date.getTime() < Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  }
  return deadline.date.getTime() <= now.getTime();
}

/**
 * @param value Срок приёма откликов из вакансии.
 * @returns Дата по-русски или пустая строка, если срок отсутствует.
 */
export function formatVacancyDeadline(value?: string | null): string {
  const deadline = readDeadline(value);
  if (!deadline) { return ''; }
  const format = deadline.isCalendarDate ? utcDateFormat : localDateFormat;
  return format.format(deadline.date).replace(/\s+г\.$/u, '');
}
