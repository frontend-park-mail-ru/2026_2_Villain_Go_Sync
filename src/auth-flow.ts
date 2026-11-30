export const ONLINECONF_PATH = '/admin/onlineconf/';

/** @returns Разрешённый адрес возврата после входа или регистрации. */
export function authReturnPath(): string | null {
  const next = new URLSearchParams(location.search).get('next');
  return next === ONLINECONF_PATH || (next && /^\/(vacancies|resumes)\/[1-9]\d*$/.test(next)) ? next : null;
}

/**
 * @param path Путь формы входа или регистрации.
 * @param next Внутренний путь, который нужно открыть после подтверждения сессии.
 * @returns Адрес формы с параметром возврата, если он задан.
 */
export function authPath(path: '/login' | '/register', next = authReturnPath()): string {
  return next ? path + '?' + new URLSearchParams({ next }) : path;
}
