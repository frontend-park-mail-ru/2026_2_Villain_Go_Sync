import { API_URL, IS_PRODUCTION } from './config';
import { IMAGE_CACHE, isProfileImagePath, saveResponse } from './public-api-cache';

const initialImages = new Set<string>();

/**
 * После успешного редактирования убирает предыдущие версии, включая адреса с параметрами.
 * @param url Адрес изображения до добавления новой версии.
 */
export async function clearProfileImageCache(url: URL): Promise<void> {
  if (!IS_PRODUCTION || !('caches' in window)) { return; }
  const cache = await caches.open(IMAGE_CACHE);
  await cache.delete(url.href, { ignoreSearch: true });
}

/** Устанавливает воркер в фоне, не задерживая запросы страницы. */
export function registerServiceWorker(): void {
  if (!IS_PRODUCTION || !('serviceWorker' in navigator)) { return; }
  navigator.serviceWorker.addEventListener('controllerchange', () => initialImages.clear(), { once: true });
  void navigator.serviceWorker.register('/sw.js').catch(() => {});
}

/**
 * До активации воркера сохраняет первые загруженные логотипы и аватары из HTTP-кэша.
 * @param image Изображение профиля до назначения src.
 * @param src Адрес изображения.
 */
export function cacheInitialImage(image: HTMLImageElement, src: string): void {
  if (!shouldCacheOnPage()) { return; }
  const url = new URL(src, location.href);
  const api = new URL(API_URL, location.origin);
  if (url.origin !== api.origin || !url.pathname.startsWith(api.pathname + '/')
    || !isProfileImagePath(url.pathname.slice(api.pathname.length)) || initialImages.has(url.href)) { return; }
  initialImages.add(url.href);
  image.addEventListener('load', () => {
    void fetch(url, { credentials: 'omit', cache: 'force-cache' })
      .then((response) => saveResponse(url.href, response, true))
      .catch(() => initialImages.delete(url.href));
  }, { once: true });
  image.addEventListener('error', () => initialImages.delete(url.href), { once: true });
}

/** @returns Нужно ли самой странице сохранить ответ, который ещё не перехватит воркер. */
export function shouldCacheOnPage(): boolean {
  return IS_PRODUCTION && 'serviceWorker' in navigator && !navigator.serviceWorker.controller && 'caches' in window;
}
