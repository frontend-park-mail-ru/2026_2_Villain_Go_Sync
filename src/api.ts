import { API_URL } from './config';
import { normalizeAPIText } from './api-text';
import { CACHE_HEADER, isPublicCatalogPath, PUBLIC_API_CACHE, saveResponse } from './public-api-cache';
import { clearProfileImageCache, shouldCacheOnPage } from './service-worker';
import { parseConfigJSON } from './admin/config-json';
import { getLogoutVersion, publishLogout, setCurrentUser } from './session';

const STATUS_MESSAGES: Record<number, string> = {
  0: 'Не удалось связаться с сервером',
  400: 'Некорректный запрос',
  401: 'Нужно войти в аккаунт',
  403: 'Недостаточно прав',
  404: 'Не найдено',
  409: 'Такие данные уже существуют',
  422: 'Проверьте правильность заполнения полей',
};

export type UserRole = 'seeker' | 'employer';

export type Currency = 'RUB' | 'USD' | 'EUR';

/** Запись опыта, образования, проекта или культуры в порядке отображения. */
export type DetailRecord = Record<string, string | number | boolean | null>;
export interface CareerDetails {
  experience_items?: DetailRecord[];
  education_items?: DetailRecord[];
  skills?: { name: string }[];
  projects?: DetailRecord[];
}
export interface WorkPreferences {
  city?: string | null;
  work_format?: string | null;
  employment_type?: string | null;
  work_schedule?: string | null;
}
/**
 * Поля вакансии, которые заполняет работодатель.
 */
export interface VacancyFields extends WorkPreferences {
  responsibilities?: string;
  requirements?: string;
  offer?: string | null;
  experience_level?: string | null;
  work_hours?: string | null;
  office_address?: string | null;
  category_ids?: number[];
  /** Название. */
  title: string;
  /** Описание. */
  description: string;
  /** Зарплата от; `null`, если не указана. */
  salary_from: number | null;
  /** Зарплата до; `null`, если не указана. */
  salary_to: number | null;
  /** Валюта зарплаты. */
  currency: Currency;
}

/**
 * Вакансия в том виде, в котором её отдаёт бэкенд.
 */
export interface Vacancy extends VacancyFields {
  /** Статус избранного в каталоге и карточке текущего соискателя. */
  is_favorite?: boolean;
  categories?: string[];
  apply_until?: string | null;
  updated_at?: string;
  version?: number;
  /** Идентификатор вакансии. */
  id: number;
  /** Идентификатор работодателя. */
  employer_id: number;
  /** Название компании. */
  company_name: string;
  /** Адрес логотипа; пустой или отсутствующий, если изображения нет. */
  logo_url?: string | null;
  /** Дата публикации в формате ISO 8601. */
  created_at: string;
}

/**
 * Текстовые поля резюме, которые заполняет соискатель.
 */
export interface ResumeFields extends CareerDetails, WorkPreferences {
  target_position?: string | null;
  salary_from?: number | null;
  portfolio_url?: string | null;
  languages?: string | null;
  /** Название, например желаемая должность. */
  title: string;
  /** Описание навыков и интересов. */
  description: string;
  /** Опыт работы. */
  experience: string;
  /** Образование. */
  education: string;
}

/**
 * Резюме в том виде, в котором его отдаёт бэкенд.
 */
export interface Resume extends ResumeFields {
  /** Идентификатор резюме. */
  id: number;
  /** Идентификатор соискателя. */
  seeker_id: number;
  /** Дата создания в формате ISO 8601. */
  created_at: string;
  /** Дата последнего изменения в формате ISO 8601. */
  updated_at: string;
}

/**
 * Профиль компании.
 */
export interface Employer {
  industry?: string | null;
  team_size?: string | null;
  main_city?: string | null;
  benefits?: string | null;
  hiring_email?: string | null;
  office_address?: string | null;
  technologies?: { name: string }[];
  culture?: DetailRecord[];
  /** Путь логотипа относительно адреса API. */
  logo_url?: string | null;
  /** Название компании. */
  company_name: string;
  /** Описание компании. */
  description: string;
  /** Сайт компании. */
  website: string;
}

/**
 * Профиль соискателя.
 */
export interface Seeker extends CareerDetails {
  city?: string | null;
  messenger?: string | null;
  contact_email?: string | null;
  preferred_position?: string | null;
  preferred_cities?: string | null;
  work_format?: string | null;
  /** Путь фотографии относительно адреса API. */
  avatar_url?: string | null;
  /** Имя. */
  first_name: string;
  /** Фамилия. */
  last_name: string;
  /** Телефон. */
  phone: string;
  /** Рассказ о себе. */
  description: string;
}

/**
 * Почта и пароль из форм входа и регистрации.
 */
interface Credentials {
  /** Почта. */
  email: string;
  /** Пароль. */
  password: string;
}

/**
 * Возвращает текст ошибки для пользователя по HTTP-статусу.
 * @param status HTTP-статус ответа, 0 — сервер недоступен.
 * @returns Текст ошибки.
 */
function getStatusMessage(status: number): string {
  if (status >= 500) {
    return 'Ошибка сервера, попробуйте позже';
  }

  return STATUS_MESSAGES[status] ?? 'Не удалось выполнить запрос';
}

