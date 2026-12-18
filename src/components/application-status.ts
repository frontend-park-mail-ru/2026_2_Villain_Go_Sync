import type { Applicant } from '../api';

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const plural = new Intl.PluralRules('ru');
const countLabels = { one: 'отклик', few: 'отклика', many: 'откликов', other: 'откликов', zero: 'откликов', two: 'отклика' };

const rejectionReasons: Record<string, string> = {
  insufficient_experience: 'Недостаточный опыт',
  skills_mismatch: 'Не подходят профессиональные навыки',
  salary_mismatch: 'Зарплатные ожидания',
  work_format_mismatch: 'Формат работы',
  location_mismatch: 'Местоположение',
  candidate_declined: 'Отказ кандидата',
  other: 'Другая причина',
};

/** Этапы отклика из текущего API и ранее созданных записей. */
export const applicationStatuses: Record<string, { type: string; label: string; event?: string }> = {
  pending: { type: 'new', label: 'Новый' },
  created: { type: 'new', label: 'Новый' },
  reviewing: { type: 'viewed', label: 'Рассмотрение', event: 'Начато рассмотрение' },
  offer: { type: 'accepted', label: 'Предложение', event: 'Переведён на этап предложения' },
  viewed: { type: 'viewed', label: 'Просмотрен', event: 'Отклик просмотрен' },
  interview: { type: 'interview', label: 'Собеседование', event: 'Переведён на этап собеседования' },
  accepted: { type: 'accepted', label: 'Принят', event: 'Кандидат принят' },
  rejected: { type: 'rejected', label: 'Отклонён', event: 'Кандидату отказано' },
};

/**
 * @param count Количество откликов.
 * @returns Подпись с правильным склонением, например «2 отклика».
 */
export function formatApplicationCount(count: number): string {
  return `${count} ${countLabels[plural.select(count)]}`;
}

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
 * @param code Код причины из API.
 * @returns Подпись известной причины отказа.
 */
export function rejectionReasonLabel(code?: string | null): string {
  return code && Object.hasOwn(rejectionReasons, code) ? rejectionReasons[code] : '';
}

/**
 * @param application История и последний статус из API.
 * @param appliedAt Дата отправки отклика для ответов без истории.
 * @returns События в хронологическом порядке.
 */
export function applicationHistory(
  application: Pick<Applicant, 'status' | 'status_history' | 'status_changed_at' | 'reason_code' | 'status_comment'>,
  appliedAt: string,
) {
  const history = application.status_history?.length ? application.status_history : [
    { status: 'created', status_changed_at: appliedAt, reason_code: null, status_comment: null },
    ...(['created', 'pending'].includes(application.status) ? [] : [{
      status: application.status, status_changed_at: application.status_changed_at ?? '',
      reason_code: application.reason_code, status_comment: application.status_comment,
    }]),
  ];
  return history.map(({ status, status_changed_at: timestamp, reason_code, status_comment: comment }) => {
    const stage = Object.hasOwn(applicationStatuses, status) ? applicationStatuses[status] : undefined;
    return {
      code: status, type: stage?.type,
      title: stage?.type === 'new' ? 'Отклик получен' : stage?.event ?? stage?.label ?? 'Неизвестный статус',
      timestamp, date: applicationDate(timestamp, true),
      reason: status === 'rejected' ? rejectionReasonLabel(reason_code) : '', comment,
    };
  });
}
