import { test, expect } from '@playwright/test';

test('во время загрузки откликов заглушки соответствуют выбранному виду', async ({ page }) => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data = [];
    if (path === '/api/me') { data = { id: 4, role: 'employer' }; }
    if (path === '/api/employer/applications') {
      await pending;
      data = [{
        application_id: 1, vacancy_id: 1, vacancy_title: 'Разработчик',
        seeker_id: 5, resume_id: 9, resume_title: 'Frontend', first_name: 'Иван', last_name: 'Петров',
        status: 'created', applied_at: '2026-11-07T10:00:00Z',
      }];
    }
    await route.fulfill({ json: { data } });
  });

  const search = page.locator('.applicants__search');
  const status = page.getByRole('status').filter({ hasText: 'Загрузка откликов' });
  const results = page.locator('.applicants__content');
  try {
    await page.goto('/applicants');
    await expect(status).toHaveCount(1);
    await expect(results).toHaveAttribute('aria-busy', 'true');
    await expect(search).toBeVisible();
    await expect(search).toHaveJSProperty('inert', true);
    await expect(results.locator('.pipeline .applicant-card_skeleton')).toHaveCount(5);

    await page.getByRole('button', { name: 'Карточки' }).click();
    await expect(results.locator('.card-grid .applicant-card_skeleton')).toHaveCount(3);

    await page.getByRole('button', { name: 'Список' }).click();
    await expect(results.locator('.applicants__table tbody tr')).toHaveCount(3);
    await expect(results.getByRole('table')).toHaveCount(0);
  } finally {
    release();
  }

  await expect(results.getByRole('table').getByRole('link', { name: 'Иван Петров' })).toBeVisible();
  await expect(results.locator('.skeleton')).toHaveCount(0);
  await expect(results).toHaveAttribute('aria-busy', 'false');
  await expect(status).toHaveCount(0);
  await expect(search).toHaveJSProperty('inert', false);
});

test('отклики открывают приложенное резюме без запросов по каждой вакансии', async ({ page }) => {
  const requests = [];
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    let data = [];
    if (path === '/api/me') {
      data = { id: 4, role: 'employer' };
    }
    if (path === '/api/employer/applications') {
      data = Array.from({ length: 13 }, (_, index) => ({
        application_id: index + 1, vacancy_id: 1, vacancy_title: 'Разработчик',
        seeker_id: 5, resume_id: 9, resume_title: 'Frontend', first_name: 'Иван', last_name: 'Петров',
        status: 'created', applied_at: '2026-11-07T10:00:00Z', cover_letter: '<script>Привет</script>',
      }));
    }
    if (path === '/api/resumes/9') {
      data = { id: 9, seeker_id: 5, title: 'Frontend', description: 'Опыт разработки' };
    }
    await route.fulfill({ json: { data } });
  });
  await page.goto('/applicants');
  await expect(page.locator('.pipeline_new h2 span')).toHaveText('13');
  await page.getByRole('button', { name: 'Карточки' }).click();
  await expect(page.getByRole('link', { name: 'Смотреть резюме' })).toHaveCount(12);
  await page.locator('[data-page="2"]').first().click();
  await expect(page.getByRole('link', { name: 'Смотреть резюме' })).toHaveCount(1);
  await page.getByText('Сопроводительное письмо').click();
  await expect(page.getByText('<script>Привет</script>', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Смотреть резюме' }).click();
  await expect(page).toHaveURL('/resumes/9');
  await expect(page.getByText('Опыт разработки')).toBeVisible();
  expect(requests).not.toContain('/api/employer/vacancies');
});