/**
 * Ошибка запроса к API. В `message` — текст для пользователя.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  /**
   * @param status HTTP-статус ответа, 0 — сервер недоступен.
   * @param body Тело ответа сервера.
   */
  constructor(status: number, body: unknown = null) {
    super(getStatusMessage(status));
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/**
 * Читает тело ответа: JSON, если он разбирается, иначе текст.
 * @param response Ответ сервера.
 * @param parseJson Парсер JSON для конкретного API.
 * @returns Тело ответа или `null`, если оно пустое.
 */
async function readBody(response: Response, parseJson: (text: string) => unknown = JSON.parse): Promise<unknown> {
  const text = await response.text();

  if (!text) {
    return null;
  }

  try {
    return parseJson(text);
  } catch {
    return text.trim();
  }
}

/**
 * Достаёт поле из разобранного тела ответа.
 * @param body Тело ответа.
 * @param key Название поля.
 * @returns Значение поля или `undefined`, если тело — не объект или поля в нём нет.
 */
function getField(body: unknown, key: string): unknown {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[key] : undefined;
}

// На эти запросы 401 означает неверные данные или отсутствие сессии, продлевать здесь нечего.
const NO_REFRESH_PATHS = ['/login', '/register', '/refresh', '/logout'];
const CSRF_EXEMPT_PATHS = ['/login', '/register', '/refresh'];
const CSRF_ERRORS = new Set(['csrf token missing', 'csrf header missing', 'csrf token mismatch']);

let refreshing: Promise<boolean> | null = null;

/**
 * Продлевает сессию по refresh-токену. Если несколько запросов получили 401 одновременно,
 * они ждут одного и того же продления.
 * @returns `true`, если бэкенд выдал новый access-токен.
 */
function refreshSession(): Promise<boolean> {
  refreshing ??= request('POST', '/refresh', { canRefresh: false })
    .then(
      () => true,
      (error: unknown) => {
        if (error instanceof ApiError && error.status === 401) { return false; }
        throw error;
      },
    )
    .finally(() => {
      refreshing = null;
    });

  return refreshing;
}

/**
 * Отправляет запрос к API вместе с cookie сессии и разбирает ответ.
 * Access-токен живёт недолго, поэтому на 401 сессия один раз продлевается и запрос повторяется;
 * если продлить не удалось, пользователь считается вышедшим.
 * @param method HTTP-метод.
 * @param path Путь относительно `API_URL`, например `/login`.
 * @param options Настройки запроса.
 * @param options.body Тело запроса, отправляется как JSON.
 * @param options.signal Сигнал для отмены запроса.
 * @param options.canRefresh Можно ли продлить сессию и повторить запрос при 401.
 * @param options.canRetryCsrf Можно ли обновить CSRF-cookie после отказа проверки токена.
 * @param options.normalizeText Нужно ли декодировать HTML-сущности в текстовых полях.
 * @param options.baseURL Базовый URL сервиса. Сессия продлевается через продуктовый API.
 * @param options.cache Правила браузерного кеширования запроса.
 * @param options.credentials Отправлять ли cookie с запросом.
 * @param options.parseJson Парсер JSON для источника данных.
 * @param options.responseType Формат успешного ответа. Ошибки всегда читаются как JSON или текст.
 * @param options.onCached Сообщает странице, что воркер вернул сохранённые данные.
 * @returns Файл, заголовки или содержимое поля `data` из ответа.
 * @throws {ApiError} Сервер недоступен или ответил ошибкой; в `body` — текст из поля `error`.
 */
async function request(
  method: string,
  path: string,
  {
    body,
    signal,
    canRefresh = !NO_REFRESH_PATHS.includes(path),
    canRetryCsrf = true,
    normalizeText = true,
    baseURL = API_URL,
    cache,
    credentials = 'include',
    parseJson,
    responseType = 'json',
    onCached,
  }: { body?: unknown; signal?: AbortSignal; canRefresh?: boolean; canRetryCsrf?: boolean; normalizeText?: boolean; baseURL?: string; cache?: RequestCache; credentials?: RequestCredentials; parseJson?: (text: string) => unknown; responseType?: 'json' | 'blob' | 'headers'; onCached?: () => void } = {},
): Promise<unknown> {
  const init: RequestInit = { method, credentials, signal, cache };
  const headers = new Headers();

  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !CSRF_EXEMPT_PATHS.includes(path)) {
    const token = document.cookie.split(';').map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith('csrf_token='))?.slice('csrf_token='.length);

    if (token) {
      headers.set('X-CSRF-Token', token);
    }
  }

  if (body !== undefined) {
    if (body instanceof FormData) {
      init.body = body;
    } else {
      headers.set('Content-Type', 'application/json');
      init.body = JSON.stringify(body);
    }
  }
  init.headers = headers;

  let response: Response;
  let data: unknown;

  try {
    // Воркер может получить управление между отправкой запроса и получением ответа.
    const saveOnPage = method === 'GET' && baseURL === API_URL && shouldCacheOnPage()
      && isPublicCatalogPath(path.split('?')[0], credentials);
    const url = `${baseURL}${path}`;
    response = await fetch(url, init);
    if (saveOnPage) { void saveResponse(url, response.clone(), false).catch(() => {}); }
    if (response.ok && responseType === 'blob') { return await response.blob(); }
    data = await readBody(response, parseJson);
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    throw new ApiError(0);
  }

  signal?.throwIfAborted();
  if (response.status === 401 && canRefresh) {
    const refreshed = await refreshSession();
    signal?.throwIfAborted();
    if (refreshed) {
      return request(method, path, { body, signal, canRefresh: false, canRetryCsrf, normalizeText, baseURL, cache, credentials, parseJson, responseType, onCached });
    }

    // Продлить не получилось — сессия закончилась, страницы для вошедших больше недоступны.
    setCurrentUser(null);
  }

  // CSRF проверяется до обработчика: отклонённый запрос ещё не изменил данные.
  if (response.status === 403 && canRetryCsrf && CSRF_ERRORS.has(String(getField(data, 'error')))) {
    const refreshed = await refreshSession();
    signal?.throwIfAborted();
    if (refreshed) {
      return request(method, path, { body, signal, canRefresh: false, canRetryCsrf: false, normalizeText, baseURL, cache, credentials, parseJson, responseType, onCached });
    }
    setCurrentUser(null);
  }

  // Бэкенд оборачивает ответы: { "data": ... } при успехе и { "error": "..." } при ошибке.
  if (!response.ok) {
    throw new ApiError(response.status, getField(data, 'error') ?? data);
  }

  if (responseType === 'headers') { return response.headers; }
  if (response.headers.get(CACHE_HEADER) === '1') { onCached?.(); }
  const payload = getField(data, 'data') ?? null;
  return normalizeText ? normalizeAPIText(payload) : payload;
}

