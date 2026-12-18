/// <reference lib="webworker" />

import { API_URL } from './config';
import { CACHE_HEADER, IMAGE_CACHE, isPublicCatalogPath, isProfileImagePath, PUBLIC_API_CACHE, saveResponse } from './public-api-cache';

declare const self: ServiceWorkerGlobalScope;
declare const OFFLINE_ASSETS: { version: string; paths: string[] };

const STATIC_PREFIX = 'hirenoon-static-';
const STATIC_CACHE = STATIC_PREFIX + OFFLINE_ASSETS.version;
const STATIC_PATHS = new Set(OFFLINE_ASSETS.paths);
const IMAGE_LIFETIME = 7 * 24 * 60 * 60 * 1000;
const imageChecks = new Map<string, Promise<void>>();
const NETWORK_TIMEOUT = 3000;
const api = new URL(API_URL, self.location.origin);
const apiPrefix = api.pathname.replace(/\/$/, '') + '/';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    await cache.addAll(OFFLINE_ASSETS.paths.map((path) => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) =>
      (name.startsWith(STATIC_PREFIX) && name !== STATIC_CACHE)
      || name === 'workbox-precache-v2-' + self.registration.scope,
    ).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

/**
 * @param request Переход на страницу приложения.
 * @returns Свежий HTML или сохранённая оболочка SPA при недоступности сервера.
 */
async function navigate(request: Request): Promise<Response> {
  const response = await fetch(request, { cache: 'no-cache' }).catch(() => null);
  if (response && response.status < 500) { return response; }
  const cached = await caches.match('/index.html', { cacheName: STATIC_CACHE });
  // Сервер перенаправляет /index.html на /. При навигации браузер отклоняет ответ с историей редиректов.
  if (cached?.redirected) { return new Response(cached.body, cached); }
  return cached ?? response ?? Response.error();
}

/**
 * @param event Запрос публичного каталога.
 * @returns Сетевой ответ либо сохранённая копия при сбое, 5xx или долгом ожидании.
 */
async function networkFirst(event: FetchEvent): Promise<Response> {
  const { request } = event;
  const network = fetch(request)
    .then((response) => {
      event.waitUntil(saveResponse(request, response.clone(), false).catch(() => {}));
      return response;
    }).catch(() => null);
  event.waitUntil(network);
  let timer: number | undefined;
  const timeout = new Promise<null>((resolve) => { timer = self.setTimeout(() => resolve(null), NETWORK_TIMEOUT); });
  const response = await Promise.race([network, timeout]);
  self.clearTimeout(timer);
  if (response && response.status < 500) { return response; }

  const cached = await caches.match(request, { cacheName: PUBLIC_API_CACHE }).catch(() => undefined);
  if (cached?.ok) {
    return new Response(cached.body, { headers: { 'Content-Type': 'application/json', [CACHE_HEADER]: '1' } });
  }
  return await network ?? Response.error();
}

/**
 * Обновляет кэш и сообщает вкладкам только о фактической замене или удалении картинки.
 * @param request Исходный запрос с параметрами версии.
 * @param cached Предыдущая копия картинки.
 */
async function updateImage(request: Request, cached: Response): Promise<void> {
  const response = await fetch(request.url, { credentials: 'omit', cache: 'no-cache' });
  const removed = response.status === 404 || response.status === 410;
  let image: Blob | null = null;
  if (removed) {
    await saveResponse(request, response, true);
  } else {
    const type = response.headers.get('Content-Type');
    if (response.status !== 200 || response.redirected || !type?.startsWith('image/')) { return; }
    // У API может не быть ETag, а адрес после замены на другом устройстве остаётся прежним.
    const [before, after] = await Promise.all([cached.arrayBuffer(), response.arrayBuffer()]);
    // Пока шёл запрос, пользователь мог удалить старую версию через редактор профиля.
    const cache = await caches.open(IMAGE_CACHE);
    if (!(await cache.keys(request)).length) { return; }
    await saveResponse(request, new Response(after, { headers: { 'Content-Type': type } }), true);
    const bytes = new Uint8Array(after);
    if (before.byteLength === after.byteLength && new Uint8Array(before).every((byte, i) => byte === bytes[i])) { return; }
    image = new Blob([after], { type });
  }
  for (const client of await self.clients.matchAll({ type: 'window' })) {
    client.postMessage({ type: 'profile-image-updated', url: request.url, image });
  }
}

/**
 * Возвращает допустимую копию сразу, не дожидаясь проверки на сервере.
 * @param event Запрос логотипа или аватара.
 * @returns Сохранённое изображение или сетевой ответ при первом обращении.
 */
async function staleWhileRevalidate(event: FetchEvent): Promise<Response> {
  const { request } = event;
  const cached = await caches.match(request, { cacheName: IMAGE_CACHE }).catch(() => undefined);
  if (cached?.ok && Date.now() - Date.parse(cached.headers.get('Date') ?? '') < IMAGE_LIFETIME) {
    let check = imageChecks.get(request.url);
    if (!check) {
      check = updateImage(request, cached.clone()).catch(() => {}).finally(() => imageChecks.delete(request.url));
      imageChecks.set(request.url, check);
    }
    event.waitUntil(check);
    return cached;
  }
  const response = await fetch(request.url, { credentials: 'omit', cache: 'no-cache' });
  event.waitUntil(saveResponse(request, response.clone(), true).catch(() => {}));
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') { return; }
  const url = new URL(request.url);
  if (request.mode === 'navigate') {
    if (url.origin === self.location.origin && !/^\/(?:api|admin\/onlineconf)(?:\/|$)/.test(url.pathname)) {
      event.respondWith(navigate(request));
    }
    return;
  }
  if (url.origin === self.location.origin && STATIC_PATHS.has(url.pathname)) {
    event.respondWith(caches.match(url.pathname, { cacheName: STATIC_CACHE }).then((cached) => cached ?? fetch(request)));
    return;
  }
  if (url.origin !== api.origin || !url.pathname.startsWith(apiPrefix)) { return; }
  const path = url.pathname.slice(apiPrefix.length - 1);
  if (request.destination === 'image' && isProfileImagePath(path)) {
    event.respondWith(staleWhileRevalidate(event));
  } else if (isPublicCatalogPath(path, request.credentials)) {
    event.respondWith(networkFirst(event));
  }
});
