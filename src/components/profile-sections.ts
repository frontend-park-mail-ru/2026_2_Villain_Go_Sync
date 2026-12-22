import { getWebsiteHref } from '@hirenoon/validation';
import type { DetailRecord, Employer, Seeker } from '../api';
import { experienceRecords, preferredWork } from './career-view';

/**
 * @param company Данные профиля для общих разделов просмотра.
 * @returns Данные для отображения в карточках.
 */
export function companySections(company: Employer) {
  return [
    { title: 'Направления и технологии', subtitle: 'Чем занимается команда', tags: company.technologies },
    { title: 'Команда и культура', subtitle: 'Подходы к работе и ценности', records: company.culture?.map((record) => ({
      title: record.title, caption: record.short_description, text: record.description,
    })) },
    { title: 'Условия и преимущества', subtitle: 'Что получают сотрудники', text: company.benefits },
  ];
}

/**
 * @param seeker Данные профиля для общих разделов просмотра.
 * @returns Данные для отображения в карточках.
 */
export function seekerSections(seeker: Seeker) {
  return [
    { title: 'Желаемая работа', subtitle: 'Предпочтения кандидата по работе', values: preferredWork(seeker) },
    { title: 'Опыт работы', subtitle: 'Предыдущие места работы и опыт кандидата', records: experienceRecords(seeker.experience_items) },
    { title: 'Образование и курсы', subtitle: 'Образование и дополнительное обучение', records: educationRecords(seeker.education_items) },
    { title: 'Навыки', subtitle: 'Профессиональные компетенции', tags: seeker.skills },
    { title: 'Портфолио и проекты', subtitle: 'Проекты и выполненные задачи кандидата', records: seeker.projects?.map((record) => ({
      title: [record.title, record.url].filter(Boolean).join(' · '),
      href: typeof record.url === 'string' ? getWebsiteHref(record.url) : null,
      text: record.description,
    })) },
  ];
}

/**
 * @param items Записи об образовании в профиле или резюме.
 * @returns Данные для отображения в карточках.
 */
export function educationRecords(items?: DetailRecord[] | null) {
  return items?.map((record) => ({
    title: record.institution, caption: [record.specialization, record.completion_year].filter(Boolean).join(' · '), text: record.record_type,
  }));
}
