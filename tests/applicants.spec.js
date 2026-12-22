import { test, expect } from '@playwright/test';

for (const role of ['seeker', 'employer']) {
  test(`карточка отклика прекращает читать список после совпадения: ${role}`, async ({ page }) => {
    let pages = 0;
    await page.route('**/api/**', (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname === '/api/me') {
        return route.fulfill({ json: { data: { id: 4, role } } });
      }
      if (pathname === `/api/${role}/applications`) {
        pages++;
        const cursor = searchParams.get('cursor');
        const id = cursor ? 2 : 1;
        const items = [{ id, application_id: id, vacancy_title: 'Нужная вакансия', first_name: 'Иван', status: 'created' }];
        return route.fulfill({ json: { data: { items, pagination: { next_cursor: cursor ? 'later' : 'next' } } } });
      }
      return route.fulfill({ json: { data: [] } });
    });
    await page.goto(role === 'seeker' ? '/my/applications/2' : '/applicants/2');
    await expect(page.getByRole('heading', { name: role === 'seeker' ? 'Нужная вакансия' : 'Иван', exact: true })).toBeVisible();
    expect(pages).toBe(2);
  });
}

test('ссылка из вакансии без откликов не показывает кандидатов на другие вакансии', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = path === '/api/me' ? { id: 4, role: 'employer' } : path === '/api/employer/applications' ? [{
      application_id: 1, vacancy_id: 1, vacancy_title: 'Другая вакансия',
      first_name: 'Иван', last_name: 'Петров', status: 'created',
    }] : [];
    return route.fulfill({ json: { data } });
  });

  await page.goto('/applicants?vacancy=2');
  await expect(page.getByRole('combobox', { name: 'Вакансия' })).toHaveValue('2');
  await expect(page.getByRole('heading', { name: 'По вашему запросу ничего не найдено' })).toBeVisible();
  await expect(page.getByText('Иван Петров')).toHaveCount(0);
});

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
    await expect(page.getByRole('button', { name: 'Карточки' })).toHaveAttribute('aria-pressed', 'true');
    await expect(results.locator('.card-grid .applicant-card_skeleton')).toHaveCount(3);

    await page.getByRole('button', { name: 'Доска' }).click();
    await expect(results.locator('.pipeline .applicant-card_skeleton')).toHaveCount(1);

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

test('в списке этапы различаются цветом, а в карточках видны дата и наличие письма', async ({ page }) => {
  const stages = [
    ['created', 'Новый', 'rgb(37, 99, 199)'],
    ['reviewing', 'Рассмотрение', 'rgb(36, 122, 120)'],
    ['interview', 'Собеседование', 'rgb(169, 70, 11)'],
    ['offer', 'Предложение', 'rgb(27, 96, 95)'],
    ['rejected', 'Отклонён', 'rgb(180, 35, 44)'],
  ];
  const applicants = stages.map(([status], index) => ({
    application_id: index + 1, vacancy_id: 1, vacancy_title: 'Разработчик', resume_title: 'Frontend',
    first_name: 'Иван', last_name: 'Петров', status, applied_at: index === 4 ? '' : '2026-11-07T10:00:00',
    cover_letter: index === 0 ? 'Интересует вакансия' : null,
  }));
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = path === '/api/me' ? { id: 4, role: 'employer' } : path === '/api/employer/applications' ? applicants : [];
    return route.fulfill({ json: { data } });
  });
  await page.goto('/applicants');
  await page.getByRole('button', { name: 'Список', exact: true }).click();
  for (const [, label, color] of stages) {
    await expect(page.getByRole('table').getByText(label, { exact: true })).toHaveCSS('color', color);
  }
  await page.getByRole('button', { name: 'Карточки' }).click();
  const cards = page.locator('.applicant-card');
  await expect(cards.first().getByText('Отклик: 7 ноября')).toBeVisible();
  await expect(cards.last()).not.toContainText('Отклик:');
  await expect(cards.nth(1).getByText('Без сопроводительного письма')).toBeVisible();
  await cards.first().getByText('Есть сопроводительное письмо').click();
  await expect(cards.first().getByText('Интересует вакансия')).toBeVisible();
});

