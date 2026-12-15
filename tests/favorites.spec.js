import { expect, test } from '@playwright/test';

const vacancies = [
  { id: 8, title: 'Go-разработчик', company_name: 'ТехНова', categories: ['Go', 'PostgreSQL'], salary_from: 220000, salary_to: 300000 },
  { id: 9, title: 'Аналитик', company_name: 'Данные', categories: ['SQL'], salary_from: 150000, salary_to: null },
].map((item) => ({ ...item, employer_id: 4, city: 'Москва', currency: 'RUB', created_at: '2026-12-01', description: 'Описание вакансии' }));

/**
 * @param {import('@playwright/test').Page} page Открытая вкладка.
 * @param {string} role Начальная роль.
 * @returns {Promise<object>} Изменяемое состояние сервера.
 */
async function mockCatalog(page, role = 'seeker') {
  const state = { role, id: 5, unavailable: false, favorites: new Map(), writes: [], cursors: [], detailRequests: 0 };
  await page.context().route('**/api/**', (route) => {
    const { pathname: path, searchParams } = new URL(route.request().url());
    const method = route.request().method();
    const ids = state.favorites.get(state.id) ?? [];
    const catalog = vacancies.map((item) => ({ ...item, is_favorite: ids.includes(item.id) }));
    let data = [];
    if (path === '/api/login') { state.role = 'seeker'; }
    if (path === '/api/me' || path === '/api/refresh') {
      if (!state.role) { return route.fulfill({ status: 401, json: { error: 'guest' } }); }
      data = { id: state.id, role: state.role };
    } else if (path === '/api/vacancies') { data = catalog; }
    else if (/^\/api\/vacancies\/\d+$/.test(path)) {
      state.detailRequests++;
      data = catalog.find((item) => path.endsWith('/' + item.id));
    } else if (path === '/api/favorites/vacancies' && method === 'GET') {
      if (state.unavailable) { return route.fulfill({ status: 503, json: { error: 'unavailable' } }); }
      const cursor = searchParams.get('cursor');
      state.cursors.push(cursor);
      const offset = cursor === 'next+/=' ? 1 : 0;
      const items = ids.slice(offset, offset + 1).map((id) => ({
        ...catalog.find((item) => item.id === id), favorited_at: '2026-12-15T12:00:00Z',
      }));
      data = { items, pagination: { total: ids.length, next_cursor: offset + 1 < ids.length ? 'next+/=' : null } };
    } else if (/^\/api\/favorites\/vacancies\/\d+$/.test(path)) {
      const id = Number(path.split('/').at(-1));
      state.writes.push({ method, id, csrf: route.request().headers()['x-csrf-token'] });
      if (state.unavailable) { return route.fulfill({ status: 503, json: { error: 'unavailable' } }); }
      if (method === 'PUT') { state.favorites.set(state.id, [id, ...ids.filter((item) => item !== id)]); }
      else if (method === 'DELETE') { state.favorites.set(state.id, ids.filter((item) => item !== id)); }
      else { return route.fulfill({ status: 405 }); }
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: { data } });
  });
  return state;
}

test('избранное синхронизируется с каталогом и вакансией, ищет по компании и должности', async ({ page }) => {
  const state = await mockCatalog(page);
  await page.goto('/');
  const button = page.locator('[data-favorite="8"]');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'Go-разработчик' }).click();
  await expect(page.getByRole('button', { name: 'Убрать из избранного' })).toBeVisible();
  await page.goto('/vacancies/9');
  await page.getByRole('button', { name: 'Сохранить в избранное' }).click();
  await expect(page.locator('[data-favorite="9"]')).toHaveAttribute('aria-pressed', 'true');
  const beforeFavorites = state.detailRequests;
  await page.getByRole('link', { name: 'Избранное' }).click();
  await expect(page.locator('.vacancy-card')).toHaveCount(2);
  expect(state.cursors).toEqual([null, 'next+/=']);
  expect(state.detailRequests).toBe(beforeFavorites);
  const search = page.getByRole('searchbox');
  await search.fill('техНОВА');
  await expect(page.locator('.vacancy-card')).toHaveCount(1);
  await expect(button).toBeVisible();
  await search.fill('аналитик');
  await expect(page.locator('[data-favorite="9"]')).toBeVisible();
  await search.fill('Backend');
  await page.getByRole('button', { name: 'Сбросить поиск' }).click();
  await button.click();
  await expect(page.locator('.vacancy-card')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('[data-favorite="9"]')).toBeVisible();
  state.id = 7;
  await page.reload();
  await expect(page.getByText('В избранном пока нет вакансий')).toBeVisible();
  await page.getByRole('link', { name: 'Найти вакансии' }).click();
  await expect(page.locator('[aria-pressed="true"][data-favorite]')).toHaveCount(0);
});