/**
 * Загружает настройки продукта для текущей сессии.
 * @param signal Сигнал смены сессии или таймаута.
 * @returns Поле data из ответа бэкенда.
 */
export function getRuntimeConfig(signal: AbortSignal): Promise<unknown> {
  return request('GET', '/runtime-config', { signal, cache: 'no-store' });
}

/**
 * Отличает выключенную функцию от остальных отказов в доступе.
 * @param error Ошибка запроса.
 * @returns Отказал ли backend из-за флага.
 */
export function isFeatureDisabledError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.body === 'feature disabled';
}

/**
 * Отправляет запрос к административному API OnlineConf на текущем домене.
 * @param method HTTP-метод.
 * @param path Путь после /api/onlineconf/admin.
 * @param body Тело запроса для записи.
 * @param signal Сигнал отмены запроса.
 * @returns Поле data ответа.
 */
export function onlineConfRequest(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
  const parseJson = /^\/(?:keys(?:\?|$)|configs(?:\/|\?|$))/.test(path) ? parseConfigJSON : undefined;
  return request(method, `/onlineconf/admin${path}`, { body, signal, normalizeText: false, baseURL: '/api', parseJson });
}

const PROFILE_IMAGE_REVISION_KEY = 'hirenoon:profile-image-revision';
const profileImageRevisions = new Map<string, string>();

/**
 * Восстанавливает адрес последнего изменённого изображения после перезагрузки вкладки.
 * @returns Адрес с версией изображения, если он доступен.
 */
function readLegacyProfileImageURL(): URL | null {
  try {
    const url = sessionStorage.getItem(PROFILE_IMAGE_REVISION_KEY);
    return url ? new URL(url) : null;
  } catch { return null; }
}

const legacyProfileImageURL = readLegacyProfileImageURL();

/**
 * @param url Адрес изображения.
 * @returns Ключ версии, общий для вариантов одного адреса с разными параметрами.
 */
function profileImageRevisionKey(url: URL): string {
  return `${PROFILE_IMAGE_REVISION_KEY}:${url.origin}${url.pathname}`;
}

/**
 * @param url Адрес изображения из API.
 * @returns Версия после локального изменения или null, если версии ещё нет.
 */
function readProfileImageRevision(url: URL): string | null {
  const key = profileImageRevisionKey(url);
  try {
    const revision = localStorage.getItem(key);
    if (revision) { return revision; }
  } catch { /* Хранилище браузера может быть недоступно. */ }
  const revision = profileImageRevisions.get(key);
  if (revision) { return revision; }
  if (legacyProfileImageURL?.origin === url.origin && legacyProfileImageURL.pathname === url.pathname) {
    return legacyProfileImageURL.searchParams.get('image_revision');
  }
  return null;
}

/**
 * Возвращает адрес изображения только с сервера API, учитывая его локальное обновление.
 * @param path Путь из ответа профиля.
 * @returns Абсолютный адрес или пустая строка.
 */
export function profileImageURL(path?: string | null): string {
  if (typeof path !== 'string' || !path.trim()) { return ''; }
  try {
    const base = new URL(API_URL, window.location.origin);
    const url = new URL(path, base);
    if (url.origin !== base.origin || !/^https?:$/.test(url.protocol)) { return ''; }
    const revision = readProfileImageRevision(url);
    if (revision) { url.searchParams.set('image_revision', revision); }
    return url.href;
  } catch { return ''; }
}

/**
 * Загружает или удаляет изображение собственного профиля.
 * @param user Владелец изображения.
 * @param user.id Идентификатор владельца.
 * @param user.role Роль владельца.
 * @param file Изображение; `null` для удаления.
 * @param signal Сигнал ухода со страницы.
 * @returns Адрес новой версии изображения или пустая строка после удаления.
 */
export async function saveProfileImage({ id, role }: { id: number; role: UserRole }, file: File | null, signal: AbortSignal): Promise<string> {
  const isCompany = role === 'employer';
  const field = isCompany ? 'logo' : 'avatar';
  if (file) {
    const body = new FormData();
    body.append(field, file);
    await request('PUT', `/me/${field}`, { body, signal });
  } else {
    try {
      await request('DELETE', `/me/${field}`, { signal });
    } catch (error) {
      // Повторное удаление может вернуть 404 после уже выполненного запроса.
      if (!(error instanceof ApiError && error.status === 404)) { throw error; }
    }
  }

  const collection = isCompany ? 'employers' : 'seekers';
  const url = new URL(`${API_URL}/${collection}/${id}/${field}`, window.location.origin);
  await clearProfileImageCache(url).catch(() => {});
  const key = profileImageRevisionKey(url);
  const revision = String(Date.now());
  profileImageRevisions.set(key, revision);
  try { localStorage.setItem(key, revision); } catch { /* Версия остаётся доступна на открытой странице. */ }
  url.searchParams.set('image_revision', revision);
  return file ? url.href : '';
}

/**
 * Регистрирует пользователя; сессию бэкенд сохраняет в cookie.
 * @param data Данные формы.
 * @param data.email Почта.
 * @param data.password Пароль.
 * @param data.role Роль.
 * @throws {ApiError} 409 — почта уже занята, 400 — роль некорректна, 422 — почта или пароль не прошли проверку.
 */
export async function register({ email, password, role }: Credentials & { role: UserRole }): Promise<void> {
  try {
    await request('POST', '/register', { body: { email, password, role } });
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      error.message = 'Аккаунт с такой электронной почтой уже существует';
    }

    throw error;
  }
}

