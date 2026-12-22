import { test, expect } from '@playwright/test';

test('предпросмотр резюме показывает структурированные записи и сохраняет текстовый опыт', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = {
      '/api/me': { id: 5, role: 'seeker' },
      '/api/seekers/5': { user_id: 5, first_name: 'Анна' },
    }[path] ?? [];
    return route.fulfill({ json: { data } });
  });
  await page.goto('/resumes/new');
  await page.locator('[name=title]').fill('Go-разработчик');
  await page.locator('[name=target_position]').fill('Разработчик');
  await page.locator('[name=salary_from]').fill('220000.50');
  await page.locator('[name=city]').fill('Москва');
  await page.locator('[name=work_format]').selectOption('remote');
  await page.locator('[data-step]').nth(1).click();
  await page.getByRole('button', { name: 'Добавить место работы' }).click();
  await page.locator('[data-record-field=company_name]').fill('ТехЛаб');
  await page.locator('[data-record-field=position_title]').fill('Разработчик');
  await page.locator('[name=experience]').fill('Другой опыт');
  await page.getByRole('button', { name: 'Добавить образование' }).click();
  await page.locator('[data-record-field=institution]').fill('МГТУ');
  await page.locator('[data-record-field=completion_year]').fill('2027');
  await page.locator('[data-step]').nth(2).click();
  await page.locator('#resume-skill').fill('Go, PostgreSQL');
  await page.locator('#resume-skill').press('Enter');
  await page.locator('[data-step]').nth(3).click();
  const review = page.getByRole('region', { name: 'Предпросмотр резюме' });
  await expect(review.locator('[data-summary=experience]')).toHaveText('Разработчик · ТехЛаб Другой опыт');
  await expect(review.locator('[data-summary=education]')).toHaveText('МГТУ · 2027');
  await expect(review.locator('[data-summary=salary]')).toHaveText(/от 220\s000,5 ₽/);
  await expect(page.locator('.editor__preview')).toContainText('Москва · Удалённо');
  await expect(page.getByRole('list', { name: 'Навыки' }).getByRole('listitem')).toHaveText(['Go', 'PostgreSQL']);
});

test('проверка вакансии показывает условия и дедлайн, а карточка реагирует на изменения', async ({ page }) => {
  const vacancy = {
    id: 9, employer_id: 8, company_name: 'Пример Плюс', title: 'Go-разработчик',
    description: 'Разработка сервисов на Go', responsibilities: 'Разработка API', requirements: 'Знание Go',
    salary_from: 220000, salary_to: 300000, currency: 'RUB', city: 'Москва', work_format: 'hybrid',
    employment_type: 'full', work_schedule: '5_2', experience_level: '1_3', apply_until: '2026-12-30',
    work_hours: '09:00–18:00', office_address: 'Большая Тульская, 13', offer: 'ДМС и обучение', categories: ['ИТ'],
  };
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = {
      '/api/me': { id: 8, role: 'employer' },
      '/api/employers/8': { user_id: 8, company_name: 'Пример Плюс' },
      '/api/vacancies/9': vacancy,
      '/api/vacancy-categories': [{ id: 1, name: 'ИТ' }, { id: 2, name: 'Аналитика' }],
    }[path] ?? [];
    return route.fulfill({ json: { data } });
  });
  await page.goto('/vacancies/new');
  const preview = page.locator('.editor__preview');
  await expect(page.getByRole('heading', { name: 'Создание вакансии', exact: true })).toBeVisible();
  await expect(preview.getByText('Приём откликов до')).toHaveCount(0);
  await page.goto('/vacancies/9/edit');
  await page.locator('[data-category-picker] summary').click();
  await page.getByRole('checkbox', { name: 'Аналитика' }).check();
  await page.locator('[data-step]').nth(1).click();
  await page.locator('[name=salaryFrom]').fill('240000');
  await expect(preview).toContainText(/240\s000\s–\s300\s000 ₽/);
  await expect(preview).toContainText('Москва · Гибрид');
  await expect(preview).toContainText('Полная · 5/2');
  await expect(preview).toContainText('Опыт: 1–3 года');
  await expect(preview).toContainText('Приём откликов до 30 декабря 2026');
  await expect(preview.getByRole('list', { name: 'Направления' }).getByRole('listitem')).toHaveText(['ИТ', 'Аналитика']);
  await page.locator('[data-step]').nth(3).click();
  const review = page.getByRole('region', { name: 'Проверка вакансии' });
  await expect(review).toContainText('Срок приёма откликов · Только просмотр');
  await expect(review).toContainText('09:00–18:00');
  await expect(review).toContainText('Большая Тульская, 13');
  await expect(review).toContainText('ДМС и обучение');
});