test('на телефоне отклики сгруппированы по одному этапу и меняются из карточки доски', async ({ page }) => {
  const applicant = {
    application_id: 1, vacancy_id: 1, vacancy_title: 'Разработчик', resume_title: 'Frontend',
    first_name: 'Иван', last_name: 'Петров', status: 'created', applied_at: '2026-11-07T10:00:00Z',
  };
  let saved;
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url());
    let data = [];
    if (pathname === '/api/me') { data = { id: 4, role: 'employer' }; }
    if (pathname === '/api/employer/applications') { data = [applicant]; }
    if (pathname === '/api/employer/applications/1/status') {
      saved = route.request().postDataJSON();
      data = { status: saved.status, status_changed_at: '2026-11-08T10:00:00Z' };
    }
    return route.fulfill({ json: { data } });
  });

  await page.goto('/applicants');
  await expect(page.getByRole('button', { name: 'Карточки' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Доска' }).click();
  const stage = page.getByRole('combobox', { name: 'Этап отклика' });
  await expect(stage).toHaveValue('new');
  await expect(page.locator('.pipeline')).toHaveCount(1);
  await stage.selectOption('interview');
  await expect(page.getByText('На этом этапе пока нет откликов')).toBeVisible();
  await stage.selectOption('new');

  await page.getByRole('button', { name: 'Изменить этап' }).click();
  const dialog = page.getByRole('dialog', { name: 'Изменить этап отклика' });
  await dialog.getByRole('combobox', { name: 'Изменить этап' }).selectOption('interview');
  await dialog.getByRole('button', { name: 'Сохранить этап' }).click();
  await expect(dialog).toHaveCount(0);
  expect(saved).toEqual({ status: 'interview', comment: '' });
  await expect(stage.getByRole('option', { name: 'Новые (0)' })).toHaveCount(1);
  await expect(stage.getByRole('option', { name: 'Собеседование (1)' })).toHaveCount(1);
  await stage.selectOption('interview');
  await expect(page.getByRole('link', { name: 'Иван Петров' })).toBeVisible();
});

test('отклики открывают приложенное резюме без запросов по каждой вакансии', async ({ page }) => {
  const requests = [];
  await page.route('**/api/**', async (route) => {
    const { pathname: path, searchParams } = new URL(route.request().url());
    requests.push(path);
    let data = [];
    if (path === '/api/me') {
      data = { id: 4, role: 'employer' };
    }
    if (path === '/api/employer/applications') {
      const applicants = Array.from({ length: 13 }, (_, index) => ({
        application_id: index + 1, vacancy_id: 1, vacancy_title: 'Разработчик',
        seeker_id: 5, resume_id: 9, resume_title: 'Frontend', first_name: 'Иван', last_name: 'Петров',
        status: 'created', applied_at: '2026-11-07T10:00:00Z', cover_letter: '<script>Привет</script>',
      }));
      const append = searchParams.has('cursor');
      data = { items: append ? applicants.slice(12) : applicants.slice(0, 12), pagination: { next_cursor: append ? null : 'next', total: 13 } };
    }
    if (path === '/api/resumes/9') {
      data = { id: 9, seeker_id: 5, title: 'Frontend', description: 'Опыт разработки' };
    }
    await route.fulfill({ json: { data } });
  });
  await page.goto('/applicants');
  await expect(page.locator('.pipeline_new h2 span')).toHaveText('12');
  await page.getByRole('button', { name: 'Карточки' }).click();
  const resumes = page.getByRole('link', { name: 'Смотреть резюме' });
  await expect(resumes).toHaveCount(12);
  await page.getByRole('button', { name: 'Показать ещё', exact: true }).click();
  await expect(resumes).toHaveCount(13);
  const lastCard = page.locator('.applicant-card').last();
  await lastCard.getByText('Сопроводительное письмо').click();
  await expect(lastCard.getByText('<script>Привет</script>', { exact: true })).toBeVisible();
  await resumes.last().click();
  await expect(page).toHaveURL('/resumes/9');
  await expect(page.getByText('Опыт разработки')).toBeVisible();
  expect(requests.filter((path) => path === '/api/employer/vacancies')).toHaveLength(1);
  expect(requests).not.toContain('/api/vacancies/1');
});

test('поиск откликов передаёт запрос, вакансию, период и курсор', async ({ page }) => {
  const query = 'Go & RPC';
  const cursor = 'next+/=';
  const appliedAt = '2026-11-08T10:00:00Z';
  await page.clock.setFixedTime(new Date('2026-11-08T12:00:00Z'));
  const applicants = ['Анна', 'Иван'].map((firstName, index) => ({
    application_id: index + 1, vacancy_id: index + 1, vacancy_title: `Вакансия ${index + 1}`,
    first_name: firstName, last_name: 'Ли', resume_title: 'Резюме', status: 'created',
    applied_at: appliedAt, status_history: [{ status: 'created', status_changed_at: appliedAt }],
  }));
  const requests = [];
  let failedNext = false;
  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    let data = [];
    if (pathname === '/api/me') { data = { id: 4, role: 'employer' }; }
    if (pathname === '/api/employer/applications' || pathname === '/api/vacancies/2/applicants') {
      const term = searchParams.get('query');
      const next = searchParams.get('cursor');
      requests.push({ pathname, term, next, from: searchParams.get('applied_from'), to: searchParams.get('applied_to') });
      if (next && !failedNext) {
        failedNext = true;
        return route.fulfill({ status: 503, json: { error: 'temporarily unavailable' } });
      }
      const paginated = pathname === '/api/employer/applications' && term === query && !next;
      const items = !term && pathname === '/api/employer/applications' ? applicants
        : term && term !== query ? [] : paginated ? applicants.slice(0, 1) : applicants.slice(1);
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
  const more = page.getByRole('button', { name: 'Показать ещё', exact: true });
  await expect(more).toBeVisible();
  expect(requests).toHaveLength(2);
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toHaveCount(0);
  await more.click();
  await expect(page.getByText('Не удалось загрузить остальные результаты')).toBeVisible();
  await expect(content.getByRole('link', { name: 'Анна Ли' })).toBeVisible();
  await more.press('Enter');
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeFocused();
  await expect(more).toBeHidden();
  await expect(content).toHaveAttribute('aria-busy', 'false');
  await expect(content.getByRole('link', { name: 'Анна Ли' })).toBeVisible();
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeVisible();
  expect(requests.slice(1)).toEqual([
    { pathname: '/api/employer/applications', term: query, next: null, from: null, to: null },
    { pathname: '/api/employer/applications', term: query, next: cursor, from: null, to: null },
    { pathname: '/api/employer/applications', term: query, next: cursor, from: null, to: null },
  ]);

  await page.getByRole('combobox', { name: 'Вакансия' }).selectOption('2');
  await expect.poll(() => requests.at(-1)).toEqual({ pathname: '/api/vacancies/2/applicants', term: query, next: null, from: null, to: null });
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeVisible();
  await expect(content.getByRole('link', { name: 'Анна Ли' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Период' }).selectOption('7');
  await expect.poll(() => requests.at(-1)).toEqual({
    pathname: '/api/vacancies/2/applicants', term: query, next: null, from: '2026-11-02', to: '2026-11-08',
  });
  await expect(content.getByRole('link', { name: 'Иван Ли' })).toBeVisible();

  await search.clear();
  await expect.poll(() => requests.at(-1)).toEqual({
    pathname: '/api/vacancies/2/applicants', term: null, next: null, from: '2026-11-02', to: '2026-11-08',
  });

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

for (const detail of [false, true]) {
  test(`скелетон до получения данных — ${detail ? 'история отклика' : 'мои отклики'}`, async ({ page }) => {
    const pending = Promise.withResolvers();
    await page.route('**/api/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      let data = [];
      if (pathname === '/api/me') { data = { id: 4, role: 'seeker' }; }
      if (pathname === '/api/seeker/applications') {
        await pending.promise;
        data = [{
          id: 2, vacancy_id: 9, vacancy_title: 'Разработчик', company_name: 'Студия', resume_title: 'Go',
          status: 'created', created_at: '2026-11-07T10:00:00Z',
        }];
      }
      await route.fulfill({ json: { data } });
    });

    const content = page.locator('.my-applications');
    try {
      await page.goto(detail ? '/my/applications/2' : '/my/applications');
      await expect(content.getByRole('status')).toHaveText(detail ? 'Загрузка отклика…' : 'Загрузка откликов…');
      if (detail) {
        await expect(content.locator('.my-application__summary .skeleton').first()).toBeVisible();
        await expect(content.locator('.my-application__timeline .skeleton').first()).toBeVisible();
        await expect(content.locator('.my-application__columns .my-application__fields .skeleton').first()).toBeVisible();
      } else {
        await expect(content.getByRole('searchbox')).toBeEditable();
        await expect(content.locator('[data-application-results]')).toHaveAttribute('aria-busy', 'true');
        await expect(content.locator('.card-grid .application-skeleton__logo')).toHaveCount(6);
      }
      for (const width of [1366, 360]) {
        await page.setViewportSize({ width, height: 1000 });
        await expect(content.locator('.skeleton').first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    } finally {
      pending.resolve();
    }
    await expect(content.getByRole('heading', { name: 'Разработчик' })).toBeVisible();
    await expect(content.locator('.skeleton')).toHaveCount(0);
    await expect(content.locator('[aria-busy="true"]')).toHaveCount(0);
  });
}

test('мои отклики совмещают серверный поиск и группу статусов и показывают историю', async ({ page }) => {
  const createdAt = '2026-11-10T12:00:00Z';
  const interviewAt = '2026-11-11T12:00:00Z';
  const rejectedAt = '2026-11-12T12:00:00Z';
  const created = { status: 'created', status_changed_at: createdAt, status_comment: null, reason_code: null };
  const interview = { ...created, status: 'interview', status_changed_at: interviewAt, status_comment: 'Приглашение на собеседование' };
  const rejected = { ...created, status: 'rejected', status_changed_at: rejectedAt, reason_code: 'skills_mismatch', status_comment: '<b>Не подошёл опыт</b>' };
  const inProgress = {
    id: 1, vacancy_id: 11, vacancy_title: 'Разработчик', company_name: 'Студия & Go', resume_title: 'Go',
    created_at: createdAt, ...interview, status_history: [created, interview],
  };
  const second = { ...inProgress, id: 2, vacancy_id: 12, vacancy_title: 'Инженер' };
  const completed = { ...inProgress, id: 3, vacancy_id: 13, vacancy_title: 'Тестировщик', ...rejected, status_history: [created, interview, rejected] };
  const cursor = 'next+/=';
  const requests = [];
  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/me') { return route.fulfill({ json: { data: { id: 7, role: 'seeker' } } }); }
    if (pathname !== '/api/seeker/applications') { return route.fulfill({ status: 404 }); }
    const query = searchParams.get('query');
    const group = searchParams.get('status_group');
    const next = searchParams.get('cursor');
    requests.push({ query, group, next });
    const hasMore = group === 'in_progress' && query === 'Студия & Go' && !next;
    const items = query === 'Нет результатов' ? []
      : hasMore ? [inProgress] : next ? [second] : group === 'in_progress' ? [inProgress, second] : [inProgress, second, completed];
    return route.fulfill({ json: { data: { items, pagination: { next_cursor: hasMore ? cursor : null } } } });
  });

  await page.goto('/my/applications');
  await expect(page.getByRole('heading', { name: 'Тестировщик' })).toBeVisible();
  const inProgressFilter = page.getByRole('button', { name: 'В процессе' });
  await inProgressFilter.click();
  await expect(inProgressFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Тестировщик' })).toHaveCount(0);
  const search = page.getByRole('searchbox');
  await search.fill('  Студия & Go  ');
  const more = page.getByRole('button', { name: 'Показать ещё', exact: true });
  await expect(more).toBeVisible();
  expect(requests.at(-1)).toEqual({ query: 'Студия & Go', group: 'in_progress', next: null });
  await expect(page.getByRole('heading', { name: 'Инженер' })).toHaveCount(0);
  await more.press('Enter');
  await expect.poll(() => requests.slice(-2)).toEqual([
    { query: 'Студия & Go', group: 'in_progress', next: null },
    { query: 'Студия & Go', group: 'in_progress', next: cursor },
  ]);
  await expect(page.getByRole('heading', { name: 'Разработчик' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Инженер' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'История и подробности: Инженер' })).toBeFocused();
  await expect(more).toBeHidden();

  await page.getByRole('link', { name: 'История и подробности: Инженер' }).click();
  await expect(page).toHaveURL('/my/applications/2');
  await page.goBack();
  await expect(inProgressFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(search).toHaveValue('  Студия & Go  ');

  await search.fill('Нет результатов');
  await expect(page.getByRole('heading', { name: 'Отклики не найдены' })).toBeVisible();
  await expect(search).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
  await expect(search).toBeFocused();
  await page.getByRole('link', { name: 'История и подробности: Тестировщик' }).click();
  const history = page.locator('.my-application__timeline');
  await expect(history.locator('strong')).toHaveText(['Отклик получен', 'Переведён на этап собеседования', 'Отказ']);
  await expect(history.getByText('Приглашение на собеседование')).toBeVisible();
  await expect(history.getByText('Причина отказа — Не подходят профессиональные навыки')).toBeVisible();
  await expect(history.getByText('<b>Не подошёл опыт</b>', { exact: true })).toBeVisible();
  await expect(history.locator('b')).toHaveCount(0);
});
