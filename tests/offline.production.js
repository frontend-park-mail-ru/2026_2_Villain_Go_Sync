import { expect, test } from '@playwright/test';
import { saveEditor } from './editor-steps.js';

const api = 'http://localhost:8099/api';
const logo = '/api/employers/5/logo?v=2&size=small';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const vacancy = {
  id: 8, employer_id: 5, title: 'Аналитик', city: 'Москва', company_name: 'Данные',
  description: '', created_at: '2026-12-01', logo_url: logo, is_favorite: true,
};

test('каталог загружается и кэшируется до активации воркера', async ({ context, page, baseURL }) => {
  const installing = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const respond = Promise.withResolvers();
  await context.route('**/images/trash.svg', async (route) => {
    if (route.request().serviceWorker()) {
      installing.resolve();
      await resume.promise;
    }
    await route.continue();
  });
  const requests = [];
  await context.route(api + '/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const headers = { 'Access-Control-Allow-Origin': baseURL, 'Access-Control-Allow-Credentials': 'true' };
    if (path === '/api/me') { return route.fulfill({ headers, json: { data: { id: 5, role: 'seeker' } } }); }
    if (path === '/api/vacancies' || path === '/api/vacancy-categories') {
      requests.push(path);
      await respond.promise;
    }
    if (path.endsWith('/logo')) { return route.fulfill({ headers, contentType: 'image/png', body: png }); }
    return route.fulfill({ headers, json: { data: path === '/api/vacancies' ? [vacancy] : [] } });
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await installing.promise;
  const cards = page.locator('.catalog-loading');
  try {
    await expect(page.getByRole('link', { name: 'Мои резюме' })).toBeVisible();
    await expect(page.locator('#vacancies-query')).toBeVisible();
    await expect(cards).toHaveCount(6);
    await expect(cards.first().locator('.skeleton').first()).toBeVisible();
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
    await expect.poll(() => requests.length, { timeout: 1500 }).toBe(2);
    respond.resolve();
    await expect(page.getByRole('link', { name: vacancy.title })).toBeVisible();
    await expect(cards).toHaveCount(0);
    await expect.poll(() => page.evaluate(async () => (await (await caches.open('api')).keys()).length)).toBe(2);
    await expect.poll(() => page.evaluate(async (url) =>
      Boolean(await caches.match(url, { cacheName: 'hirenoon-images' })), new URL(logo, api).href)).toBe(true);
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  } finally {
    respond.resolve();
    resume.resolve();
  }
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  expect(requests.sort()).toEqual(['/api/vacancies', '/api/vacancy-categories']);
});

test('первый визит сохраняет каталог и картинки для перезагрузки без сети', async ({ context, page, baseURL }) => {
  const headers = { 'Access-Control-Allow-Origin': baseURL, 'Access-Control-Allow-Credentials': 'true' };
  let unavailable = false;
  await context.route(api + '/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (unavailable) { return route.abort(); }
    if (path.endsWith('/logo') || path.endsWith('/avatar')) {
      return route.fulfill({ headers, contentType: 'image/png', body: png });
    }
    if (path === '/api/me' || path === '/api/refresh') {
      return route.fulfill({ headers, status: 401, json: { error: 'guest' } });
    }
    const data = path === '/api/vacancies' ? { items: [vacancy], pagination: { next_cursor: null, total: 1 } } : [];
    return route.fulfill({ headers, json: { data } });
  });
  await page.goto('/');
  const image = page.locator('.vacancy-card__logo img');
  await expect(image).toHaveCSS('opacity', '1');
  await expect(page.locator('[data-offline-vacancies]')).toBeHidden();
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  const loadAvatar = () => page.evaluate(async (url) => {
    const avatar = new Image();
    avatar.src = url;
    await avatar.decode();
    return avatar.naturalWidth;
  }, api + '/seekers/6/avatar');
  expect(await loadAvatar()).toBe(1);
  await page.evaluate((url) => fetch(url, { credentials: 'include' }), api + '/favorites/vacancies');
  await expect.poll(() => page.evaluate(async () => {
    const images = await caches.open('hirenoon-images');
    return (await images.keys()).map((request) => new URL(request.url).pathname).sort();
  })).toEqual(['/api/employers/5/logo', '/api/seekers/6/avatar']);
  const cached = await page.evaluate(async () => {
    const cache = await caches.open('api');
    return Promise.all((await cache.keys()).map(async (request) => [request.url, await (await cache.match(request)).text()]));
  });
  expect(cached.map(([url]) => url).sort()).toEqual([api + '/vacancies?limit=6', api + '/vacancy-categories']);
  expect(JSON.stringify(cached)).not.toContain('is_favorite');

  unavailable = true;
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('link', { name: vacancy.title })).toBeVisible();
  await expect(page.locator('[data-offline-vacancies]')).toBeVisible();
  await expect(image).toHaveCSS('opacity', '1');
  expect(await loadAvatar()).toBe(1);
  await page.locator('#vacancies-query').fill('аналит');
  await page.locator('#vacancies-query').press('Enter');
  await expect(page.getByRole('link', { name: vacancy.title })).toBeVisible();
});

test('офлайн-перезагрузка работает, когда сервер перенаправляет /index.html на /', async ({ context, page }) => {
  await context.route(api + '/**', (route) => route.abort());
  await context.route('**/index.html', (route) => route.fulfill({ status: 301, headers: { Location: '/' } }));
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  expect(await page.evaluate(async () => (await caches.match('/index.html'))?.redirected)).toBe(true);

  await context.setOffline(true);
  const response = await page.reload();
  expect(response.fromServiceWorker()).toBe(true);
  await expect(page.locator('#vacancies-query')).toBeVisible();
});