/**
 * Входит в аккаунт; сессию бэкенд сохраняет в cookie.
 * @param data Данные формы.
 * @param data.email Почта.
 * @param data.password Пароль.
 * @throws {ApiError} 401 — неверная почта или пароль, 422 — пароль не подходит под правила бэкенда,
 * то есть тоже заведомо неверный; в обоих случаях текст ошибки одинаковый.
 */
export async function login({ email, password }: Credentials): Promise<void> {
  try {
    await request('POST', '/login', { body: { email, password } });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 422)) {
      error.message = 'Неверная электронная почта или пароль';
    }

    throw error;
  }
}

/**
 * Выходит из аккаунта: cookie сессии может удалить только бэкенд.
 * @throws {ApiError} Сервер недоступен или ответил ошибкой.
 */
export async function logout(): Promise<void> {
  await request('POST', '/logout');
  publishLogout();
}

/**
 * Запрашивает у бэкенда, кто вошёл, и запоминает пользователя с подтверждёнными ID и ролью.
 * @throws {ApiError} Сессии нет или сервер ответил ошибкой.
 */
export async function fetchCurrentUser(): Promise<void> {
  const logoutVersion = getLogoutVersion();
  const data = await request('GET', '/me');
  if (logoutVersion !== getLogoutVersion()) { throw new ApiError(401); }
  const id = getField(data, 'id');
  const role = getField(data, 'role');

  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || (role !== 'seeker' && role !== 'employer')) {
    throw new ApiError(502);
  }

  setCurrentUser({ id, role });
}

/**
 * Проверяет по cookie, вошёл ли пользователь.
 * Сначала проверяется access-токен запросом `GET /me`; если бэкенд ответил 401, `request` сам продлевает
 * сессию по refresh-токену и повторяет запрос. Так вход не сбрасывается, когда access-токен ещё действует,
 * а refresh-токен уже нет.
 */
export async function restoreSession(): Promise<void> {
  try {
    await fetchCurrentUser();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) { setCurrentUser(null); }
    else { throw error; }
  }
}

export interface ListPage<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
  legacy?: boolean;
}

type ListPageOptions = { limit: number; cursor?: string; signal?: AbortSignal };

/**
 * @param data Данные страницы из API.
 * @returns Записи и курсор, выданный сервером.
 */
function readListPage<T>(data: unknown): ListPage<T> {
  const items = getField(data, 'items');
  const pagination = getField(data, 'pagination');
  const nextCursor = getField(pagination, 'next_cursor');
  const total = getField(pagination, 'total');
  if (!Array.isArray(items) || (nextCursor !== null && (typeof nextCursor !== 'string' || !nextCursor))) {
    throw new ApiError(500, data);
  }
  return { items, nextCursor, total: typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : undefined };
}

/**
 * @param path Путь списка с фильтрами.
 * @param options Размер страницы, курсор и сигнал отмены.
 * @param options.limit Количество записей в порции.
 * @param options.cursor Курсор предыдущей порции.
 * @param options.signal Сигнал отмены запроса.
 * @returns Одна порция записей или массив от сервера со старым контрактом.
 */
async function getListPage<T>(path: string, { limit, cursor, signal }: ListPageOptions): Promise<ListPage<T>> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) { params.set('cursor', cursor); }
  const data = await request('GET', path + (path.includes('?') ? '&' : '?') + params, { signal });
  if (data === null || Array.isArray(data)) { return { items: data ?? [], nextCursor: null, legacy: true }; }
  return readListPage<T>(data);
}

/**
 * Получает страницы списка по непрозрачному курсору.
 * @param path Путь списка, включая фильтры API.
 * @param signal Сигнал ухода со страницы.
 * @yields {T[]} Записи одной страницы в порядке API.
 */
async function* listPages<T>(path: string, signal?: AbortSignal): AsyncGenerator<T[]> {
  const seen = new Set<string>();
  let url = path;
  for (;;) {
    const data = await request('GET', url, { signal });
    if (data === null || Array.isArray(data)) {
      yield data ?? [];
      return;
    }
    const { items, nextCursor: next } = readListPage<T>(data);
    yield items;
    if (next === null) { return; }
    if (seen.has(next)) { throw new ApiError(500, data); }
    seen.add(next);
    url = path + (path.includes('?') ? '&' : '?') + new URLSearchParams({ cursor: next, limit: '100' });
  }
}

/**
 * @param path Путь списка, включая фильтры API.
 * @param signal Сигнал ухода со страницы.
 * @returns Все записи в порядке API.
 */
async function getList<T>(path: string, signal?: AbortSignal): Promise<T[]> {
  const records: T[] = [];
  for await (const items of listPages<T>(path, signal)) { records.push(...items); }
  return records;
}

/**
 * @param path Путь списка.
 * @param matches Условие выбора записи.
 * @param signal Сигнал ухода со страницы.
 * @returns Первая подходящая запись, если она есть.
 */
async function findListItem<T>(path: string, matches: (item: T) => boolean, signal?: AbortSignal): Promise<T | undefined> {
  for await (const items of listPages<T>(path, signal)) {
    const match = items.find(matches);
    if (match !== undefined) { return match; }
  }
  return undefined;
}

/**
 * @param signal Сигнал отмены загрузки.
 * @returns Справочник направлений вакансий.
 */
export async function getVacancyCategories(signal?: AbortSignal): Promise<{ id: number; name: string; vacancy_count?: number }[]> {
  return getList('/vacancy-categories', signal);
}

/**
 * @param filters Поисковый запрос и фильтры каталога.
 * @param options Настройки запроса страницы.
 * @param options.limit Размер страницы.
 * @param options.cursor Курсор из предыдущего ответа сервера.
 * @param options.signal Сигнал отмены запроса.
 * @param options.onCached Обработчик показа сохранённой выдачи.
 * @returns Страница каталога или список от API без курсорной пагинации.
 */
