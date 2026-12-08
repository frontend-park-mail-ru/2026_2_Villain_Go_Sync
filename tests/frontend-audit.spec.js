import { expect, test } from '@playwright/test';

test('приём откликов открыт до конца указанного дня', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 8, 23, 55));
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/me') { return route.fulfill({ json: { data: { id: 7, role: 'seeker' } } }); }
    if (path.startsWith('/api/vacancies/')) {
      return route.fulfill({ json: { data: {
        id: Number(path.split('/').at(-1)), employer_id: 8, title: 'Вакансия со сроком',
        apply_until: path.endsWith('/1') ? '2026-12-07' : '2026-12-08',
      } } });
    }
    return route.fulfill({ json: { data: [] } });
  });

  await page.goto('/vacancies/1');
  await expect(page.getByText('Приём откликов завершён', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Откликнуться' })).toHaveCount(0);
  await page.goto('/vacancies/2');
  await expect(page.getByRole('button', { name: 'Откликнуться' })).toBeEnabled();
});

for (const role of ['employer', 'seeker']) {
  test(`очистка поля сразу возвращает всю выдачу: ${role}`, async ({ page }) => {
    const vacancies = role === 'employer';
    const records = [{ id: 1, title: 'Аналитик' }, { id: 2, title: 'Инженер' }];
    await page.route('**/api/**', (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      let data = [];
      if (pathname === '/api/me') { data = { id: 8, role }; }
      if (pathname === (vacancies ? '/api/employer/vacancies' : '/api/resumes')) {
        data = records.filter(({ title }) => !searchParams.has('query') || title.includes(searchParams.get('query')));
      }
      return route.fulfill({ json: { data } });
    });
    await page.goto(vacancies ? '/my/vacancies' : '/resumes');
    const field = page.getByRole('searchbox');
    const engineer = page.getByRole('link', { name: 'Инженер' });
    await expect(engineer).toBeVisible();
    await field.fill('Аналитик');
    await field.press('Enter');
    await expect(engineer).toHaveCount(0);
    await field.clear();
    await expect(engineer).toBeVisible();
  });
}
