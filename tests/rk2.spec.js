import { saveEditor } from './editor-steps.js';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/**
 * Подменяет API состоянием для независимой проверки сценариев РК2.
 * @param {import('@playwright/test').Page} page Страница браузера.
 * @param {string} role Роль пользователя.
 * @returns {Promise<object>} Состояние запросов.
 */
async function mockAPI(page, role) {
  const state = { documents: [], applications: [], applicants: [], appliedVacancies: [], writes: [] };
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    let data = [];
    if (path.endsWith('/avatar') || path.endsWith('/logo')) { return route.fulfill({ status: 404 }); }
    if (path === '/api/me') { data = { id: 5, role }; }
    else if (path.startsWith('/api/seekers/') || path.startsWith('/api/employers/')) {
      data = { user_id: 5, first_name: 'Иван', last_name: 'Петров', company_name: 'Компания', phone: '+79990000000', website: 'https://example.com', description: 'Описание профиля' };
    } else if (path.endsWith('/applications') && method === 'POST') {
      state.applications.push(request.postDataJSON());
      state.appliedVacancies.push({ vacancy_id: Number(path.split('/')[3]) });
    } else if (/^\/api\/vacancies\/\d+\/applicants$/.test(path)) {
      const vacancyId = Number(path.split('/')[3]);
      data = state.applicants.filter((applicant) => applicant.vacancy_id === vacancyId);
    } else if (/\/api\/(vacancies|resumes)/.test(path)) {
      const id = Number(path.split('/')[3]);
      if (method === 'POST') {
        data = { ...request.postDataJSON(), id: 9, seeker_id: 5, employer_id: 5, company_name: 'Компания', created_at: '2026-11-07' };
        state.documents.push(data);
      } else if (method === 'PUT' || method === 'PATCH') {
        data = { ...state.documents[0], ...request.postDataJSON() };
        state.documents[0] = data;
      } else if (method === 'DELETE') { state.documents = []; }
      else if (id) { data = state.documents.find((item) => item.id === id); }
      else { data = state.documents; }
    } else if (path === '/api/vacancy-categories') { data = [{ id: 12, name: 'Разработка' }]; }
    else if (path === '/api/employer/applications/1/status' && method === 'PATCH') {
      const { status, reason_code, comment } = request.postDataJSON();
      data = { status, reason_code, status_comment: comment };
      Object.assign(state.applicants[0], data);
    } else if (path === '/api/seeker/applications') { data = state.appliedVacancies; }
    else if (path === '/api/employer/applications') { data = state.applicants; }
    else if (path === '/api/employer/vacancies') { data = state.documents; }
    if (method !== 'GET') { state.writes.push({ path, method }); }
    return route.fulfill({ json: { data } });
  });
  return state;
}

