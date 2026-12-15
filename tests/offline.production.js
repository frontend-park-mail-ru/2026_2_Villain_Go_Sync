import { expect, test } from '@playwright/test';

const api = 'http://localhost:8099/api';
const logo = '/api/employers/5/logo?v=2&size=small';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const vacancy = {
  id: 8, employer_id: 5, title: 'Аналитик', city: 'Москва', company_name: 'Данные',
  description: '', created_at: '2026-12-01', logo_url: logo, is_favorite: true,
};

test('при первой установке воркера каталог сразу показывает скелетоны', async ({ context, page, baseURL }) => {
  const installing = Promise.withResolvers();
  const resume = Promise.withResolvers();
  await context.route('**/images/trash.svg', async (route) => {
    if (route.request().serviceWorker()) {
      installing.resolve();
      await resume.promise;
    }
    await route.continue();
  });
  const requests = [];
  await context.route(api + '/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const headers = { 'Access-Control-Allow-Origin': baseURL, 'Access-Control-Allow-Credentials': 'true' };
    if (path === '/api/me') { return route.fulfill({ headers, json: { data: { id: 5, role: 'seeker' } } }); }
    if (path === '/api/vacancies' || path === '/api/vacancy-categories') { requests.push(path); }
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
    expect(requests).toEqual([]);
  } finally {
    resume.resolve();
  }
  await expect(page.getByRole('link', { name: vacancy.title })).toBeVisible();
  await expect(cards).toHaveCount(0);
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
  await context.route(api + '/**', (route) => {
    const headers = { 'Access-Control-Allow-Origin': baseURL, 'Access-Control-Allow-Credentials': 'true' };
    if (route.request().url().endsWith(logo)) {
      const body = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="1"/>`;
      return route.fulfill({ status, headers, contentType: 'image/svg+xml', body: status === 200 ? body : '' });
    }
    return route.fulfill({ headers, status: 503, json: { error: 'unavailable' } });
  });
  await page.goto('/');
  await expect(page.locator('[data-offline-vacancies]')).toBeVisible();
  await expect(page.locator('.vacancy-card__logo img')).toHaveCSS('opacity', '1');
  expect(await page.evaluate(() => caches.keys())).not.toContain('workbox-precache-v2-' + baseURL + '/');
  const saved = () => page.evaluate(async (url) => Boolean(await caches.match(url, { cacheName: 'hirenoon-images' })), new URL(logo, api).href);
  await expect.poll(saved).toBe(true);
  width = 2;
  await page.reload();
  await expect(page.locator('.vacancy-card__logo img')).toHaveJSProperty('naturalWidth', 2);
  status = 503;
  await page.reload();
  await expect(page.locator('.vacancy-card__logo img')).toHaveJSProperty('naturalWidth', 2);
  status = 404;
  await page.reload();
  await expect(page.locator('.vacancy-card__logo')).toHaveText('Д');
  await expect.poll(saved).toBe(false);
});
