/// <reference lib="webworker" />

import { API_URL } from './config';
import { CACHE_HEADER, isPublicCatalogPath, PUBLIC_API_CACHE } from './public-api-cache';

declare const self: ServiceWorkerGlobalScope;
declare const OFFLINE_ASSETS: { version: string; paths: string[] };

const STATIC_PREFIX = 'hirenoon-static-';
const STATIC_CACHE = STATIC_PREFIX + OFFLINE_ASSETS.version;
const STATIC_PATHS = new Set(OFFLINE_ASSETS.paths);
const IMAGE_CACHE = 'hirenoon-images';
const IMAGE_LIMIT = 100;
const IMAGE_LIFETIME = 7 * 24 * 60 * 60 * 1000;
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
  return await caches.match('/index.html', { cacheName: STATIC_CACHE }) ?? response ?? Response.error();
}

/**
 * @param request Запрос публичного ресурса.
 * @param response Копия сетевого ответа.
 * @param image Сохраняется ли изображение профиля.
 */
async function saveResponse(request: Request, response: Response, image: boolean): Promise<void> {
  const cache = await caches.open(image ? IMAGE_CACHE : PUBLIC_API_CACHE);
  if (response.status === 404 || response.status === 410) {
    await cache.delete(request);
    return;
  }
  if (response.status !== 200 || response.redirected) { return; }
  if (image) {
    const type = response.headers.get('Content-Type');
    if (!type?.startsWith('image/')) { return; }
    await cache.put(request, new Response(response.body, {
      headers: { 'Content-Type': type, Date: new Date().toUTCString() },
    }));
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - IMAGE_LIMIT)).map((key) => cache.delete(key)));
    return;
  }

  const data = await response.json();
  const body = JSON.stringify(data, (key, value) => key === 'is_favorite' ? undefined : value);
  await cache.put(request, new Response(body, { headers: { 'Content-Type': 'application/json' } }));
}

/**
 * @param event Запрос каталога или публичной картинки.
 * @param image Запрашивается ли изображение профиля.
 * @returns Сетевой ответ либо сохранённая копия при сбое, 5xx или долгом ожидании.
 */
async function networkFirst(event: FetchEvent, image: boolean): Promise<Response> {
  const { request } = event;
  const network = (image ? fetch(request.url, { credentials: 'omit', cache: 'no-cache' }) : fetch(request))
    .then((response) => {
      event.waitUntil(saveResponse(request, response.clone(), image).catch(() => {}));
      return response;
    }).catch(() => null);
  event.waitUntil(network);
  let timer: number | undefined;
  const timeout = new Promise<null>((resolve) => { timer = self.setTimeout(() => resolve(null), NETWORK_TIMEOUT); });
  const response = await Promise.race([network, timeout]);
  self.clearTimeout(timer);
  if (response && response.status < 500) { return response; }

  const cacheName = image ? IMAGE_CACHE : PUBLIC_API_CACHE;
  const cached = await caches.match(request, { cacheName }).catch(() => undefined);
  if (cached?.ok) {
    if (!image) {
      return new Response(cached.body, { headers: { 'Content-Type': 'application/json', [CACHE_HEADER]: '1' } });
    }
    if (Date.now() - Date.parse(cached.headers.get('Date') ?? '') < IMAGE_LIFETIME) { return cached; }
    await (await caches.open(IMAGE_CACHE)).delete(request);
  }
  return await network ?? Response.error();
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
  if (request.destination === 'image' && /^\/(?:employers\/[1-9]\d*\/logo|seekers\/[1-9]\d*\/avatar)$/.test(path)) {
    event.respondWith(networkFirst(event, true));
  } else if (isPublicCatalogPath(path, request.credentials)) {
    event.respondWith(networkFirst(event, false));
  }
});
