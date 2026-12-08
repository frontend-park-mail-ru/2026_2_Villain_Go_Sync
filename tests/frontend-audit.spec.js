import { expect, test } from '@playwright/test';

test('приём откликов открыт до конца указанного дня', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 8, 23, 55));
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/me') { return route.fulfill({ json: { data: { id: 7, role: 'seeker' } } }); }
    if (path === '/api/vacancies') {
      return route.fulfill({ json: { data: [{ id: 2, employer_id: 8, title: 'Вакансия со сроком', apply_until: '2026-12-08' }] } });
    }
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
  await expect(page.getByText('Приём откликов до 8 декабря 2026')).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('Приём откликов до 8 декабря 2026')).toBeVisible();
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

test('сброс вакансии удаляет фильтр из адреса и не возвращается после перезагрузки', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = path === '/api/me' ? { id: 8, role: 'employer' }
      : path === '/api/employer/vacancies' ? [{ id: 4, title: 'Аналитик' }, { id: 5, title: 'Инженер' }] : [];
    return route.fulfill({ json: { data } });
  });
  await page.goto('/applicants?vacancy=4');
  const field = page.getByRole('combobox', { name: 'Вакансия' });
  await expect(field).toHaveValue('4');
  await field.selectOption('5');
  await expect(page).toHaveURL('/applicants?vacancy=5');
  await page.getByRole('button', { name: 'Сбросить', exact: true }).click();
  await expect(page).toHaveURL('/applicants');
  await page.reload();
  await expect(field).toHaveValue('');
});

test('фильтры по откликам работают при недоступных счётчиках, в том числе с сортировкой по названию', async ({ page }) => {
  const filters = [];
  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/employer/applications') { return route.fulfill({ status: 503 }); }
    let data = [];
    if (pathname === '/api/me') { data = { id: 8, role: 'employer' }; }
    if (pathname === '/api/employer/vacancies') {
      const usage = searchParams.get('applications');
      filters.push(usage);
      const matched = [{ id: 1, title: 'Инженер' }, { id: 2, title: 'Аналитик' }];
      data = { items: usage === 'none' ? matched : [...matched, { id: 3, title: 'Разработчик' }], pagination: { next_cursor: null } };
    }
    return route.fulfill({ json: { data } });
  });
  await page.goto('/my/vacancies');
  await expect(page.getByRole('link', { name: 'Разработчик' })).toBeVisible();
  await page.getByRole('button', { name: 'Фильтры' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Нет откликов' }).check();
  await dialog.getByRole('combobox', { name: 'Сортировка' }).selectOption('title');
  await dialog.getByRole('button', { name: 'Показать вакансии' }).click();
  await expect(page.locator('.vacancy-card .card-link')).toHaveText(['Аналитик', 'Инженер']);
  expect(filters).toEqual([null, 'none']);
});
