// Клиентские проверки показывают ошибки до отправки формы; сервер проверяет данные независимо.
const EMAIL_PATTERN = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const PASSWORD_CHARS_PATTERN = /^[A-Za-z0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]+$/;

const MAX_EMAIL_LENGTH = 254;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 72;

/**
 * Проверяет почту.
 * @param email Почта.
 * @returns Текст ошибки или пустая строка, если почта корректна.
 */
export function getEmailError(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email) || local.length > 64 ||
    local.startsWith('.') || local.endsWith('.') || local.includes('..') || !isValidHostname(domain)) {
    return 'Введите электронную почту в формате name@example.com';
  }

  return '';
}

/**
 * Проверяет непустые доменные метки без дефисов на краях.
 * @param hostname Домен в ASCII или punycode.
 * @returns Корректен ли домен с точкой.
 */
function isValidHostname(hostname: string): boolean {
  return hostname.length <= 253 && hostname.includes('.') && hostname.split('.').every((label) =>
    label.length <= 63 && /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(label));
}

/**
 * Проверяет наличие видимых символов в обязательном поле.
 * @param value Значение поля.
 * @returns Есть ли текст кроме пробелов и форматирующих символов.
 */
export function hasVisibleText(value: string): boolean {
  return value.replace(/[\s\p{Cf}]/gu, '').length > 0;
}

export const MAX_VACANCY_TITLE_LENGTH = 100;
export const MAX_VACANCY_DESCRIPTION_LENGTH = 10_000;

export const RESUME_FIELD_LIMITS = { title: 100, description: 10_000, experience: 5000, education: 2000 } as const;
export const PROFILE_FIELD_LIMITS = {
  firstName: 100, lastName: 100, companyName: 200, description: 10_000,
} as const;

const RESUME_FIELD_LABELS = { title: 'название', description: 'описание', experience: 'опыт', education: 'образование' } as const;
const PROFILE_FIELD_LABELS = {
  firstName: 'имя', lastName: 'фамилию', companyName: 'название компании', description: 'описание',
} as const;

/**
 * Считает символы Unicode, считая эмодзи вне BMP одним символом.
 * @param value Текст поля.
 * @returns Количество кодовых точек Unicode.
 */
export function countCharacters(value: string): number {
  return Array.from(value).length;
}

/**
 * Проверяет длину поля и формирует сообщение с его названием.
 * @param value Текст поля.
 * @param limit Максимальное количество символов.
 * @param label Название поля в винительном падеже.
 * @returns Текст ошибки или пустая строка.
 */
function getLengthError(value: string, limit: number, label: string): string {
  return countCharacters(value) > limit ? `Сократите ${label} до ${limit.toLocaleString('ru-RU').replace(/\s/g, ' ')} символов` : '';
}

/**
 * Проверяет поле резюме, включая обязательность названия.
 * @param name Имя поля формы.
 * @param value Значение поля до обрезки пробелов.
 * @returns Текст ошибки или пустая строка.
 */
export function getResumeFieldError(name: keyof typeof RESUME_FIELD_LIMITS, value: string): string {
  if (name === 'title' && !hasVisibleText(value)) { return 'Введите название резюме'; }
  return getLengthError(value, RESUME_FIELD_LIMITS[name], RESUME_FIELD_LABELS[name]);
}

/**
 * Проверяет длину, обязательность и формат поля профиля.
 * @param name Имя поля формы.
 * @param value Значение поля до обрезки пробелов.
 * @returns Текст ошибки или пустая строка.
 */
export function getProfileFieldError(name: keyof typeof PROFILE_FIELD_LIMITS | 'phone' | 'website', value: string): string {
  if (name === 'phone') { return getPhoneError(value); }
  if (name === 'website') { return getWebsiteError(value); }
  if (name === 'lastName' && !hasVisibleText(value)) { return 'Введите фамилию'; }
  if (name === 'firstName' && !hasVisibleText(value)) { return 'Введите имя'; }
  if (name === 'companyName' && !hasVisibleText(value)) { return 'Введите название компании'; }
  const lengthError = getLengthError(value, PROFILE_FIELD_LIMITS[name], PROFILE_FIELD_LABELS[name]);
  if (lengthError) { return lengthError; }
  return '';
}

/**
 * Проверяет обязательное название вакансии и его длину.
 * @param value Название вакансии.
 * @returns Сообщение об ошибке или пустая строка.
 */
