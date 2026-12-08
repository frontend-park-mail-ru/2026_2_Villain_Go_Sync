const calendarDate = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Определяет, закончился ли приём откликов. Дата без времени включает весь указанный день.
 * @param value Срок приёма откликов из вакансии.
 * @param now Текущее локальное время.
 * @returns Истёк ли указанный срок.
 */
export function hasVacancyDeadlinePassed(value?: string | null, now = new Date()): boolean {
  if (!value) { return false; }
  const deadline = new Date(value);
  if (Number.isNaN(deadline.getTime())) { return false; }
  if (calendarDate.test(value)) {
    if (deadline.toISOString().slice(0, 10) !== value) { return false; }
    return deadline.getTime() < Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  }
  return deadline.getTime() <= now.getTime();
}
