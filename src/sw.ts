/// <reference lib="webworker" />

import { clientsClaim } from 'workbox-core';
import { addRoute, createHandlerBoundToURL, precache } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';
import { PUBLIC_API_CACHE } from './public-api-cache';

declare let self: ServiceWorkerGlobalScope;

self.skipWaiting();
clientsClaim();

precache(self.__WB_MANIFEST);
const offlinePage = createHandlerBoundToURL('/index.html');

// Регистрируем навигацию первой, чтобы / и /index.html тоже проверялись по сети.
registerRoute(new NavigationRoute(async (options) => {
  try {
    return await fetch(options.request, { cache: 'no-cache' });
  } catch {
    return offlinePage(options);
  }
}, { denylist: [/^\/api(?:\/|\?|$)/, /^\/admin\/onlineconf(?:\/|\?|$)/] }));
addRoute();

// Для карточек компаний сохраняем только публичный ответ, запрошенный без cookie.
registerRoute(
  ({ url, request }) => request.method === 'GET' && (
    /^\/api\/(?:vacancies(?:\/[1-9]\d*)?|vacancy-categories)$/.test(url.pathname)
    || (request.credentials === 'omit' && /^\/api\/employers\/[1-9]\d*$/.test(url.pathname))
  ),
  new NetworkFirst({ cacheName: PUBLIC_API_CACHE, networkTimeoutSeconds: 3 }),
);
