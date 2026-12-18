export const PUBLIC_API_CACHE = 'api';
export const CACHE_HEADER = 'X-HireNoon-Cached';

/**
 * @param path Путь GET-запроса относительно API без параметров.
 * @param credentials Режим передачи cookie.
 * @returns Можно ли сохранить ответ в общем кэше каталога.
 */
export function isPublicCatalogPath(path: string, credentials: RequestCredentials): boolean {
  return /^\/vacancies(?:\/[1-9]\d*)?$/.test(path) || path === '/vacancy-categories'
    || (credentials === 'omit' && /^\/employers\/[1-9]\d*$/.test(path));
}

export const IMAGE_CACHE = 'hirenoon-images';
const IMAGE_LIMIT = 100;

/**
 * @param path Путь относительно API без параметров.
 * @returns Является ли ресурс публичным логотипом или аватаром.
 */
export function isProfileImagePath(path: string): boolean {
  return /^\/(?:employers\/[1-9]\d*\/logo|seekers\/[1-9]\d*\/avatar)$/.test(path);
}

/**
 * @param request Запрос публичного ресурса.
 * @param response Копия сетевого ответа.
 * @param image Сохраняется ли изображение профиля.
 */
export async function saveResponse(request: Request | string, response: Response, image: boolean): Promise<void> {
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
