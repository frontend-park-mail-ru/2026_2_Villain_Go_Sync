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
  const state = { role, id: 5, unavailable: false, favorites: new Map(), notes: new Map(), writes: [], cursors: [], detailRequests: 0 };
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
        ...catalog.find((item) => item.id === id), favorited_at: '2026-12-15T12:00:00Z', note: state.notes.get(id) ?? null,
      }));
      data = { items, pagination: { total: ids.length, next_cursor: offset + 1 < ids.length ? 'next+/=' : null } };
    } else if (/^\/api\/favorites\/vacancies\/\d+\/note$/.test(path)) {
      const id = Number(path.split('/').at(-2));
      const body = route.request().postDataJSON();
      state.writes.push({ method, id, body, csrf: route.request().headers()['x-csrf-token'] });
      if (state.unavailable) { return route.fulfill({ status: 503 }); }
      if (method === 'PUT') { state.notes.set(id, body.body); }
      else if (method === 'DELETE') { state.notes.delete(id); }
      else { return route.fulfill({ status: 405 }); }
      return route.fulfill({ status: 204 });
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
  await page.getByRole('button', { name: 'Не сейчас' }).click();
  await page.getByRole('link', { name: 'Go-разработчик' }).click();
  await expect(page.getByRole('button', { name: 'Убрать из избранного' })).toBeVisible();
  await page.goto('/vacancies/9');
  await page.getByRole('button', { name: 'Сохранить в избранное' }).click();
  await expect(page.locator('[data-favorite="9"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть' }).click();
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

test('после добавления в избранное редактор открывается сразу, при удалении не появляется', async ({ page }) => {
  const state = await mockCatalog(page);
  await page.goto('/');
  const heart = page.locator('[data-favorite="8"]');
  const dialog = page.getByRole('dialog', { name: 'Добавить заметку' });
  await heart.click();
  await expect(dialog).toContainText('Вакансия добавлена в избранное. Заметка видна только вам.');
  await page.keyboard.press('Escape');
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await heart.click();
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog).toHaveCount(0);
  await heart.click();
  await expect(dialog).toContainText('Go-разработчик · ТехНова');
  await dialog.getByRole('textbox').fill('Спросить про график');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL('/');
  expect(state.notes.get(8)).toBe('Спросить про график');
  await page.getByRole('link', { name: 'Избранное' }).click();
  await expect(page.locator('.vacancy-note__text')).toHaveText('Спросить про график');
});

test('на телефоне предложение в вакансии открывает редактор, отмена сохраняет избранное', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const state = await mockCatalog(page);
  await page.goto('/vacancies/9');
  await page.locator('[data-favorite="9"]').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Аналитик · Данные');
  await dialog.getByRole('button', { name: 'Не сейчас' }).click();
  await expect(page.locator('[data-favorite="9"]')).toHaveAttribute('aria-pressed', 'true');
  expect(state.writes).toHaveLength(1);
});

test('редактор личной заметки проверяет длину и сбрасывает текст без сохранения', async ({ page }) => {
  const state = await mockCatalog(page);
  state.favorites.set(5, [8, 9]);
  await page.goto('/favorites');
  await expect(page.getByRole('button', { name: 'Добавить заметку' })).toHaveCount(0);
  const edit = page.getByRole('button', { name: 'Редактировать заметку' });
  await expect(edit).toHaveCount(2);
  await edit.first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Go-разработчик · ТехНова');
  const note = dialog.getByRole('textbox', { name: 'Личная заметка' });
  await expect(dialog.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
  await note.fill('Я'.repeat(1001));
  await expect(note).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
  await note.fill('Я'.repeat(999) + '🙂');
  await expect(dialog.locator('.field__counter')).toHaveText('1000 / 1000 символов');
  await expect(note).toHaveAttribute('aria-invalid', 'false');
  await expect(dialog.getByRole('button', { name: 'Сохранить' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await page.setViewportSize({ width: 360, height: 760 });
  await edit.last().click();
  await expect(dialog).toContainText('Аналитик · Данные');
  await expect(note).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(state.writes).toEqual([]);
});

test('заметка сохраняется, загружается с избранным и удаляется отдельно от вакансии', async ({ page }) => {
  const state = await mockCatalog(page);
  state.favorites.set(5, [8, 9]);
  await page.addInitScript(() => { document.cookie = 'csrf_token=note-token; path=/'; });
  await page.goto('/favorites');
  const edit = page.locator('[data-edit-note="9"]');
  const preview = page.locator('.vacancy-note__text').last();
  const note = page.getByRole('textbox', { name: 'Личная заметка' });
  const save = page.getByRole('button', { name: 'Сохранить', exact: true });
  const text = 'Уточнить <b>график</b>\nи условия';
  await edit.click();
  await note.fill(text);
  await save.click();
  await expect(preview).toHaveText(text);
  await expect(edit).toHaveAccessibleName('Редактировать заметку');
  await expect(preview.locator('b')).toHaveCount(0);
  await page.reload();
  await expect(preview).toHaveText(text);
  const heights = await page.locator('.vacancy-note').evaluateAll((blocks) => blocks.map((block) => block.offsetHeight));
  expect(heights[0]).toBe(heights[1]);
  await edit.click();
  await expect(note).toHaveValue(text);
  await expect(save).toBeDisabled();
  await note.fill('Позвонить завтра');
  await save.click();
  await expect(preview).toHaveText('Позвонить завтра');
  await edit.click();
  await note.fill('   ');
  await page.getByRole('button', { name: 'Удалить заметку' }).click();
  await expect(preview).toBeEmpty();
  await expect(edit).toHaveAccessibleName('Редактировать заметку');
  await page.reload();
  await expect(edit).toBeVisible();
  await expect(preview).toBeEmpty();
  expect(state.writes).toEqual([
    { method: 'PUT', id: 9, body: { body: text }, csrf: 'note-token' },
    { method: 'PUT', id: 9, body: { body: 'Позвонить завтра' }, csrf: 'note-token' },
    { method: 'DELETE', id: 9, body: null, csrf: 'note-token' },
  ]);
});

test('при ошибке записи заметки остаются исходный текст карточки и черновик редактора', async ({ page }) => {
  const state = await mockCatalog(page);
  state.favorites.set(5, [8]);
  state.notes.set(8, 'Старая заметка');
  await page.goto('/favorites');
  await page.locator('[data-edit-note="8"]').click();
  const note = page.getByRole('textbox', { name: 'Личная заметка' });
  const save = page.getByRole('button', { name: 'Сохранить', exact: true });
  state.unavailable = true;
  await note.fill('Новая заметка');
  await save.click();
  await expect(page.getByText('Не удалось сохранить заметку', { exact: false })).toBeVisible();
  await expect(note).toHaveValue('Новая заметка');
  await expect(page.locator('.vacancy-note__text')).toHaveText('Старая заметка');
  state.unavailable = false;
  await save.click();
  await expect(page.locator('.vacancy-note__text')).toHaveText('Новая заметка');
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
  await page.getByRole('button', { name: 'Не сейчас' }).click();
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
  await page.getByRole('button', { name: 'Не сейчас' }).click();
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
  await expect(catalog.getByRole('dialog', { name: 'Добавить заметку' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Убрать из избранного' }).click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(catalog.getByRole('dialog')).toHaveCount(0);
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
  await expect(page.getByRole('dialog')).toHaveCount(0);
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