for (const role of ['seeker', 'employer']) {
  test(`РК2: создание, редактирование и удаление ${role}`, async ({ page }) => {
    const resource = role === 'seeker' ? 'resumes' : 'vacancies';
    const state = await mockAPI(page, role);
    await page.goto(`/${resource}/new`);
    await saveEditor(page);
    await expect(page.getByText(role === 'seeker' ? 'Введите название резюме' : 'Введите название вакансии')).toBeVisible();
    expect(state.writes).toHaveLength(0);
    await page.locator('[name="title"]').fill('Первое название');
    await page.locator('[data-step]').nth(2).click();
    await page.locator('[name="description"]').fill('Описание документа');
    await saveEditor(page);
    await expect(page).toHaveURL(`/${resource}/9`);
    await page.getByRole('link', { name: role === 'seeker' ? 'Редактировать резюме' : 'Редактировать вакансию' }).click();
    await page.locator('[name="title"]').fill('Обновлённое название');
    await saveEditor(page);
    await expect(page.getByRole('heading', { name: 'Обновлённое название', exact: true })).toBeVisible();
    await page.getByRole('button', { name: role === 'seeker' ? 'Удалить резюме' : 'Удалить вакансию', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Отмена' }).click();
    expect(state.documents).toHaveLength(1);
    await page.getByRole('button', { name: role === 'seeker' ? 'Удалить резюме' : 'Удалить вакансию', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
    await expect(page).toHaveURL(role === 'seeker' ? '/resumes' : '/my/vacancies');
    expect(state.documents).toHaveLength(0);
    expect(state.writes.map(({ method }) => method)).toEqual(['POST', role === 'seeker' ? 'PUT' : 'PATCH', 'DELETE']);
  });
}

test('отклик недоступен до проверки ранее отправленной заявки', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [{ id: 9, employer_id: 4, seeker_id: 5, title: 'Frontend' }];
  const pending = Promise.withResolvers();
  await page.route('**/api/seeker/applications', async (route) => {
    await pending.promise;
    return route.fulfill({ json: { data: [{ id: 1, vacancy_id: 9 }] } });
  });
  try {
    await page.goto('/vacancies/9');
    await expect(page.getByRole('button', { name: 'Проверяем отклик…' })).toBeDisabled();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } finally { pending.resolve(); }
  await expect(page.getByRole('button', { name: 'Вы уже откликнулись' })).toBeDisabled();
});

test('РК2: отправка отклика с выбранным резюме', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [{ id: 9, employer_id: 4, seeker_id: 5, title: 'Frontend', company_name: 'Компания', salary_from: null, salary_to: null }];
  await page.goto('/vacancies/9');
  await expect(page.getByRole('button', { name: 'Откликнуться', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Сохранить в избранное' })).toBeVisible();
  await page.getByRole('button', { name: 'Откликнуться', exact: true }).click();
  await page.locator('[name="coverLetter"]').fill('Здравствуйте!');
  await page.getByRole('dialog').getByRole('button', { name: 'Откликнуться', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.applications).toEqual([{ resume_id: 9, cover_letter: 'Здравствуйте!' }]);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Вы уже откликнулись' })).toBeDisabled();
});

for (const width of [320, 360, 1440]) {
  test(`РК2: страницы без горизонтального переполнения ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const state = await mockAPI(page, 'employer');
    state.documents = [{ id: 9, employer_id: 5, seeker_id: 5, company_name: 'Компания', title: 'Разработчик интерфейсов', description: 'Описание документа', created_at: '2026-11-07' }];
    for (const path of ['/', '/profile', '/profile/edit', '/vacancies/new', '/vacancies/9', '/my/vacancies', '/applicants']) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      await expect(page.locator('#page .skeleton')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
      if (path === '/profile' || path === '/') {
        await page.screenshot({ path: testInfo.outputPath(`${path === '/' ? 'vacancies' : 'profile'}-${width}.png`), fullPage: true });
      }
    }
  });
}


test('назад из вакансии восстанавливает поисковый запрос и выдачу', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [
    { id: 9, title: 'Разработчик', employer_id: 4 },
    { id: 10, title: 'Тестировщик', employer_id: 4 },
  ];
  await page.goto('/');
  const search = page.locator('#vacancies-query');
  await search.fill('Разработчик');
  await search.press('Enter');
  await expect(page.locator('.vacancy-card')).toHaveCount(1);
  await page.getByRole('link', { name: 'Разработчик', exact: true }).click();
  await expect(page).toHaveURL('/vacancies/9');
  await page.goBack();
  await expect(search).toHaveValue('Разработчик');
  await expect(page.locator('.vacancy-card__title')).toHaveText(['Разработчик']);
});

test('карточки различают сегодня и вчера на границе года', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  await page.clock.setFixedTime(new Date('2027-01-01T00:10:00'));
  state.documents = [
    { id: 1, title: 'Аналитик', created_at: '2027-01-01T00:05:00' },
    { id: 2, title: 'Инженер', created_at: '2026-12-31T23:55:00' },
    { id: 3, title: 'Дизайнер', created_at: '2026-12-30T23:55:00' },
    { id: 4, title: 'Редактор', created_at: 'invalid' },
  ];
  await page.goto('/');
  await expect(page.locator('.vacancy-card__date')).toHaveText(['Сегодня', 'Вчера', '30.12.2026', '']);
});

test('владелец видит дату в панели управления и условия без описания предложения', async ({ page }) => {
  const state = await mockAPI(page, 'employer');
  state.documents = [{
    id: 9, employer_id: 5, title: 'Разработчик', created_at: '2026-11-12T12:00:00',
    work_hours: '9:00–18:00', office_address: 'Москва', apply_until: '2027-01-31',
  }];
  await page.goto('/vacancies/9');
  const panel = page.getByRole('complementary').filter({ hasText: 'Управление вакансией' });
  await expect(panel.locator('time')).toHaveText('12 ноября');
  await expect(panel.getByRole('link').first()).toHaveAttribute('href', '/applicants?vacancy=9');
  await expect(panel.getByRole('link', { name: 'Редактировать вакансию' })).toHaveClass(/button_outline/);
  await expect(panel.getByRole('button', { name: 'Удалить вакансию' })).toHaveClass(/button_outline_danger/);
  const conditions = page.locator('section.detail__card').filter({ hasText: 'Условия' });
  await expect(conditions.locator('p')).toHaveText(['Рабочие часы · 9:00–18:00', 'Адрес офиса · Москва', 'Приём откликов до 31 января 2027']);
});

test('фильтры каталога выделяют выбранный с клавиатуры формат работы', async ({ page }) => {
  await mockAPI(page, 'seeker');
  await page.goto('/');
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  const remote = page.getByRole('checkbox', { name: 'Удалённо' });
  const chip = page.getByRole('dialog').getByText('Удалённо', { exact: true });
  await expect(remote).toHaveCSS('opacity', '0');
  const background = await chip.evaluate((element) => getComputedStyle(element).backgroundColor);
  await remote.press('Space');
  await expect(remote).toBeChecked();
  await expect(chip).not.toHaveCSS('background-color', background);
  await remote.click();
  await expect(chip).toHaveCSS('background-color', background);
});

test('каталог фильтрует вакансии по зарплате и сбрасывает фильтр', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [
    { id: 1, title: 'Аналитик', company_name: 'Команда', salary_from: 90000, salary_to: 120000, currency: 'RUB' },
    { id: 2, title: 'Разработчик', company_name: 'Команда', salary_from: 190000, salary_to: null, currency: 'RUB' },
  ];
  await page.goto('/');
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByLabel('От, ₽').fill('150000');
  await page.getByRole('button', { name: 'Показать вакансии' }).click();
  await expect(page.locator('.vacancy-card')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Разработчик' })).toBeVisible();
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByRole('button', { name: 'Сбросить', exact: true }).click();
  await expect(page.locator('.vacancy-card')).toHaveCount(2);
  await expect(page.getByRole('link', { name: 'Избранное' })).toBeVisible();
  await expect(page.locator('[data-favorite]')).toHaveCount(2);
});

test('сохранённый черновик доступен из новой вкладки того же аккаунта', async ({ page, context }) => {
  await mockAPI(page, 'seeker');
  await page.goto('/resumes/new');
  await page.locator('[name=title]').fill('Резюме на завтра');
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await page.close();

  const newTab = await context.newPage();
  await mockAPI(newTab, 'seeker');
  await newTab.goto('/resumes');
  await newTab.getByRole('link', { name: 'Резюме на завтра', exact: true }).click();
  await expect(newTab.locator('[name=title]')).toHaveValue('Резюме на завтра');
});

test('владелец скачивает PDF резюме после продления сессии', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [{ id: 4, seeker_id: 5, title: 'Разработчик' }];
  const pdf = Buffer.from('%PDF-1.4\n%\xff\xfe\n%%EOF', 'latin1');
  const pending = Promise.withResolvers();
  let attempts = 0;
  await page.route('**/api/resumes/4/pdf', async (route) => {
    expect(route.request().method()).toBe('GET');
    if (++attempts === 1) { return route.fulfill({ status: 401, json: { error: 'expired' } }); }
    await pending.promise;
    await route.fulfill({ contentType: 'application/pdf', body: pdf });
  });
  await page.goto('/resumes/4');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать PDF' }).click();
  await expect(page.getByRole('button', { name: 'Готовим PDF…' })).toBeDisabled();
  pending.resolve();
  const file = await download;
  expect(file.suggestedFilename()).toBe('resume-4.pdf');
  expect(await readFile(await file.path())).toEqual(pdf);
  expect(attempts).toBe(2);
  expect(state.writes).toEqual([{ path: '/api/refresh', method: 'POST' }]);
  await expect(page.getByRole('button', { name: 'Скачать PDF' })).toBeEnabled();
  await expect(page).toHaveURL('/resumes/4');
});

test('работодатель видит только скачивание, а ошибки не сохраняются как PDF', async ({ page }) => {
  const state = await mockAPI(page, 'employer');
  state.documents = [{ id: 4, seeker_id: 7, title: 'Разработчик' }];
  const downloads = [];
  page.on('download', (file) => downloads.push(file));
  await page.goto('/resumes/4');
  await expect(page.getByRole('heading', { name: 'Разработчик' })).toBeVisible();
  await expect(page.getByText('Редактировать резюме')).toHaveCount(0);
  await expect(page.getByText('Удалить резюме')).toHaveCount(0);
  const button = page.getByRole('button', { name: 'Скачать PDF' });
  await page.route('**/api/resumes/4/pdf', (route) => route.fulfill({ status: 403, json: { error: 'forbidden' } }));
  await button.click();
  await expect(page.getByRole('alert')).toContainText('Недостаточно прав');
  await page.route('**/api/resumes/4/pdf', (route) => route.fulfill({ contentType: 'application/pdf', body: '<html>' }));
  await button.click();
  await expect(page.getByRole('alert')).toContainText('Сервер не вернул PDF');
  await expect(button).toBeEnabled();
  expect(downloads).toHaveLength(0);
});

test('копия резюме восстанавливает свой черновик отдельно от нового резюме', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [{ id: 4, seeker_id: 5, title: 'Исходное резюме', description: 'О себе' }];
  await page.goto('/resumes/4');
  await expect(page.getByRole('heading', { name: 'Исходное резюме' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Дублировать' })).toHaveCount(0);
  await page.goto('/resumes/new?copy=4');
  await expect(page.locator('[name=title]')).toHaveValue('Исходное резюме');
  await page.locator('[name=title]').fill('Новая версия');
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await page.reload();
  await expect(page.locator('[name=title]')).toHaveValue('Новая версия');
  await page.goto('/resumes/new');
  await expect(page.locator('[name=title]')).toBeEmpty();
  await expect(page.getByRole('button', { name: 'Заполнить из профиля', includeHidden: true })).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test('отклики переключаются между видами и открывают соответствующее письмо', async ({ page }) => {
  const state = await mockAPI(page, 'employer');
  state.documents = [{ id: 4, seeker_id: 7, title: 'Резюме разработчика', experience: 'Опыт разработки' }];
  state.applicants = [
    { application_id: 1, vacancy_id: 9, vacancy_title: 'Разработчик', resume_id: 4, resume_title: 'Резюме разработчика',
      first_name: 'Анна', last_name: 'Иванова', status: 'created', cover_letter: 'Интересует вакансия', applied_at: '2026-11-20' },
    { application_id: 2, vacancy_id: 8, vacancy_title: 'Аналитик', resume_id: 4, resume_title: 'Резюме аналитика',
      first_name: 'Иван', last_name: 'Петров', status: 'interview', cover_letter: null, applied_at: '2026-11-19' },
  ];
  await page.goto('/applicants');
  await expect(page.locator('.pipeline_new')).toContainText('Анна Иванова');
  await page.locator('.pipeline_new [data-preview]').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Интересует вакансия');
  await expect(dialog).toContainText('Опыт разработки');
  await dialog.getByRole('button', { name: 'Закрыть' }).click();
  await page.getByRole('button', { name: 'Список', exact: true }).click();
  await page.getByLabel('Вакансия', { exact: true }).selectOption('8');
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(2);
  await page.getByRole('button', { name: 'Подробнее' }).click();
  await expect(dialog).toContainText('Иван Петров');
  await expect(dialog.getByRole('heading', { name: 'Сопроводительное письмо' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Карточки' }).click();
  await expect(page.locator('.applicant-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Сбросить' }).click();
  await expect(page.locator('.applicant-card')).toHaveCount(2);
});

test('резюме сохраняет должность, условия и проекты из черновика', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  await page.goto('/resumes/new');
  await page.locator('[name=title]').fill('Моё резюме');
  const step = page.locator('[data-step]');
  await step.nth(2).click();
  await expect(page.locator('[name=target_position]')).toBeFocused();
  await page.locator('[name=target_position]').fill('Разработчик');
  await page.locator('[name=work_format]').selectOption('remote');
  await page.locator('[name=city]').fill('Казань');
  await step.nth(2).click();
  await page.locator('#resume-skill').fill('Go, TypeScript');
  await page.getByRole('button', { name: '+ Навык' }).click();
  await page.getByRole('button', { name: 'Добавить проект' }).click();
  await page.locator('[data-record-field=title]').fill('Каталог');
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await page.reload();
  await step.nth(2).click();
  await expect(page.locator('[data-record-field=title]')).toHaveValue('Каталог');
  await step.last().click();
  await page.locator('.edit-form button[type=submit]').click();
  await expect(page).toHaveURL('/resumes/9');
  expect(state.documents[0]).toMatchObject({ city: 'Казань', work_format: 'remote', target_position: 'Разработчик',
    skills: [{ name: 'Go' }, { name: 'TypeScript' }], projects: [{ title: 'Каталог' }] });
  await expect(page.locator('#page')).toContainText('Каталог');
});

test('вакансия сохраняет направления и обязательные условия', async ({ page }) => {
  const state = await mockAPI(page, 'employer');
  await page.goto('/vacancies/new');
  await page.locator('[name=title]').fill('Разработчик');
  await page.locator('[data-category-picker] > summary').click();
  await page.getByRole('checkbox', { name: 'Разработка' }).check();
  const step = page.locator('[data-step]');
  await step.last().click();
  await expect(page.locator('[name=responsibilities]')).toBeFocused();
  await page.locator('[name=responsibilities]').fill('Писать код');
  await page.locator('[name=requirements]').fill('Знание Go');
  await step.last().click();
  await page.locator('.edit-form button[type=submit]').click();
  await expect(page).toHaveURL('/vacancies/9');
  expect(state.documents[0]).toMatchObject({ category_ids: [12], responsibilities: 'Писать код', requirements: 'Знание Go' });
});

test('причина отказа сохраняется и карточка переходит в другой этап', async ({ page }) => {
  const state = await mockAPI(page, 'employer');
  state.applicants = [{ application_id: 1, vacancy_id: 7, vacancy_title: 'Разработчик', resume_id: null, resume_title: 'Архивное резюме',
    first_name: 'Анна', last_name: 'Иванова', status: 'reviewing', applied_at: '2026-11-20' }];
  await page.goto('/applicants');
  await page.locator('.pipeline_viewed [data-candidate]').dragTo(page.locator('.pipeline_rejected'));
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('link', { name: 'Архивное резюме' })).toHaveCount(0);
  await expect(dialog.locator('[name=status]')).toHaveValue('rejected');
  await dialog.getByRole('button', { name: 'Сохранить этап' }).click();
  expect(state.writes).toEqual([]);
  await dialog.locator('[name=reason]').selectOption('skills_mismatch');
  await dialog.locator('[name=comment]').fill('Требуется опыт с Go');
  await dialog.getByRole('button', { name: 'Сохранить этап' }).click();
  await expect(page.locator('.pipeline_rejected')).toContainText('Анна Иванова');
  await page.reload();
  await page.locator('.pipeline_rejected [data-preview]').click();
  await expect(dialog.locator('[name=reason]')).toHaveValue('skills_mismatch');
  await expect(dialog.locator('[name=comment]')).toHaveValue('Требуется опыт с Go');
});

test('каталог добавляет вакансии по курсору и сбрасывает список при фильтрации', async ({ page }) => {
  await mockAPI(page, 'seeker');
  const cursor = 'next+/=';
  const requests = [];
  let failNext = true;
  await page.route('**/api/vacancies*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(Object.fromEntries(params));
    const next = params.get('cursor') === cursor;
    const filtered = params.has('city');
    if (next && failNext) {
      failNext = false;
      return route.fulfill({ status: 500 });
    }
    const item = next || filtered ? { id: 2, title: 'Аналитик', city: 'Казань', work_format: 'remote' }
      : { id: 1, title: 'Инженер', city: 'Москва', work_format: 'office' };
    return route.fulfill({ json: { data: {
      items: [item], pagination: { next_cursor: next || filtered ? null : cursor, total: filtered ? 1 : 2, limit: 6 },
    } } });
  });
  await page.goto('/');
  const titles = page.locator('.vacancy-card__title');
  const more = page.getByRole('button', { name: 'Показать ещё', exact: true });
  await expect(titles).toHaveText(['Инженер']);
  const firstTitle = await titles.first().elementHandle();
  expect(requests).toEqual([{ limit: '6' }]);
  await more.click();
  await expect(page.getByText('Не удалось загрузить ещё вакансии')).toBeVisible();
  await expect(titles).toHaveText(['Инженер']);
  await more.click();
  await expect(titles).toHaveText(['Инженер', 'Аналитик']);
  await expect(more).toBeHidden();
  expect(await firstTitle.evaluate((node) => node.isConnected)).toBe(true);
  expect(requests.slice(1)).toEqual([{ cursor, limit: '6' }, { cursor, limit: '6' }]);

  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByLabel('Удалённо').check();
  await page.getByLabel('Город').fill('каз');
  await page.getByRole('button', { name: 'Показать вакансии' }).click();
  await expect(titles).toHaveText(['Аналитик']);
  await expect(more).toBeHidden();
  expect(requests.at(-1)).toEqual({ work_format: 'remote', city: 'каз', limit: '6' });
});

test('категории работают с API без счётчиков и серверного фильтра', async ({ page }) => {
  await mockAPI(page, 'seeker');
  await page.route('**/api/vacancy-categories', (route) => route.fulfill({ json: {
    data: [{ id: 1, name: 'Финансы' }, { id: 2, name: 'ИТ' }],
  } }));
  await page.route('**/api/vacancies*', (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    const items = cursor ? [{ id: 2, title: 'Аналитик', categories: ['Финансы'] }]
      : [{ id: 1, title: 'Разработчик', categories: ['ИТ'] }];
    return route.fulfill({ json: { data: { items, pagination: { next_cursor: cursor ? null : 'next' } } } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Финансы', exact: true }).click();
  await expect(page.locator('.vacancy-card__title')).toHaveText(['Аналитик']);
});

test('поиск по названию профессии находит вакансии по категории', async ({ page }) => {
  await mockAPI(page, 'seeker');
  await page.route('**/api/vacancy-categories', (route) => route.fulfill({ json: {
    data: [{ id: 1, name: 'Аналитика', vacancy_count: 1 }],
  } }));
  await page.route('**/api/vacancies*', (route) => {
    const query = new URL(route.request().url()).searchParams.get('query');
    const items = query ? [] : [{ id: 2, title: 'Специалист по данным', categories: ['Аналитика'] }];
    return route.fulfill({ json: { data: { items, pagination: { next_cursor: null } } } });
  });
  await page.goto('/?query=Аналитика');
  await expect(page.locator('.vacancy-card__title')).toHaveText(['Специалист по данным']);
});

test('тег в карточке и на странице вакансии открывает выдачу по категории', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [
    { id: 1, title: 'Разработчик', categories: ['Разработка'] },
    { id: 2, title: 'Менеджер', categories: ['Управление'] },
    { id: 3, title: 'Инженер', categories: ['Разработка'] },
  ];
  await page.goto('/');
  await page.locator('.vacancy-card').first().getByRole('button', { name: 'Разработка' }).click();
  await expect(page.locator('.vacancy-card__title')).toHaveText(['Разработчик', 'Инженер']);
  expect(new URL(page.url()).searchParams.get('category')).toBe('разработка');

  await page.getByRole('link', { name: 'Разработчик', exact: true }).click();
  await page.getByRole('link', { name: 'Разработка', exact: true }).click();
  await expect(page.locator('.vacancy-card__title')).toHaveText(['Разработчик', 'Инженер']);
  await page.reload();
  await expect(page.locator('.vacancy-card__title')).toHaveText(['Разработчик', 'Инженер']);
});

test('поиск предлагает вакансии, компании и категории в одном списке', async ({ page }) => {
  await mockAPI(page, 'seeker');
  await page.route('**/api/vacancy-categories', (route) => route.fulfill({ json: {
    data: [{ id: 1, name: 'Разработка' }],
  } }));
  await page.route('**/api/vacancies?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const query = params.get('query')?.toLowerCase();
    const category = params.get('category');
    const items = [
      { id: 1, title: 'Разработчик интерфейсов', company_name: 'Новый офис', categories: ['Разработка'] },
      { id: 2, title: 'Инженер', company_name: 'Разработка и дизайн', categories: ['Разработка'] },
      { id: 3, title: 'Менеджер', company_name: 'Пример', categories: ['Управление'] },
    ].filter(({ title, company_name, categories }) =>
      (!query || [title, company_name].some((value) => value.toLowerCase().includes(query))) &&
      (!category || categories.some((name) => name.toLowerCase() === category)),
    );
    return route.fulfill({ json: { data: { items, pagination: { next_cursor: null } } } });
  });
  await page.goto('/');
  const search = page.getByRole('combobox', { name: 'Поиск вакансий' });
  const suggestions = page.getByRole('listbox', { name: 'Подсказки поиска' });
  const titles = page.locator('.vacancy-card__title');
  await search.fill('разраб');
  await expect(suggestions.getByRole('option')).toHaveText([
    'Разработчик интерфейсовВакансия', 'Разработка и дизайнКомпания', 'РазработкаКатегория',
  ]);
  await expect(titles).toHaveCount(3);
  await page.getByRole('heading', { name: 'Вакансии', exact: true }).click();
  await expect(suggestions).toBeHidden();
  await search.focus();
  await expect(suggestions.getByRole('option')).toHaveCount(3);

  await search.press('ArrowDown');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(search).toHaveValue('Разработка и дизайн');
  await expect(titles).toHaveText(['Инженер']);
  await expect(suggestions).toBeHidden();

  await search.fill('разраб');
  await suggestions.getByRole('option', { name: /Разработка\s*Категория/ }).click();
  expect(new URL(page.url()).searchParams.get('category')).toBe('разработка');
  await expect(search).toBeEmpty();
  await expect(titles).toHaveText(['Разработчик интерфейсов', 'Инженер']);
});

test('очистка поля поиска сразу обновляет выдачу с выбранной категорией', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [
    { id: 1, title: 'Аналитик', categories: ['Финансы'] },
    { id: 2, title: 'Бухгалтер', categories: ['Финансы'] },
    { id: 3, title: 'Инженер', categories: ['Разработка'] },
  ];
  const params = new URLSearchParams({ query: 'аналитик', category: 'финансы' });
  await page.goto(`/?${params}`);
  const titles = page.locator('.vacancy-card__title');
  await expect(titles).toHaveText(['Аналитик']);

  await page.getByRole('combobox', { name: 'Поиск вакансий' }).fill('');
  await expect(titles).toHaveText(['Аналитик', 'Бухгалтер']);
  const { searchParams } = new URL(page.url());
  expect(searchParams.has('query')).toBe(false);
  expect(searchParams.get('category')).toBe('финансы');
});

test('лупа внутри поля запускает поиск вакансий', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [{ id: 1, title: 'Аналитик' }, { id: 2, title: 'Разработчик' }];
  await page.goto('/');
  const search = page.getByPlaceholder('Должность, профессия или компания');
  const submit = page.getByRole('button', { name: 'Найти', exact: true });
  await search.fill('Аналитик');
  const field = await search.boundingBox();
  const button = await submit.boundingBox();
  expect(button.x).toBeGreaterThanOrEqual(field.x);
  expect(button.x + button.width).toBeLessThanOrEqual(field.x + field.width);
  await submit.click();
  await expect(page.locator('.vacancy-card__title')).toHaveText(['Аналитик']);
  await expect(page.getByRole('button', { name: 'Показать все' })).toHaveCount(0);
});

test('на узком экране категории раскрываются без повторов и сохраняют выбор', async ({ page }) => {
  await mockAPI(page, 'seeker');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/vacancy-categories', (route) => route.fulfill({ json: {
    data: ['Образование', 'Дизайн', 'Финансы', 'ИТ', 'Управление', 'Продажи', 'Маркетинг', 'Поддержка']
      .map((name, id) => ({ name, id: id + 1, vacancy_count: [0, 3, 9, 10, 2, 6, 1, 4][id] })),
  } }));
  await page.goto('/');
  const tags = page.getByRole('group', { name: 'Категории вакансий' }).getByRole('button');
  await expect(tags).toHaveText(['ИТ', 'Финансы', 'Продажи', 'Поддержка', 'Дизайн', 'Управление']);
  const toggle = page.getByRole('button', { name: 'Показать все', exact: true });
  await expect(toggle).toBeInViewport();
  const rows = await tags.or(toggle).evaluateAll((buttons) => new Set(buttons.map((button) => button.offsetTop)).size);
  expect(rows).toBe(1);
  await toggle.click();
  await expect(tags).toHaveText(['ИТ', 'Финансы', 'Продажи', 'Поддержка', 'Дизайн', 'Управление', 'Маркетинг', 'Образование']);
  const collapse = page.getByRole('button', { name: 'Свернуть', exact: true });
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  const marketing = page.getByRole('button', { name: 'Маркетинг', exact: true });
  await marketing.click();
  await collapse.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(tags).toHaveCount(7);
  await expect(marketing).toHaveAttribute('aria-pressed', 'true');
  await marketing.click();
  await expect(tags).toHaveCount(6);
});

test('категория из справочника сочетается с поиском и фильтром зарплаты', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  await page.route('**/api/vacancy-categories', (route) => route.fulfill({ json: {
    data: [{ id: 1, name: 'ИТ', vacancy_count: 3 }, { id: 2, name: 'Финансы', vacancy_count: 1 },
      { id: 3, name: 'ИТ-консалтинг', vacancy_count: 1 }],
  } }));
  state.documents = [
    { id: 1, title: 'Аналитик платформы', categories: ['ит'], salary_from: 200000, currency: 'RUB' },
    { id: 2, title: 'Аналитик данных', categories: ['ИТ'], salary_from: 90000, salary_to: 110000, currency: 'RUB' },
    { id: 3, title: 'Аналитик банка', description: 'Кредиты', categories: ['Финансы'], salary_from: 210000, currency: 'RUB' },
    { id: 4, title: 'Аналитик продукта', categories: ['ИТ-консалтинг'], salary_from: 180000, currency: 'RUB' },
    { id: 5, title: 'Инженер', categories: ['ИТ'], salary_from: 170000, currency: 'RUB' },
  ];

  await page.goto('/');
  const search = page.getByRole('combobox', { name: 'Поиск вакансий' });
  const categories = page.getByRole('group', { name: 'Категории вакансий' });
  const it = categories.getByRole('button', { name: 'ИТ', exact: true });
  const titles = page.locator('.vacancy-card__title');
  await search.fill('аналитик');
  await search.press('Enter');
  await it.click();
  await expect(it).toHaveAttribute('aria-pressed', 'true');
  await expect(search).toHaveValue('аналитик');
  await expect(titles).toHaveText(['Аналитик платформы', 'Аналитик данных']);

  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByLabel('От, ₽').fill('150000');
  await page.getByRole('button', { name: 'Показать вакансии' }).click();
  await expect(titles).toHaveText(['Аналитик платформы']);

  await it.click();
  await expect(it).toHaveAttribute('aria-pressed', 'false');
  await expect(search).toHaveValue('аналитик');
  await expect(titles).toHaveText(['Аналитик платформы', 'Аналитик банка', 'Аналитик продукта']);

  const finance = categories.getByRole('button', { name: 'Финансы', exact: true });
  await search.fill('Кредиты не выдаём');
  await search.press('Enter');
  await finance.click();
  await page.getByRole('button', { name: 'Сбросить поиск и фильтры' }).click();
  await expect(finance).toHaveAttribute('aria-pressed', 'false');
  await expect(search).toBeEmpty();
  await expect(titles).toHaveCount(5);
});

test('при ошибке справочника каталог загружается без кнопки повтора', async ({ page }) => {
  const state = await mockAPI(page, 'seeker');
  state.documents = [{ id: 1, title: 'Аналитик', categories: ['Финансы'] }];
  await page.route('**/api/vacancy-categories', (route) => route.fulfill({ json: { data: [{ id: 2, name: 'Финансы', vacancy_count: 1 }] } }));
  await page.route('**/api/vacancy-categories', (route) => route.fulfill({ status: 500 }), { times: 1 });
  const failedResponse = page.waitForResponse('**/api/vacancy-categories');
  await page.goto('/');

  expect((await failedResponse).status()).toBe(500);
  await expect(page.getByRole('link', { name: 'Аналитик' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Повторить загрузку категорий' })).toHaveCount(0);

  await page.reload();
  const categories = page.getByRole('group', { name: 'Категории вакансий' });
  await expect(categories.getByRole('button', { name: 'Финансы' })).toBeVisible();
});

test('мои вакансии запрашивают следующую порцию только по кнопке', async ({ page }) => {
  await mockAPI(page, 'employer');
  const requests = [];
  const vacancy = (id, title) => ({ id, title });
  await page.route('**/api/employer/vacancies?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const cursor = params.get('cursor');
    const query = params.get('query');
    requests.push({ cursor, query, sort: params.get('sort'), limit: params.get('limit') });
    const items = query ? [vacancy(2, 'Инженер')] : cursor ? [vacancy(1, 'Аналитик'), vacancy(2, 'Инженер')] : [vacancy(1, 'Аналитик')];
    return route.fulfill({ json: { data: { items, pagination: { next_cursor: cursor || query ? null : 'next+/=' } } } });
  });

  await page.goto('/my/vacancies');
  const cards = page.locator('.vacancy-card_owner .vacancy-card__title');
  const more = page.getByRole('button', { name: 'Показать ещё', exact: true });
  await expect(cards).toHaveText(['Аналитик']);
  await expect(more).toBeVisible();
  expect(requests).toEqual([{ cursor: null, query: null, sort: 'newest', limit: '5' }]);

  await more.press('Enter');
  await expect(cards).toHaveText(['Аналитик', 'Инженер']);
  await expect(cards.getByRole('link', { name: 'Инженер' })).toBeFocused();
  await expect(more).toBeHidden();
  expect(requests.at(-1)).toEqual({ cursor: 'next+/=', query: null, sort: 'newest', limit: '5' });

  const search = page.getByRole('searchbox', { name: 'Поиск по названию вакансии' });
  await search.fill('Инженер');
  await search.press('Enter');
  await expect(cards).toHaveText(['Инженер']);
  expect(requests.at(-1)).toEqual({ cursor: null, query: 'Инженер', sort: 'newest', limit: '5' });
  await cards.getByRole('link', { name: 'Инженер' }).click();
  await expect(page).toHaveURL('/vacancies/2');
  await page.goBack();
  await expect(search).toHaveValue('Инженер');
  await expect(cards).toHaveText(['Инженер']);
});

test('карточки моих вакансий показывают число откликов со всех страниц API', async ({ page }) => {
  const state = await mockAPI(page, 'employer');
  state.documents = [
    { id: 1, title: 'Аналитик' }, { id: 2, title: 'Инженер' }, { id: 3, title: 'Дизайнер' },
  ];
  const pending = Promise.withResolvers();
  await page.route('**/api/employer/applications*', async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    const items = cursor
      ? [{ application_id: 3, vacancy_id: 1, status: 'interview' }]
      : [{ application_id: 1, vacancy_id: 1, status: 'created' }, { application_id: 2, vacancy_id: 2, status: 'rejected' }];
    if (cursor) { await pending.promise; }
    return route.fulfill({ json: { data: { items, pagination: { next_cursor: cursor ? null : 'next' } } } });
  });

  const card = (title) => page.locator('.vacancy-card_owner').filter({ has: page.getByRole('link', { name: title, exact: true }) });
  const count = (title) => card(title).locator('[data-vacancy-applications]');
  const link = page.getByRole('link', { name: 'Аналитик', exact: true });
  try {
    await page.goto('/my/vacancies');
    await expect(link).toBeVisible();
    await expect(count('Аналитик')).toBeHidden();
    await link.focus();
  } finally { pending.resolve(); }
  await expect(count('Аналитик')).toHaveText('2 отклика');
  await expect(card('Аналитик').locator('.vacancy-card__salary')).toHaveCSS('font-size', '20px');
  await expect(count('Аналитик')).toHaveCSS('font-size', '14px');
  await expect(count('Инженер')).toHaveText('1 отклик');
  await expect(count('Дизайнер')).toHaveText('0 откликов');
  await expect(link).toBeFocused();

  const search = page.getByRole('searchbox', { name: 'Поиск по названию вакансии' });
  await search.fill('Дизайнер');
  await search.press('Enter');
  await expect(card('Аналитик')).toHaveCount(0);
  await expect(count('Дизайнер')).toHaveText('0 откликов');
});

for (const [role, resource, listPath, published] of [
  ['employer', 'vacancies', '/my/vacancies', 'Опубликована'],
  ['seeker', 'resumes', '/resumes', 'Опубликовано'],
]) {
  test(`лупа внутри строки запускает поиск в личном списке — ${resource}`, async ({ page }) => {
    const state = await mockAPI(page, role);
    state.documents = [{ id: 1, title: 'Аналитик' }, { id: 2, title: 'Дизайнер' }];
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(listPath);
    const input = page.getByRole('searchbox');
    const submit = page.getByRole('button', { name: 'Найти', exact: true });
    await expect(page.getByRole('link', { name: 'Аналитик', exact: true })).toBeVisible();
    const field = await input.boundingBox();
    const icon = await submit.locator('img').boundingBox();
    expect(icon.x).toBeGreaterThan(field.x);
    expect(icon.x + icon.width).toBeLessThan(field.x + field.width);
    await input.fill('Дизайнер');
    await submit.click();
    await expect(page.getByRole('link', { name: 'Аналитик', exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Дизайнер', exact: true })).toBeVisible();
  });

  test(`личный список фильтруется по статусу и открывает сохранённый черновик — ${resource}`, async ({ page }) => {
    const state = await mockAPI(page, role);
    state.documents = [{
      id: 9, title: 'Опубликованная запись', employer_id: 5, seeker_id: 5,
      categories: ['Go', 'PostgreSQL', 'SQL', 'API', 'Docker'],
    }];
    await page.goto(`/${resource}/new`);
    await page.locator('[name=title]').fill('Сохранённый вариант');
    await page.getByRole('button', { name: 'Сохранить черновик' }).click();
    const notice = page.getByRole('status').filter({ hasText: 'Черновик сохранён в этой вкладке' });
    await notice.getByRole('button', { name: 'Закрыть' }).click();
    await page.locator('.header__nav').locator(`a[href="${listPath}"]`).click();
    await expect(page).toHaveURL(listPath);

    const draft = page.getByRole('link', { name: 'Сохранённый вариант' });
    const publishedLink = page.getByRole('link', { name: 'Опубликованная запись' });
    await expect(draft).toBeVisible();
    await expect(publishedLink).toBeVisible();
    if (role === 'employer') {
      await expect(page.locator('.vacancy-card_owner .chip')).toHaveText(['Go', 'PostgreSQL', '+3']);
      const [draftOffset, publishedOffset] = await page.locator('.vacancy-card_owner [data-action="delete"]').evaluateAll((buttons) =>
        buttons.map((button) => button.closest('article').getBoundingClientRect().bottom - button.getBoundingClientRect().bottom));
      expect(draftOffset).toBeCloseTo(publishedOffset);
    }

    const filters = page.getByRole('button', { name: 'Фильтры', exact: true });
    const panel = page.getByRole('dialog');
    const apply = panel.getByRole('button', { name: /Показать/ });
    const draftStatus = panel.getByRole('checkbox', { name: 'Черновик' });
    const publishedStatus = panel.getByRole('checkbox', { name: published, exact: true });
    await filters.click();
    if (role === 'seeker') {
      await expect(panel.getByRole('group', { name: 'Использование в откликах' })).toHaveCount(0);
      await expect(panel.getByRole('checkbox', { name: 'Нет откликов' })).toHaveCount(0);
    } else {
      await expect(panel.getByRole('checkbox', { name: 'Есть новые' })).toBeVisible();
    }
    await publishedStatus.check();
    await apply.click();
    await expect(publishedLink).toBeVisible();
    await expect(draft).toHaveCount(0);

    await filters.click();
    await publishedStatus.uncheck();
    await draftStatus.check();
    await apply.click();
    await expect(publishedLink).toHaveCount(0);
    await draft.click();
    await expect(page.locator('[name=title]')).toHaveValue('Сохранённый вариант');
    await page.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(page).toHaveURL(listPath);
    await expect(draft).toBeVisible();

    await page.getByRole('button', { name: 'Удалить черновик «Сохранённый вариант»' }).click();
    await panel.getByRole('button', { name: 'Удалить', exact: true }).click();
    await expect(draft).toHaveCount(0);
    await expect(publishedLink).toBeVisible();
    expect(state.writes).toEqual([]);
  });
}

test('черновик копии резюме в старом формате открывается без исходного резюме', async ({ page }) => {
  await mockAPI(page, 'seeker');
  await page.goto('/resumes');
  await page.evaluate(() => {
    sessionStorage.setItem('hirenoon:creation:5:/resumes/new?copy=3', JSON.stringify({ title: 'Черновик копии' }));
    sessionStorage.setItem('hirenoon:creation:6:/resumes/new', JSON.stringify({ title: 'Черновик другого пользователя' }));
  });
  await page.reload();
  await expect(page.getByRole('link', { name: 'Черновик другого пользователя' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Черновик копии' }).click();
  await expect(page).toHaveURL('/resumes/new?copy=3');
  await expect(page.locator('[name=title]')).toHaveValue('Черновик копии');
});
