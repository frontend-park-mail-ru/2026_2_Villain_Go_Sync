export const ONLINECONF_PATH = '/admin/onlineconf/';
const returnRoutes = /^\/(?:favorites|notifications|profile(?:\/edit)?|my\/(?:vacancies|applications(?:\/[1-9]\d*)?)|applicants(?:\/[1-9]\d*)?|seekers\/[1-9]\d*|vacancies\/(?:new|[1-9]\d*(?:\/edit)?)|resumes(?:\/(?:new|[1-9]\d*(?:\/edit)?))?)\/?$/;

/** @returns Разрешённый адрес возврата после входа или регистрации. */
export function authReturnPath(): string | null {
  const next = new URLSearchParams(location.search).get('next');
  if (next === ONLINECONF_PATH) { return next; }
  if (!next?.startsWith('/')) { return null; }
  try {
    const url = new URL(next, location.origin);
    return url.origin === location.origin && returnRoutes.test(url.pathname) ? url.pathname + url.search + url.hash : null;
  } catch {
    return null;
  }
}

/**
 * @param path Путь формы входа или регистрации.
 * @param next Внутренний путь, который нужно открыть после подтверждения сессии.
 * @returns Адрес формы с параметром возврата, если он задан.
 */
export function authPath(path: '/login' | '/register', next = authReturnPath()): string {
  return next ? path + '?' + new URLSearchParams({ next }) : path;
}
