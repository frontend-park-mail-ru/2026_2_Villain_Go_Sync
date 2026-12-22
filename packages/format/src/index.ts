const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const publicationDateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short' });

const CURRENCY_SIGNS: Record<string, string> = { RUB: '₽', USD: '$', EUR: '€' };

/**
 * Форматирует вилку зарплаты.
 * @param from Зарплата от; `null`, если не указана.
 * @param to Зарплата до; `null`, если не указана.
 * @param currency Код валюты: RUB, USD или EUR; без него — рубли.
 * @returns Например, `220 000 – 300 000 ₽`, `От 220 000 ₽` или `Зарплата не указана`.
 */
export function formatSalary(from: number | null, to: number | null, currency = 'RUB'): string {
  from ??= null;
  to ??= null;

  const sign = CURRENCY_SIGNS[currency] ?? currency;

  if (from !== null && to !== null && from !== to) {
    return `${numberFormat.format(from)} – ${numberFormat.format(to)} ${sign}`;
  }

  if (from !== null && to !== null) {
    return `${numberFormat.format(from)} ${sign}`;
  }

  if (from !== null) {
    return `От ${numberFormat.format(from)} ${sign}`;
  }

  if (to !== null) {
    return `До ${numberFormat.format(to)} ${sign}`;
  }

  return 'Зарплата не указана';
}

/**
 * Сравнивает дни публикации по местному календарю пользователя.
 * @param isoDate Дата публикации в формате ISO 8601.
 * @returns «Сегодня», «Вчера», короткая дата или пустая строка для некорректной даты.
 */
export function formatPublished(isoDate: string): string {
  const date = new Date(isoDate);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return 'Сегодня';
  }

  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return 'Вчера';
  }

  return publicationDateFormat.format(date);
}
