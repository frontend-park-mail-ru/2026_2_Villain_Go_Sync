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
  await page.locator('[name=skills]').fill('Go, PostgreSQL');
  await page.locator('[data-step]').nth(3).click();
  const review = page.getByRole('region', { name: 'Предпросмотр резюме' });
  await expect(review.locator('[data-summary=experience]')).toHaveText('Разработчик · ТехЛаб Другой опыт');
  await expect(review.locator('[data-summary=education]')).toHaveText('МГТУ · 2027');
  await expect(review.locator('[data-summary=salary]')).toHaveText(/от 220\s000,5 ₽/);
  await expect(page.locator('.editor__preview')).toContainText('Москва · Удалённо');
  await expect(page.getByRole('list', { name: 'Навыки' }).getByRole('listitem')).toHaveText(['Go', 'PostgreSQL']);
});
