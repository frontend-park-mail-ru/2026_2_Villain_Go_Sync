import { test, expect } from '@playwright/test';
import { saveEditor } from './editor-steps.js';

const original = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const replacement = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAf/Af8Bf4mnAAAAAElFTkSuQmCC', 'base64');
const file = { name: 'image.png', mimeType: 'image/png', buffer: replacement };

/**
 * Настраивает существующий профиль с изображением и записывает запросы на изменение.
 * @param {import('@playwright/test').Page} page Страница браузера.
 * @param {string} role Роль владельца.
 * @param {object} state Общие данные API для нескольких вкладок.
 * @returns {Promise<object>} Состояние ответов API.
 */
async function setup(page, role, state = { image: original, failImage: false, writes: [] }) {
  const field = role === 'seeker' ? 'avatar' : 'logo';
  const collection = role === 'seeker' ? 'seekers' : 'employers';
  const profilePath = `/api/${collection}/5`;
  const imagePath = `${profilePath}/${field}`;
  await page.context().addCookies([{ name: 'csrf_token', value: 'image-token', url: 'http://localhost:8001' }]);
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method !== 'GET' && method !== 'OPTIONS') { state.writes.push({ path, method }); }
    if (path === '/api/me') { return route.fulfill({ json: { data: { id: 5, role } } }); }
    if (path === `/api/me/${field}`) {
      expect(request.headers()['x-csrf-token']).toBe('image-token');
      if (method === 'PUT') {
        expect(request.headers()['content-type']).toContain('multipart/form-data; boundary=');
        expect(request.postData()).toContain(`name="${field}"; filename="image.png"`);
      }
      if (state.failImage) { return route.fulfill({ status: 500, json: { error: 'failed' } }); }
      if (method === 'DELETE' && !state.image) { return route.fulfill({ status: 404, json: { error: 'not found' } }); }
      state.image = method === 'PUT' ? replacement : null;
      return route.fulfill({ status: 204 });
    }
    if (path === imagePath) {
      return route.fulfill(state.image
        ? { contentType: 'image/png', headers: { 'cache-control': 'public, max-age=3600' }, body: state.image }
        : { status: 404 });
    }
    if (path === profilePath) {
      return route.fulfill({ json: { data: {
        user_id: 5, first_name: 'Иван', last_name: 'Петров', company_name: 'Компания',
        [`${field}_url`]: state.image ? imagePath : null,
      } } });
    }
    return route.fulfill({ json: { data: [] } });
  });
  return state;
}

