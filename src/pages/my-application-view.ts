import { applicationStatuses } from '../components/application-status';

/**
 * @param code Статус из API.
 * @returns Подпись и оформление статуса для соискателя.
 */
export function seekerApplicationStatus(code: string): { type: string; label: string; event?: string } {
  if (code === 'rejected') { return { type: 'rejected', label: 'Отказ', event: 'Отказ' }; }
  if (code === 'offer') { return { type: 'accepted', label: 'Предложение', event: 'Предложение' }; }
  return Object.hasOwn(applicationStatuses, code) ? applicationStatuses[code] : { type: 'unknown', label: 'Неизвестный статус' };
}
