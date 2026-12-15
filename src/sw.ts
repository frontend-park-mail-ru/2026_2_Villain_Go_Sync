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

// Статус избранного относится к сессии, а офлайн-каталог общий для всех пользователей.
registerRoute(
  ({ url }) => /^\/api\/vacancies(?:\/[1-9]\d*)?$/.test(url.pathname),
  new NetworkFirst({
    cacheName: PUBLIC_API_CACHE,
    networkTimeoutSeconds: 3,
    plugins: [{
      async cacheWillUpdate({ response }) {
        if (response.status !== 200) { return null; }
        try {
          const data = await response.clone().json();
          return new Response(JSON.stringify(data, (key, value) => key === 'is_favorite' ? undefined : value), {
            headers: { 'Content-Type': 'application/json' },
          });
        } catch { return null; }
      },
    }],
  }),
);

// Для карточек компаний сохраняем только публичный ответ, запрошенный без cookie.
registerRoute(
  ({ url, request }) => request.method === 'GET' && (
    url.pathname === '/api/vacancy-categories'
    || (request.credentials === 'omit' && /^\/api\/employers\/[1-9]\d*$/.test(url.pathname))
  ),
  new NetworkFirst({ cacheName: PUBLIC_API_CACHE, networkTimeoutSeconds: 3 }),
);