test('избранное на телефоне открывает карточку и позволяет убрать вакансию из списка', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const state = await mockCatalog(page);
  state.favorites.set(5, [8]);
  await page.goto('/favorites');
  const vacancy = page.getByRole('link', { name: 'Go-разработчик' });
  await expect(vacancy).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await vacancy.click();
  await expect(page).toHaveURL('/vacancies/8');
  await page.getByRole('button', { name: 'Убрать из избранного' }).click();
  await expect(page.getByRole('button', { name: 'Сохранить в избранное' })).toBeVisible();
  await page.getByRole('link', { name: 'Избранное' }).click();
  await expect(page.getByText('В избранном пока нет вакансий')).toBeVisible();
});

test('гость входит из карточки, работодатель не имеет доступа к избранному', async ({ page }) => {
  const state = await mockCatalog(page, '');
  await page.goto('/');
  const button = page.locator('[data-favorite="8"]');
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Go-разработчик');
  await dialog.getByLabel('Электронная почта').fill('user@example.org');
  await dialog.getByLabel('Пароль', { exact: true }).fill('example');
  await dialog.getByRole('button', { name: 'Войти' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  state.role = 'employer';
  await page.goto('/favorites');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: 'Go-разработчик' })).toBeVisible();
  await expect(button).toBeHidden();
  await expect(page.getByRole('link', { name: 'Избранное' })).toHaveCount(0);
});

test('ошибка загрузки избранного не стирает сохранённые вакансии', async ({ page }) => {
  const state = await mockCatalog(page);
  await page.goto('/');
  await page.locator('[data-favorite="8"]').click();
  await expect(page.locator('[data-favorite="8"]')).toHaveAttribute('aria-pressed', 'true');
  state.unavailable = true;
  await page.getByRole('link', { name: 'Избранное' }).click();
  await expect(page.getByText('Не удалось загрузить вакансии')).toBeVisible();
  state.unavailable = false;
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.locator('[data-favorite="8"]')).toHaveAttribute('aria-pressed', 'true');
});

test('изменения в другой вкладке обновляют сердечки и список без перезагрузки', async ({ page, context }) => {
  await mockCatalog(page);
  await page.goto('/favorites');
  await expect(page.getByText('В избранном пока нет вакансий')).toBeVisible();
  const catalog = await context.newPage();
  await catalog.goto('/');
  const button = catalog.locator('[data-favorite="8"]');
  await button.click();
  await page.getByRole('button', { name: 'Убрать из избранного' }).click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
});

test('прямой переход гостя в избранное возвращает к списку после авторизации', async ({ page }) => {
  await mockCatalog(page, '');
  await page.goto('/favorites');
  await expect(page).toHaveURL('/login?next=%2Ffavorites');
  await page.getByLabel('Электронная почта').fill('user@example.org');
  await page.getByLabel('Пароль', { exact: true }).fill('example');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page).toHaveURL('/favorites');
  await expect(page.getByText('В избранном пока нет вакансий')).toBeVisible();
});

test('сервер определяет избранное, при отказе PUT и DELETE состояние сохраняется', async ({ page }) => {
  const state = await mockCatalog(page);
  state.favorites.set(5, [9]);
  await page.addInitScript(() => {
    localStorage.setItem('hirenoon:favorites:5', JSON.stringify({ ids: [8] }));
    document.cookie = 'csrf_token=test-token; path=/';
  });
  await page.goto('/');
  const first = page.locator('[data-favorite="8"]');
  const second = page.locator('[data-favorite="9"]');
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  state.unavailable = true;
  await first.click();
  await expect(page.getByText('Не удалось изменить избранное. Попробуйте ещё раз')).toBeVisible();
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  state.unavailable = false;
  await page.getByRole('link', { name: 'Избранное' }).click();
  await expect(page.locator('.vacancy-card')).toHaveCount(1);
  await expect(second).toBeVisible();
  state.unavailable = true;
  await second.click();
  await expect.poll(() => state.writes.length).toBe(2);
  await expect(second).toBeEnabled();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  expect(state.writes).toEqual([
    { method: 'PUT', id: 8, csrf: 'test-token' },
    { method: 'DELETE', id: 9, csrf: 'test-token' },
  ]);
});