export async function getVacanciesPage(
  filters: URLSearchParams,
  { limit, cursor, signal, onCached }: { limit: number; cursor?: string; signal?: AbortSignal; onCached?: () => void },
): Promise<ListPage<Vacancy> | Vacancy[]> {
  const data = await request('GET', vacancyPagePath(filters, limit, cursor), { signal, onCached });
  return data === null || Array.isArray(data) ? data ?? [] : readListPage<Vacancy>(data);
}

/**
 * @param filters Поисковые параметры.
 * @param limit Размер страницы.
 * @param cursor Курсор для продолжения.
 * @returns Путь страницы каталога относительно API.
 */
function vacancyPagePath(filters: URLSearchParams, limit: number, cursor?: string): string {
  const params = new URLSearchParams(filters);
  params.set('limit', String(limit));
  if (cursor) { params.set('cursor', cursor); }
  return `/vacancies?${params}`;
}

/**
 * @param limit Размер страницы, с которым каталог запрашивает выдачу.
 * @param signal Сигнал отмены поиска.
 * @returns Сохранённые страницы общего каталога или null, если их нет.
 */
export async function getCachedVacancies(limit: number, signal: AbortSignal): Promise<Vacancy[] | null> {
  if (!('caches' in window)) { return null; }
  const filters = new URLSearchParams();
  const usedCursors = new Set<string>();
  const vacancies = new Map<number, Vacancy>();
  let cursor: string | undefined;
  for (;;) {
    signal.throwIfAborted();
    const url = new URL(API_URL + vacancyPagePath(filters, limit, cursor), location.origin);
    const response = await caches.match(url.href, { cacheName: PUBLIC_API_CACHE });
    if (!response?.ok) { return cursor === undefined ? null : [...vacancies.values()]; }
    const data = normalizeAPIText(getField(await readBody(response), 'data') ?? []);
    const page: ListPage<Vacancy> = Array.isArray(data) ? { items: data, nextCursor: null } : readListPage<Vacancy>(data);
    for (const item of page.items) { vacancies.set(item.id, item); }
    cursor = page.nextCursor ?? undefined;
    if (cursor === undefined || usedCursors.has(cursor)) { break; }
    usedCursors.add(cursor);
  }
  return [...vacancies.values()];
}

export interface UserNotification {
  id: number;
  user_id: number;
  type: string;
  title: string;
  text: string;
  created_at: string;
  read_at: string | null;
  application_id: number | null;
  vacancy_id: number | null;
}

export interface Indicators {
  unread_notifications_count: number;
  unseen_application_updates_count: number;
  new_applications_count: number;
}

/**
 * @param signal Сигнал смены пользователя.
 * @returns Счётчики уведомлений и откликов для шапки.
 */
export async function getIndicators(signal: AbortSignal): Promise<Indicators> {
  return await request('GET', '/me/indicators', { signal, cache: 'no-store' }) as Indicators;
}

/**
 * @param signal Сигнал ухода со страницы.
 * @param cursor Курсор следующей порции истории.
 * @param limit Сколько записей запрашивать за раз.
 * @returns Уведомления и верхняя граница прочтения текущего снимка.
 */
export async function getNotifications(signal: AbortSignal, cursor: string | undefined, limit: number): Promise<ListPage<UserNotification> & { readThrough: number }> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) { params.set('cursor', cursor); }
  const data = await request('GET', '/notifications?' + params, { signal, cache: 'no-store' });
  const readThrough = getField(data, 'read_through');
  if (typeof readThrough !== 'number' || !Number.isSafeInteger(readThrough) || readThrough < 0) { throw new ApiError(502); }
  return { ...readListPage<UserNotification>(data), readThrough };
}

/**
 * @param through Последний идентификатор на момент открытия истории.
 * @param signal Сигнал ухода со страницы.
 * @returns Время отметки для выделения непрочитанных записей на следующих страницах.
 */
export async function readNotifications(through: number, signal: AbortSignal): Promise<string | null> {
  const headers = await request('PATCH', '/notifications/read-all?through_id=' + through, { signal, responseType: 'headers' }) as Headers;
  return headers.get('X-Read-At');
}

/**
 * Скрывает уведомление в истории пользователя.
 * @param id Идентификатор уведомления.
 * @param signal Сигнал ухода со страницы.
 */
export async function dismissNotification(id: number, signal: AbortSignal): Promise<void> {
  await request('PATCH', '/notifications/' + id + '/dismiss', { signal });
}

/**
 * Подтверждает просмотр показанной версии отклика.
 * @param id Идентификатор отклика.
 * @param through Время последнего показанного изменения статуса.
 * @param signal Сигнал ухода со страницы.
 */
export async function markApplicationSeen(id: number, through: string, signal: AbortSignal): Promise<void> {
  await request('PATCH', '/applications/' + id + '/seen?through=' + encodeURIComponent(through), { signal });
}

/** Изменение этапа отклика. */
export interface ApplicationStatusEvent {
  status: string;
  status_changed_at: string;
  reason_code: string | null;
  status_comment: string | null;
}

/** Отклик соискателя с данными на момент отправки и историей статусов. */
export interface SeekerApplication extends ApplicationStatusEvent {
  id: number;
  vacancy_id: number;
  vacancy_version: number;
  vacancy_title: string;
  company_name: string;
  resume_id: number | null;
  resume_title: string;
  cover_letter: string | null;
  created_at: string;
  status_history?: ApplicationStatusEvent[];
}

export type SeekerApplicationGroup = 'all' | 'in_progress' | 'completed';
type SeekerApplicationFilters = { query?: string; statusGroup?: SeekerApplicationGroup };

