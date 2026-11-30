import { workLabel } from './work-options';
import type { DetailRecord, Seeker } from '../api';

const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const plural = new Intl.PluralRules('ru');
const DAY_MS = 86_400_000;

interface ProfileRecord {
  title: string;
  caption?: string;
  text?: string;
  href?: string | null;
}

/**
 * @param value Дата в ответе API.
 * @returns Месяц и год или пустая строка при отсутствии даты.
 */
function formatMonth(value: DetailRecord[string] | undefined): string {
  const date = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(date) ? '' : monthFormat.format(date).replace(/\sг\.$/, '');
}

/**
 * @param records Записи об опыте работы из API.
 * @returns Подписи, периоды и обязанности для просмотра.
 */
export function experienceRecords(records?: DetailRecord[] | null): ProfileRecord[] {
  return (records ?? []).map((record) => ({
    title: [record.position_title, record.company_name].filter(Boolean).join(' · '),
    caption: [formatMonth(record.started_on), record.is_current ? 'настоящее время' : formatMonth(record.ended_on)].filter(Boolean).join(' — '),
    text: String(record.achievements ?? ''),
  })).filter(({ title, caption, text }) => title || caption || text);
}

/**
 * Определяет дату через несколько календарных месяцев, учитывая длину последнего месяца.
 * @param start Начало периода в миллисекундах.
 * @param months Количество месяцев после начала.
 * @returns Дата в миллисекундах.
 */
function afterMonths(start: number, months: number): number {
  const date = new Date(start);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.getTime();
}

/**
 * Считает длительность работы, объединяя пересекающиеся периоды.
 * @param records Записи об опыте работы из API.
 * @returns Стаж для краткой подписи профиля.
 */
export function experienceSummary(records?: DetailRecord[] | null): string {
  const monthIndex = (date: Date): number => date.getUTCFullYear() * 12 + date.getUTCMonth();
  const toDay = (time: number): number => Math.floor(time / DAY_MS) * DAY_MS;
  const now = toDay(Date.now());
  const periods = (records ?? []).map(({ started_on, ended_on, is_current }) => ({
    start: toDay(Date.parse(String(started_on))),
    end: is_current ? now : Math.min(toDay(Date.parse(String(ended_on))), now),
  })).filter(({ start, end }) => Number.isFinite(start) && end > start).sort((first, second) => first.start - second.start);
  const merged: typeof periods = [];
  for (const period of periods) {
    const previous = merged.at(-1);
    if (previous && period.start <= previous.end) { previous.end = Math.max(previous.end, period.end); }
    else { merged.push(period); }
  }
  let duration = 0;
  let days = 0;
  for (const { start, end } of merged) {
    days += (end - start) / DAY_MS;
    let whole = monthIndex(new Date(end)) - monthIndex(new Date(start));
    if (afterMonths(start, whole) > end) { whole--; }
    const anniversary = afterMonths(start, whole);
    duration += whole + (end - anniversary) / (afterMonths(start, whole + 1) - anniversary);
  }
  const months = Math.floor(duration);
  if (!months && days) {
    const dayWord = { one: 'день', few: 'дня', many: 'дней', other: 'дня', zero: 'дней', two: 'дня' }[plural.select(days)];
    return `${days} ${dayWord} опыта`;
  }
  const years = Math.floor(months / 12);
  const yearWord = { one: 'год', few: 'года', many: 'лет', other: 'лет', zero: 'лет', two: 'года' }[plural.select(years)];
  const parts = [years ? `${years} ${yearWord}` : '', months % 12 ? `${months % 12} мес.` : ''].filter(Boolean);
  return parts.length ? parts.join(' ') + ' опыта' : '';
}

/**
 * @param seeker Публичные данные соискателя.
 * @returns Должность, города и формат для блока «Желаемая работа».
 */
export function preferredWork(seeker: Seeker): { label: string; value: string }[] {
  return [
    { label: 'Желаемая должность', value: seeker.preferred_position ?? '' },
    { label: 'Желаемые города', value: seeker.preferred_cities ?? '' },
    { label: 'Формат работы', value: workLabel('work_format', seeker.work_format) },
  ].filter(({ value }) => value.trim());
}

/**
 * @param seeker Данные профиля соискателя, если профиль доступен.
 * @returns Только контакты для связи с кандидатом.
 */
export function seekerContacts(seeker?: Seeker | null): { label: string; value: string }[] {
  return [
    { label: 'Телефон', value: seeker?.phone?.trim() || 'Не указан' },
    { label: 'Контактная почта', value: seeker?.contact_email?.trim() || 'Не указана' },
    { label: 'Мессенджер', value: seeker?.messenger?.trim() || 'Не указан' },
  ];
}
