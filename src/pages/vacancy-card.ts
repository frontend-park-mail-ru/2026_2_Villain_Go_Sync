import { formatPublished, formatSalary } from '@hirenoon/format';
import type { Vacancy } from '../api';
import { getCompanyInitial } from '../components/profile-images';
import { formatVacancyDeadline } from '../components/vacancy-deadline';
import { conditions, workLabel } from '../components/work-options';

/**
 * @param vacancy Вакансия из каталога или избранного.
 * @returns Поля для общей карточки вакансии.
 */
export function vacancyCard(vacancy: Vacancy) {
  const { id, title, salary_from: from, salary_to: to, currency, created_at: createdAt, company_name: company, logo_url: logoUrl } = vacancy;
  return {
    conditions: conditions(vacancy), tags: vacancy.categories, level: workLabel('experience_level', vacancy.experience_level),
    deadline: formatVacancyDeadline(vacancy.apply_until),
    company,
    companyInitial: getCompanyInitial(company),
    logoUrl,
    isFavorite: vacancy.is_favorite,
    id,
    title,
    salary: formatSalary(from, to, currency),
    hasSalary: (from !== null && from !== undefined) || (to !== null && to !== undefined),
    published: formatPublished(createdAt),
  };
}