/**
 * @param filters Поисковый запрос и группа статусов.
 * @param filters.query Поиск по названию вакансии или компании.
 * @param filters.statusGroup Группа статусов отклика.
 * @returns Путь списка откликов соискателя.
 */
function seekerApplicationsPath({ query, statusGroup }: SeekerApplicationFilters): string {
  const params = new URLSearchParams();
  if (query) { params.set('query', query); }
  if (statusGroup && statusGroup !== 'all') { params.set('status_group', statusGroup); }
  return params.size ? `/seeker/applications?${params}` : '/seeker/applications';
}

/**
 * @param signal Сигнал отмены загрузки.
 * @param filters Фильтры списка откликов.
 * @param filters.query Поиск по названию вакансии или компании.
 * @param filters.statusGroup Группа статусов отклика.
 * @returns Отклики текущего соискателя.
 */
export async function getMyApplications(
  signal?: AbortSignal,
  filters: SeekerApplicationFilters = {},
): Promise<SeekerApplication[]> {
  return getList(seekerApplicationsPath(filters), signal);
}

/**
 * @param filters Поисковый запрос и группа статусов.
 * @param options Размер страницы, курсор и сигнал отмены.
 * @returns Страница откликов соискателя.
 */
export function getMyApplicationsPage(filters: SeekerApplicationFilters, options: ListPageOptions): Promise<ListPage<SeekerApplication>> {
  return getListPage(seekerApplicationsPath(filters), options);
}

/**
 * @param id Идентификатор отклика соискателя.
 * @param signal Сигнал отмены загрузки.
 * @returns Отклик текущего соискателя, если он есть.
 */
export function getMyApplication(id: number, signal?: AbortSignal): Promise<SeekerApplication | undefined> {
  return findListItem<SeekerApplication>('/seeker/applications', (item) => item.id === id, signal);
}

/**
 * Загружает ленту вакансий.
 * @param options Настройки запроса.
 * @param options.signal Сигнал для отмены запроса.
 * @param options.employerId Ограничивает публичную выдачу вакансиями компании.
 * @returns Вакансии; пустой массив, если их нет.
 * @throws {ApiError} Сервер недоступен, ответил ошибкой или прислал не список.
 */
export async function getVacancies({ signal, employerId }: { signal?: AbortSignal; employerId?: number } = {}): Promise<Vacancy[]> {
  const path = employerId === undefined ? '/vacancies' : `/vacancies?employer_id=${employerId}`;
  const vacancies = await getList<Vacancy>(path, signal);
  return employerId === undefined ? vacancies : vacancies.filter((vacancy) => vacancy.employer_id === employerId);
}

/**
 * Загружает одну вакансию.
 * @param id Идентификатор вакансии.
 * @param options Настройки запроса.
 * @param options.signal Сигнал для отмены запроса.
 * @returns Вакансия.
 * @throws {ApiError} 404 — вакансии нет; сервер недоступен или ответил ошибкой.
 */
export async function getVacancy(id: number, { signal }: { signal?: AbortSignal } = {}): Promise<Vacancy> {
  return toVacancy(await request('GET', `/vacancies/${id}`, { signal }));
}

/** Вакансия с личной заметкой текущего соискателя. */
export interface FavoriteVacancy extends Vacancy {
  note: string | null;
}

/**
 * @param signal Сигнал ухода со страницы.
 * @returns Все страницы избранного от последних добавленных к более ранним.
 */
export function getFavoriteVacancies(signal: AbortSignal): Promise<FavoriteVacancy[]> {
  return getList('/favorites/vacancies', signal);
}

/**
 * @param id Идентификатор вакансии в избранном.
 * @param note Текст заметки или null для удаления.
 * @param signal Сигнал ухода со страницы.
 */
export async function setFavoriteNote(id: number, note: string | null, signal: AbortSignal): Promise<void> {
  const path = `/favorites/vacancies/${id}/note`;
  if (note === null) {
    await request('DELETE', path, { signal });
  } else {
    await request('PUT', path, { body: { body: note }, signal });
  }
}

/**
 * @param id Идентификатор вакансии.
 * @param saved Добавить вакансию в избранное или убрать из него.
 */
export async function setFavorite(id: number, saved: boolean): Promise<void> {
  await request(saved ? 'PUT' : 'DELETE', `/favorites/vacancies/${id}`);
}

/**
 * Проверяет, что бэкенд вернул вакансию, а не что-то другое.
 * @param data Содержимое поля `data` из ответа.
 * @returns Вакансия.
 * @throws {ApiError} Ответ не похож на вакансию.
 */
function toVacancy(data: unknown): Vacancy {
  if (typeof data !== 'object' || data === null) {
    throw new ApiError(500, data);
  }

  return data as Vacancy;
}

/**
 * Загружает вакансии вошедшего работодателя.
 * @param options Настройки запроса.
 * @param options.signal Сигнал для отмены запроса.
 * @returns Вакансии; пустой массив, если их нет.
 * @throws {ApiError} 403 — пользователь не работодатель; сервер недоступен или ответил ошибкой.
 */
export async function getEmployerVacancies({ signal }: { signal?: AbortSignal } = {}): Promise<Vacancy[]> {
  return getList('/employer/vacancies', signal);
}

/**
 * @param filters Поиск, сортировка и фильтры вакансий.
 * @param options Размер страницы, курсор и сигнал отмены.
 * @returns Страница вакансий текущего работодателя.
 */
export function getEmployerVacanciesPage(filters: URLSearchParams, options: ListPageOptions): Promise<ListPage<Vacancy>> {
  return getListPage(filters.size ? `/employer/vacancies?${filters}` : '/employer/vacancies', options);
}

/**
 * Создаёт вакансию; доступно работодателю с заполненным профилем компании.
 * @param fields Поля вакансии.
 * @returns Созданная вакансия.
 * @throws {ApiError} 403 — пользователь не работодатель или не заполнил профиль, 400 — поля не прошли проверку.
 */