export function getVacancyTitleError(value: string): string {
  if (!hasVisibleText(value)) { return 'Введите название вакансии'; }
  return getLengthError(value, MAX_VACANCY_TITLE_LENGTH, 'название');
}

/**
 * Проверяет длину необязательного описания вакансии.
 * @param value Описание вакансии.
 * @returns Сообщение об ошибке или пустая строка.
 */
export function getVacancyDescriptionError(value: string): string {
  return getLengthError(value, MAX_VACANCY_DESCRIPTION_LENGTH, 'описание');
}

export const MAX_COVER_LETTER_LENGTH = 10_000;

/**
 * Проверяет формат и размер выбранного изображения профиля.
 * @param file Выбранный файл.
 * @returns Текст ошибки или пустая строка.
 */
export function getProfileImageError(file: File): string {
  return !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size === 0 || file.size > 10 * 1024 * 1024
    ? 'Выберите PNG, JPEG или WebP размером от 1 байта до 10 МБ' : '';
}

/**
 * Проверяет длину письма с запасом относительно лимита JSON-запроса API в 64 КиБ.
 * @param value Сопроводительное письмо.
 * @returns Сообщение об ошибке или пустая строка.
 */
export function getCoverLetterError(value: string): string {
  return value.length > MAX_COVER_LETTER_LENGTH ? 'Сократите письмо до 10 000 символов' : '';
}

/**
 * Проверяет пароль для регистрации: длина, регистр букв, цифра и допустимые символы.
 * @param password Пароль.
 * @returns Текст ошибки или пустая строка, если пароль подходит.
 */
export function getPasswordError(password: string): string {
  const isValid =
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    PASSWORD_CHARS_PATTERN.test(password);

  return isValid ? '' : 'Пароль не соответствует требованиям';
}

// Телефон и сайт бэкенд не проверяет, поэтому правила ниже есть только на фронтенде.
const PHONE_CHARS_PATTERN = /^\+?[\d\s()-]+$/;
const MIN_PHONE_DIGITS = 10;
const MAX_PHONE_DIGITS = 15;
const MAX_PHONE_LENGTH = 30;

/**
 * Проверяет формат телефона, количество цифр и общую длину строки с разделителями.
 * @param phone Телефон; пустой допускается.
 * @returns Текст ошибки или пустая строка, если телефон подходит.
 */
export function getPhoneError(phone: string): string {
  if (phone.length > MAX_PHONE_LENGTH) { return 'Введите корректный номер телефона'; }
  const normalized = phone.trim();
  const digits = normalized.replace(/\D/g, '').length;
  const isValid =
    !normalized || (PHONE_CHARS_PATTERN.test(normalized) && digits >= MIN_PHONE_DIGITS && digits <= MAX_PHONE_DIGITS);

  return isValid ? '' : 'Введите корректный номер телефона';
}

const MAX_WEBSITE_LENGTH = 255;

/**
 * Проверяет формат и длину адреса сайта; пустой адрес допускается.
 * @param website Адрес из поля формы.
 * @returns Текст ошибки или пустая строка.
 */
export function getWebsiteError(website: string): string {
  return countCharacters(website) > MAX_WEBSITE_LENGTH || normalizeWebsite(website.trim()) === null
    ? 'Введите корректный адрес сайта' : '';
}

/**
 * Приводит адрес сайта к виду с протоколом: `example.ru` → `https://example.ru`.
 * @param website Адрес; пустой допускается.
 * @returns Адрес с протоколом, пустая строка для пустого адреса или `null`, если адрес некорректен.
 */
export function normalizeWebsite(website: string): string | null {
  if (!website) {
    return '';
  }

  const withProtocol = /^[a-z][a-z\d+.-]*:/i.test(website) ? website : `https://${website}`;
  if (countCharacters(withProtocol) > MAX_WEBSITE_LENGTH) { return null; }

  try {
    const url = new URL(withProtocol);

    return /^https?:$/.test(url.protocol) && isValidHostname(url.hostname) &&
      !url.username && !url.password && !/\s/.test(website) ? withProtocol : null;
  } catch {
    return null;
  }
}

/**
 * Возвращает адрес сайта для ссылки, если его безопасно подставить в `href`.
 * @param website Адрес из профиля.
 * @returns Ссылка или `null`, если адрес не начинается с http:// или https://.
 */
export function getWebsiteHref(website: string): string | null {
  return /^https?:\/\//i.test(website) ? normalizeWebsite(website) : null;
}