test('поиск откликов передаёт query и курсор, а при выборе вакансии меняет маршрут', async ({ page }) => {
  const query = 'Go & RPC';
  const cursor = 'next+/=';
  const applicants = ['Анна', 'Иван'].map((firstName, index) => ({
    application_id: index + 1, vacancy_id: index + 1, vacancy_title: `Вакансия ${index + 1}`,
    first_name: firstName, last_name: 'Ли', resume_title: 'Резюме', status: 'created',
    applied_at: new Date().toISOString(),
  }));
  const requests = [];
  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    let data = [];
    if (pathname === '/api/me') { data = { id: 4, role: 'employer' }; }
    if (pathname === '/api/employer/applications' || pathname === '/api/vacancies/2/applicants') {
      const term = searchParams.get('query');
      const next = searchParams.get('cursor');
      requests.push({ pathname, term, next });
      const paginated = pathname === '/api/employer/applications' && term === query && !next;
      const items = !term ? applicants : term !== query ? [] : paginated ? applicants.slice(0, 1) : applicants.slice(1);
      data = { items, pagination: { next_cursor: paginated ? cursor : null } };
    }
    return route.fulfill({ json: { data } });
  });

  await page.goto('/applicants');
  const content = page.locator('.applicants__content');
  await expect(content.getByRole('link', { name: 'Анна Ли' })).toBeVisible();
  const search = page.getByRole('searchbox');
  await search.fill(`  ${query}  `);
  await search.press('Enter');
  await expect.poll(() => requests.length).toBe(3);
  await expect(content).toHaveAttribute('aria-busy', 'false');
  await expect(content.getByRole('link', { name: 'Анна Ли' })).toBeVisible();
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeVisible();
  expect(requests.slice(1)).toEqual([
    { pathname: '/api/employer/applications', term: query, next: null },
    { pathname: '/api/employer/applications', term: query, next: cursor },
  ]);

  await page.getByRole('combobox', { name: 'Вакансия' }).selectOption('2');
  await expect.poll(() => requests.at(-1)).toEqual({ pathname: '/api/vacancies/2/applicants', term: query, next: null });
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeVisible();
  await expect(content.getByRole('link', { name: 'Анна Ли' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Период' }).selectOption('7');
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeVisible();
  expect(requests).toHaveLength(4);

  await search.fill('Без совпадений');
  await expect(content.getByRole('heading', { name: 'По вашему запросу ничего не найдено' })).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить поиск' }).click();
  await expect(search).toHaveValue('');
  await expect(content.getByRole('link', { name: 'Анна Ли' })).toBeVisible();
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeVisible();
});

test('устаревший запрос не подменяет выдачу, а ошибка поиска допускает повтор', async ({ page }) => {
  const first = { application_id: 1, vacancy_id: 1, vacancy_title: 'Вакансия', first_name: 'Анна', last_name: 'Ли', status: 'created' };
  const second = { ...first, application_id: 2, first_name: 'Иван' };
  const delayed = Promise.withResolvers();
  const oldResponse = Promise.withResolvers();
  let failed = false;
  await page.route('**/api/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    let data = [];
    if (pathname === '/api/me') { data = { id: 4, role: 'employer' }; }
    if (pathname === '/api/employer/applications') {
      const query = searchParams.get('query');
      if (query === 'первый') {
        await delayed.promise;
        await route.fulfill({ json: { data: [first] } }).catch(() => {});
        oldResponse.resolve();
        return;
      }
      if (query === 'повтор' && !failed) {
        failed = true;
        return route.fulfill({ status: 503, json: { error: 'temporarily unavailable' } });
      }
      data = query ? [second] : [first, second];
    }
    return route.fulfill({ json: { data } });
  });

  await page.goto('/applicants');
  const content = page.locator('.applicants__content');
  const search = page.getByRole('searchbox');
  await expect(content.getByRole('link', { name: 'Анна Ли' })).toBeVisible();
  try {
    const request = page.waitForRequest((item) => new URL(item.url()).searchParams.get('query') === 'первый');
    await search.fill('первый');
    await request;
    await search.fill('второй');
    await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeVisible();
    delayed.resolve();
    await oldResponse.promise;
    await expect(content.getByRole('link', { name: 'Анна Ли' })).toHaveCount(0);
  } finally { delayed.resolve(); }

  await search.fill('повтор');
  await expect(content.getByRole('heading', { name: 'Не удалось загрузить отклики' })).toBeVisible();
  await expect(search).toHaveValue('повтор');
  await content.getByRole('button', { name: 'Повторить' }).click();
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeVisible();
});