export async function createVacancy(fields: VacancyFields): Promise<Vacancy> {
  return toVacancy(await request('POST', '/vacancies', { body: fields }));
}

/**
 * Сохраняет изменения в вакансии; доступно только её работодателю.
 * @param id Идентификатор вакансии.
 * @param fields Новые значения полей.
 * @returns Изменённая вакансия.
 * @throws {ApiError} 403 — вакансия чужая, 404 — вакансии нет, 400 — поля не прошли проверку.
 */
export async function updateVacancy(id: number, fields: VacancyFields): Promise<Vacancy> {
  return toVacancy(await request('PATCH', `/vacancies/${id}`, { body: fields }));
}

/**
 * Удаляет вакансию; доступно только её работодателю.
 * @param id Идентификатор вакансии.
 * @throws {ApiError} Нет прав, вакансии нет или сервер ответил ошибкой.
 */
export async function deleteVacancy(id: number): Promise<void> {
  await request('DELETE', `/vacancies/${id}`);
}

/**
 * Загружает публичный профиль компании.
 * @param id Идентификатор работодателя.
 * @param options Настройки запроса.
 * @param options.signal Сигнал для отмены запроса.
 * @param options.anonymous Получить публичную версию карточки без cookie.
 * @returns Профиль компании.
 * @throws {ApiError} 404 — профиль не заполнен; сервер недоступен или ответил ошибкой.
 */
export async function getEmployer(id: number, { signal, anonymous = false }: { signal?: AbortSignal; anonymous?: boolean } = {}): Promise<Employer> {
  return (await request('GET', `/employers/${id}`, anonymous
    ? { signal, cache: 'no-cache', credentials: 'omit', canRefresh: false, canRetryCsrf: false }
    : { signal, cache: 'no-cache' })) as Employer;
}

/**
 * Проверяет, что бэкенд вернул резюме, а не что-то другое.
 * @param data Содержимое поля `data` из ответа.
 * @returns Резюме.
 * @throws {ApiError} Ответ не похож на резюме.
 */
function toResume(data: unknown): Resume {
  if (typeof data !== 'object' || data === null) {
    throw new ApiError(500, data);
  }

  return data as Resume;
}

/**
 * Загружает одно резюме.
 * @param id Идентификатор резюме.
 * @param options Настройки запроса.
 * @param options.signal Сигнал для отмены запроса.
 * @returns Резюме.
 * @throws {ApiError} 404 — резюме нет; сервер недоступен или ответил ошибкой.
 */
export async function getResume(id: number, { signal }: { signal?: AbortSignal } = {}): Promise<Resume> {
  return toResume(await request('GET', `/resumes/${id}`, { signal }));
}

/**
 * Загружает PDF резюме без сохранения персональных данных в HTTP-кеше.
 * @param id Идентификатор резюме.
 * @param signal Сигнал отмены при уходе со страницы.
 * @returns Проверенный файл резюме.
 */
export async function getResumePdf(id: number, signal: AbortSignal): Promise<Blob> {
  const file = await request('GET', `/resumes/${id}/pdf`, { signal, cache: 'no-store', responseType: 'blob' });
  if (!(file instanceof Blob) || file.type.split(';')[0] !== 'application/pdf' || await file.slice(0, 5).text() !== '%PDF-') {
    throw new Error('Сервер не вернул PDF. Попробуйте ещё раз');
  }
  return file;
}

/**
 * Загружает все резюме соискателя.
 * @param seekerId Идентификатор соискателя.
 * @param options Настройки запроса.
 * @param options.signal Сигнал для отмены запроса.
 * @returns Резюме; пустой массив, если их нет.
 * @throws {ApiError} Сервер недоступен или ответил ошибкой.
 */
export async function getSeekerResumes(seekerId: number, { signal }: { signal?: AbortSignal } = {}): Promise<Resume[]> {
  return getList('/resumes?seeker_id=' + seekerId, signal);
}

/**
 * Создаёт резюме; доступно только соискателю.
 * @param fields Поля резюме.
 * @returns Созданное резюме.
 * @throws {ApiError} 403 — пользователь не соискатель, 422 — нет названия; сервер ответил ошибкой.
 */
export async function createResume(fields: ResumeFields): Promise<Resume> {
  return toResume(await request('POST', '/resumes', { body: fields }));
}

/**
 * Сохраняет изменения в резюме; доступно только его владельцу.
 * @param id Идентификатор резюме.
 * @param fields Новые значения полей.
 * @returns Изменённое резюме.
 * @throws {ApiError} 404 — резюме нет или оно чужое, 422 — нет названия; сервер ответил ошибкой.
 */
export async function updateResume(id: number, fields: ResumeFields): Promise<Resume> {
  return toResume(await request('PUT', `/resumes/${id}`, { body: fields }));
}

/**
 * Удаляет резюме; доступно только его владельцу.
 * @param id Идентификатор резюме.
 * @throws {ApiError} Нет прав, резюме нет или сервер ответил ошибкой.
 */
export async function deleteResume(id: number): Promise<void> {
  await request('DELETE', `/resumes/${id}`);
}

/**
 * Загружает профиль соискателя.
 * @param id Идентификатор соискателя.
 * @param options Настройки запроса.
 * @param options.signal Сигнал для отмены запроса.
 * @returns Профиль.
 * @throws {ApiError} 404 — профиль ещё не заполнен; сервер недоступен или ответил ошибкой.
 */
export async function getSeeker(id: number, { signal }: { signal?: AbortSignal } = {}): Promise<Seeker> {
  return (await request('GET', `/seekers/${id}`, { signal, cache: 'no-cache' })) as Seeker;
}

/**
 * Сохраняет профиль вошедшего соискателя; если его ещё нет, бэкенд его создаёт.
 * @param profile Поля профиля.
 * @param signal Сигнал ухода со страницы.
 * @throws {ApiError} 403 — пользователь не соискатель, 422 — нет имени; сервер ответил ошибкой.
 */