for (const role of ['seeker', 'employer']) {
  const path = role === 'seeker' ? '/api/me/avatar' : '/api/me/logo';
  const initial = role === 'seeker' ? 'ИП' : 'К';

  test(`замена изображения отменяется вместе с редактированием: ${role}`, async ({ page }) => {
    const state = await setup(page, role);
    const loadHeader = Promise.withResolvers();
    const collection = role === 'seeker' ? 'seekers' : 'employers';
    await page.route(`**/api/${collection}/5`, async (route) => {
      await loadHeader.promise;
      await route.fallback();
    }, { times: 1 });
    const avatar = page.locator('.header__avatar');
    const header = avatar.locator('img');
    const image = page.locator('.profile-image img');
    const preview = `data:image/png;base64,${replacement.toString('base64')}`;
    try {
      await page.goto('/profile/edit');
      await expect(image).toHaveJSProperty('naturalWidth', 1);
      await page.locator('#profile-image').setInputFiles(file);
      await expect(image).toHaveAttribute('src', preview);
      await expect(header).toHaveAttribute('src', preview);
      await expect(header).toHaveCSS('opacity', '1');
    } finally {
      loadHeader.resolve();
    }
    await expect(avatar).toHaveAttribute('data-initials', initial);
    await expect(header).toHaveAttribute('src', preview);
    expect(state.writes).toEqual([]);

    await page.locator('[data-action=cancel]').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Остаться' }).click();
    await expect(image).toHaveJSProperty('naturalWidth', 2);
    await expect(header).toHaveAttribute('src', preview);
    await page.locator('[data-action=cancel]').click();
    await dialog.getByRole('button', { name: 'Отменить', exact: true }).click();
    await expect(page).toHaveURL('/profile');
    await expect(header).toHaveJSProperty('naturalWidth', 1);
    await page.reload();
    await expect(page.locator('.profile__avatar img')).toHaveJSProperty('naturalWidth', 1);
    await expect(header).toHaveJSProperty('naturalWidth', 1);
    expect(state.writes).toEqual([]);
  });

  test(`проверка, сохранение и повтор загрузки изображения: ${role}`, async ({ page }) => {
    const state = await setup(page, role);
    await page.goto('/profile/edit');
    const input = page.locator('#profile-image');
    const image = page.locator('.profile-image img');
    const header = page.locator('.header__avatar img');
    const message = page.locator('#profile-image-message');
    await input.setInputFiles({ name: 'wrong.txt', mimeType: 'text/plain', buffer: Buffer.from('text') });
    await expect(message).toContainText('Выберите PNG, JPEG или WebP');
    await input.setInputFiles({ ...file, buffer: Buffer.from('broken PNG') });
    await expect(message).toContainText('Не удалось открыть изображение');
    await expect(image).toHaveJSProperty('naturalWidth', 1);
    await expect(header).toHaveJSProperty('naturalWidth', 1);
    await input.setInputFiles(file);
    await expect(image).toHaveJSProperty('naturalWidth', 2);
    expect(state.writes).toEqual([]);

    state.failImage = true;
    await saveEditor(page);
    await expect(message).toContainText('изображение загрузить не удалось');
    await expect(page).toHaveURL('/profile/edit');
    await expect(image).toHaveJSProperty('naturalWidth', 2);
    await expect(header).toHaveAttribute('src', /^data:image\/png;base64,/);
    expect(state.image).toBe(original);
    expect(state.writes).toEqual([{ path, method: 'PUT' }]);

    state.failImage = false;
    await saveEditor(page);
    await expect(page).toHaveURL('/profile');
    const profile = page.locator('.profile__avatar img');
    await expect(profile).toHaveJSProperty('naturalWidth', 2);
    await expect(header).toHaveJSProperty('naturalWidth', 2);
    const savedSrc = await profile.getAttribute('src');
    await expect(header).toHaveAttribute('src', savedSrc);
    await page.reload();
    await expect(profile).toHaveJSProperty('naturalWidth', 2);
    await expect(header).toHaveJSProperty('naturalWidth', 2);
    await expect(profile).toHaveAttribute('src', savedSrc);
    const otherTab = await page.context().newPage();
    await setup(otherTab, role, state);
    await otherTab.goto('/profile');
    await expect(otherTab.locator('.profile__avatar img')).toHaveAttribute('src', savedSrc);
    await expect(otherTab.locator('.header__avatar img')).toHaveAttribute('src', savedSrc);
    await expect(otherTab.locator('.profile__avatar img')).toHaveJSProperty('naturalWidth', 2);
    await otherTab.close();
    await page.locator('#page a[href="/profile/edit"]').click();
    await expect(image).toHaveJSProperty('naturalWidth', 2);
    expect(state.writes).toEqual([{ path, method: 'PUT' }, { path, method: 'PUT' }]);
  });

  test(`удаление изображения можно отменить или сохранить: ${role}`, async ({ page }) => {
    const state = await setup(page, role);
    await page.goto('/profile/edit');
    const image = page.locator('.profile-image img');
    const avatar = page.locator('.header__avatar');
    const remove = page.getByRole('button', { name: 'Удалить изображение' });
    await remove.click();
    await expect(image).toBeHidden();
    await expect(avatar.locator('img')).toHaveCount(0);
    await expect(avatar).toHaveText(initial);
    await page.getByRole('button', { name: 'Отменить изменение изображения' }).click();
    await expect(image).toBeVisible();
    await expect(avatar.locator('img')).toHaveJSProperty('naturalWidth', 1);
    await remove.click();
    await page.locator('.header__logo').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Отменить', exact: true }).click();
    await expect(page).toHaveURL('/');
    await expect(avatar.locator('img')).toHaveJSProperty('naturalWidth', 1);
    expect(state.writes).toEqual([]);

    await page.goto('/profile/edit');
    await expect(image).toHaveJSProperty('naturalWidth', 1);
    await remove.click();
    state.failImage = true;
    await saveEditor(page);
    await expect(page.locator('#profile-image-message')).toContainText('изображение удалить не удалось');
    await expect(image).toBeHidden();
    await expect(avatar.locator('img')).toHaveCount(0);
    expect(state.image).toBe(original);

    state.failImage = false;
    await saveEditor(page);
    await expect(page).toHaveURL('/profile');
    await expect(page.locator('.profile__avatar img, .header__avatar img')).toHaveCount(0);
    await expect(page.locator('.profile__avatar')).toHaveText(initial);
    await expect(page.locator('.header__avatar')).toHaveText(initial);
    expect(state.writes).toEqual([{ path, method: 'DELETE' }, { path, method: 'DELETE' }]);
  });
}