test('регистрация и SVG загружаются без сети даже при первом открытии страницы регистрации', async ({ context, page }) => {
  await context.route(api + '/**', (route) => route.abort());
  await page.goto('/login');
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  await context.setOffline(true);
  await page.goto('/register');
  await expect(page.getByRole('heading', { name: 'Создать аккаунт' })).toBeVisible();
  await page.locator('.auth__hero-image').evaluate((image) => image.decode());
});

test('недоступный API без кэша не выглядит как пустой каталог', async ({ page, context }) => {
  await context.route(api + '/**', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByText('Сервер недоступен. Сохранённых вакансий пока нет')).toBeVisible();
  await expect(page.locator('[data-offline-vacancies]')).toBeHidden();
});

test('после обновления воркера старый каталог доступен, удалённый логотип не возвращается', async ({ page, context, baseURL }) => {
  await page.goto('/images/logo.svg');
  await page.evaluate(async ({ api, vacancy }) => {
    await caches.open('workbox-precache-v2-' + location.origin + '/');
    const cache = await caches.open('api');
    await cache.put(api + '/vacancies?limit=6', new Response(JSON.stringify({ data: [vacancy] })));
  }, { api, vacancy: { ...vacancy, is_favorite: undefined } });
  let status = 200;
  let width = 1;
  const checking = Promise.withResolvers();
  const release = Promise.withResolvers();
  await context.route(api + '/**', async (route) => {
    const headers = { 'Access-Control-Allow-Origin': baseURL, 'Access-Control-Allow-Credentials': 'true' };
    if (route.request().url().endsWith(logo)) {
      if (width === 2) {
        checking.resolve();
        await release.promise;
      }
      const body = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="1"/>`;
      return route.fulfill({ status, headers, contentType: 'image/svg+xml', body: status === 200 ? body : '' });
    }
    return route.fulfill({ headers, status: 503, json: { error: 'unavailable' } });
  });
  await page.goto('/');
  await expect(page.locator('[data-offline-vacancies]')).toBeVisible();
  await expect(page.locator('.vacancy-card__logo img')).toHaveCSS('opacity', '1');
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  expect(await page.evaluate(() => caches.keys())).not.toContain('workbox-precache-v2-' + baseURL + '/');
  const saved = () => page.evaluate(async (url) => Boolean(await caches.match(url, { cacheName: 'hirenoon-images' })), new URL(logo, api).href);
  await expect.poll(saved).toBe(true);
  width = 2;
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await checking.promise;
    await expect(page.locator('.vacancy-card__logo img')).toHaveJSProperty('naturalWidth', 1, { timeout: 1500 });
  } finally {
    release.resolve();
  }
  await expect(page.locator('.vacancy-card__logo img')).toHaveJSProperty('naturalWidth', 2);
  status = 503;
  await page.reload();
  await expect(page.locator('.vacancy-card__logo img')).toHaveJSProperty('naturalWidth', 2);
  status = 404;
  await page.reload();
  await expect(page.locator('.vacancy-card__logo img')).toHaveCount(0);
  await expect(page.locator('.vacancy-card__logo')).toHaveText('Д');
  await expect.poll(saved).toBe(false);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.vacancy-card__logo')).toHaveText('Д');
  await expect(page.locator('.vacancy-card__logo img')).toHaveCount(0);
});

for (const role of ['seeker', 'employer']) {
  test(`после замены и удаления в профиле прежняя картинка исчезает из кэша: ${role}`, async ({ page, context, baseURL }) => {
    const field = role === 'seeker' ? 'avatar' : 'logo';
    const profile = role === 'seeker' ? '/api/seekers/5' : '/api/employers/5';
    const path = `${profile}/${field}`;
    const replacement = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAf/Af8Bf4mnAAAAAElFTkSuQmCC', 'base64');
    let current = png;
    await context.addCookies([{ name: 'csrf_token', value: 'test', url: baseURL }]);
    await context.route(api + '/**', (route) => {
      const request = route.request();
      const target = new URL(request.url()).pathname;
      const headers = {
        'Access-Control-Allow-Origin': baseURL, 'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'GET,PUT,DELETE', 'Access-Control-Allow-Headers': 'X-CSRF-Token,Content-Type',
      };
      if (request.method() === 'OPTIONS') { return route.fulfill({ status: 204, headers }); }
      if (target === `/api/me/${field}`) {
        current = request.method() === 'PUT' ? replacement : null;
        return route.fulfill({ status: 204, headers });
      }
      if (target === path) {
        return route.fulfill(current ? { headers, contentType: 'image/png', body: current } : { headers, status: 404 });
      }
      let data = [];
      if (target === '/api/me') { data = { id: 5, role }; }
      if (target === profile) {
        data = { user_id: 5, first_name: 'Иван', last_name: 'Петров', company_name: 'Данные', [field + '_url']: current ? path : null };
      }
      return route.fulfill({ headers, json: { data } });
    });
    const versions = () => page.evaluate(async () => {
      const images = await caches.open('hirenoon-images');
      return (await images.keys()).map((request) => new URL(request.url).search);
    });
    await page.goto('/profile/edit');
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
    await expect.poll(versions).toEqual(['']);
    await page.locator('#profile-image').setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: replacement });
    await saveEditor(page);
    await expect(page.locator('.profile__avatar img')).toHaveJSProperty('naturalWidth', 2);
    await expect.poll(versions).toEqual([expect.stringMatching(/^\?image_revision=\d+$/)]);
    await page.goto('/profile/edit');
    await page.locator('[data-image-delete]').click();
    await saveEditor(page);
    await expect(page).toHaveURL('/profile');
    await expect(page.locator('.profile__avatar img, .header__avatar img')).toHaveCount(0);
    await expect.poll(versions).toEqual([]);
  });
}
