import { applicationStatuses } from '../components/application-status';

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/**
 * @param value Дата события из API.
 * @param withTime Показывать время события.
 * @returns Подпись даты или пустая строка.
 */
export function applicationDate(value: string, withTime = false): string {
  const date = Date.parse(value);
  if (!Number.isFinite(date)) { return ''; }
  return (withTime ? dateTimeFormat : dateFormat).format(date).replace(/\s+г\.$/u, '');
}

/**
 * @param code Статус из API.
 * @returns Подпись и оформление статуса для соискателя.
 */
export function seekerApplicationStatus(code: string): { type: string; label: string; event?: string } {
  if (code === 'rejected') { return { type: 'rejected', label: 'Отказ', event: 'Отказ' }; }
  if (code === 'offer') { return { type: 'accepted', label: 'Предложение', event: 'Предложение' }; }
  return Object.hasOwn(applicationStatuses, code) ? applicationStatuses[code] : { type: 'unknown', label: 'Неизвестный статус' };
}