test('ошибка загрузки сохранённого фото видна в редакторе', async ({ page }) => {
  await setup(page, 'seeker');
  await page.route('**/api/seekers/5/avatar', (route) => route.fulfill({ status: 404 }));
  await page.goto('/profile/edit');

  await expect(page.locator('.profile-image img')).toBeHidden();
  await expect(page.locator('#profile-image-message')).toContainText('Не удалось загрузить сохранённое изображение');
  await page.locator('#profile-image').setInputFiles(file);
  await expect(page.locator('.profile-image img')).toHaveJSProperty('naturalWidth', 2);
});

test('большое фото отправляется как уменьшенный WebP после предпросмотра', async ({ page }) => {
  await setup(page, 'seeker');
  await page.goto('/profile/edit');
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 600;
    const context = canvas.getContext('2d');
    const pixels = context.createImageData(canvas.width, canvas.height);
    let number = 123456789;
    for (let index = 0; index < pixels.data.length; index++) {
      number = (Math.imul(number, 1664525) + 1013904223) >>> 0;
      pixels.data[index] = index % 4 === 3 ? 255 : number >>> 24;
    }
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const buffer = Buffer.from(base64, 'base64');
  await page.route('**/api/me/avatar', (route) => {
    expect(route.request().postData()).toContain('filename="image.webp"');
    expect(route.request().postData()).toContain('Content-Type: image/webp');
    expect(route.request().postDataBuffer().length).toBeLessThan(buffer.length / 2);
    return route.fulfill({ status: 204 });
  });
  await page.locator('#profile-image').setInputFiles({ ...file, buffer });
  await expect(page.locator('.profile-image img')).toHaveJSProperty('naturalWidth', 800);
  await saveEditor(page);
  await expect(page).toHaveURL('/profile');
});

test('при отказе сервера из-за размера редактор объясняет причину и сохраняет превью', async ({ page }) => {
  await setup(page, 'seeker');
  await page.route('**/api/me/avatar', (route) => route.fulfill({ status: 413, body: 'Request Entity Too Large' }));
  await page.goto('/profile/edit');
  const image = page.locator('.profile-image img');
  await page.locator('#profile-image').setInputFiles(file);
  await expect(image).toHaveJSProperty('naturalWidth', 2);
  await saveEditor(page);

  await expect(page).toHaveURL('/profile/edit');
  await expect(page.locator('#profile-image-message')).toContainText('Сервер отклонил размер изображения');
  await expect(image).toHaveJSProperty('naturalWidth', 2);
});
