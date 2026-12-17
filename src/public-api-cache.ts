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