export async function saveSeekerProfile(profile: Seeker, signal: AbortSignal): Promise<void> {
  await request('PUT', '/profile/seeker', { body: profile, signal });
}

/**
 * Сохраняет профиль компании вошедшего работодателя; если его ещё нет, бэкенд его создаёт.
 * @param profile Поля профиля.
 * @param signal Сигнал ухода со страницы.
 * @throws {ApiError} 403 — пользователь не работодатель, 422 — нет названия; сервер ответил ошибкой.
 */
export async function saveEmployerProfile(profile: Employer, signal: AbortSignal): Promise<void> {
  await request('PUT', '/profile/employer', { body: profile, signal });
}

/**
 * Откликается на вакансию от имени вошедшего соискателя.
 * @param vacancyId Идентификатор вакансии.
 * @param application Отклик.
 * @param application.resumeId Идентификатор резюме, с которым соискатель откликается.
 * @param application.coverLetter Сопроводительное письмо; пустая строка — без письма.
 * @throws {ApiError} 409 — с этим резюме уже откликались, 403 — пользователь не соискатель или резюме чужое.
 */
export async function applyToVacancy(
  vacancyId: number,
  { resumeId, coverLetter }: { resumeId: number; coverLetter: string },
): Promise<void> {
  await request('POST', `/vacancies/${vacancyId}/applications`, {
    body: { resume_id: resumeId, cover_letter: coverLetter || null },
  });
}

/**
 * Отклик на вакансию в том виде, в котором его видит работодатель.
 */
export interface Applicant {
  /** Идентификатор отклика. */
  application_id: number;
  /** Идентификатор вакансии. */
  vacancy_id: number;
  /** Название вакансии на момент отклика. */
  vacancy_title: string;
  /** Идентификатор соискателя. */
  seeker_id: number;
  /** Идентификатор приложенного резюме. */
  resume_id: number | null;
  status_comment?: string | null;
  reason_code?: string | null;
  status_changed_at?: string | null;
  status_history?: ApplicationStatusEvent[];
  /** Адрес фотографии соискателя; пустой или отсутствующий, если изображения нет. */
  avatar_url?: string | null;
  /** Сопроводительное письмо. */
  cover_letter: string | null;
  /** Имя соискателя. */
  first_name: string;
  /** Фамилия соискателя. */
  last_name: string;
  /** Текущий этап отклика. */
  status: string;
  /** Дата отклика в формате ISO 8601. */
  applied_at: string;
  /** Название резюме, с которым откликнулись. */
  resume_title: string;
}

type EmployerApplicantFilters = { query?: string; vacancyId?: number; appliedFrom?: string; appliedTo?: string };

/**
 * @param filters Поиск, вакансия и даты подачи отклика.
 * @param filters.query Поисковый запрос.
 * @param filters.vacancyId Ограничение одной вакансией.
 * @param filters.appliedFrom Начало периода в UTC, включительно.
 * @param filters.appliedTo Конец периода в UTC, включительно.
 * @returns Путь выдачи откликов работодателя.
 */
function employerApplicantsPath({ query, vacancyId, appliedFrom, appliedTo }: EmployerApplicantFilters): string {
  const path = vacancyId ? `/vacancies/${vacancyId}/applicants` : '/employer/applications';
  const params = new URLSearchParams();
  if (query) { params.set('query', query); }
  if (appliedFrom) { params.set('applied_from', appliedFrom); }
  if (appliedTo) { params.set('applied_to', appliedTo); }
  return params.size ? `${path}?${params}` : path;
}

/**
 * Загружает отклики на вакансии текущего работодателя.
 * @param options Настройки запроса.
 * @param options.signal Сигнал для отмены запроса.
 * @param options.query Поисковый запрос.
 * @param options.vacancyId Ограничение одной вакансией.
 * @param options.appliedFrom Начало периода в UTC, включительно.
 * @param options.appliedTo Конец периода в UTC, включительно.
 * @returns Отклики; пустой массив, если их нет.
 * @throws {ApiError} 403 — вакансия чужая; сервер недоступен или ответил ошибкой.
 */
export async function getEmployerApplicants(
  { signal, ...filters }: EmployerApplicantFilters & { signal?: AbortSignal } = {},
): Promise<Applicant[]> {
  return getList(employerApplicantsPath(filters), signal);
}

/**
 * @param filters Поиск, вакансия и даты подачи отклика.
 * @param options Размер страницы, курсор и сигнал отмены.
 * @returns Страница откликов работодателя.
 */
export function getEmployerApplicantsPage(filters: EmployerApplicantFilters, options: ListPageOptions): Promise<ListPage<Applicant>> {
  return getListPage(employerApplicantsPath(filters), options);
}

/**
 * @param id Идентификатор отклика работодателя.
 * @param signal Сигнал отмены загрузки.
 * @returns Отклик на вакансию текущего работодателя, если он есть.
 */
export function getEmployerApplicant(id: number, signal?: AbortSignal): Promise<Applicant | undefined> {
  return findListItem<Applicant>('/employer/applications', (item) => item.application_id === id, signal);
}

/**
 * Сохраняет этап отклика, комментарий и причину отказа.
 * @param id Отклик работодателя.
 * @param fields Выбранный этап и комментарий.
 * @param fields.status Новый этап.
 * @param fields.reason_code Причина отказа.
 * @param fields.comment Комментарий работодателя.
 * @returns Сохранённый этап и время изменения.
 */
export async function changeApplicationStatus(
  id: number, fields: { status: string; reason_code?: string; comment?: string },
): Promise<ApplicationStatusEvent> {
  return await request('PATCH', '/employer/applications/' + id + '/status', { body: fields }) as ApplicationStatusEvent;
}
