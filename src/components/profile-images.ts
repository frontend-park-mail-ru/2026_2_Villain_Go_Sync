import type { UserRole } from '../api';
import { profileImageURL } from '../api';
import { cacheInitialImage } from '../service-worker';

/** Обновление изображения, предпросмотра или инициалов собственного профиля. */
type ProfileAvatarChange = {
  /** Владелец профиля. */
  id: number;
  /** Роль владельца. */
  role: UserRole;
} & ({
  /** Абсолютный адрес или пустая строка после удаления. */
  url: string;
} | {
  /** Адрес предпросмотра, пустая строка при удалении или null при отмене изменения. */
  previewUrl: string | null;
} | {
  /** Инициалы из сохранённого имени или названия компании. */
  initials: string;
});

const SAVED_AVATAR_EVENT = 'hirenoon:saved-profile-image';
const listeners = new Set<(change: ProfileAvatarChange, remote: boolean) => void>();
const MAX_CACHED_IMAGE_GROUPS = 48;
const PROFILE_IMAGE_EDGE = 512;
const LARGE_PROFILE_IMAGE_BYTES = 128 * 1024;
let cardImages = new WeakMap<HTMLElement, Map<string, HTMLElement[]>>();

/**
 * Собирает инициалы для заглушки вместо фото.
 * @param names Имя и фамилия.
 * @returns Инициалы первых двух слов.
 */
export function getProfileInitials(...names: (string | null | undefined)[]): string {
  return names
    .flatMap((name) => (name ?? '').trim().split(/\s+/))
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('');
}

/**
 * @param name Название компании.
 * @returns Первый заглавный символ для заглушки логотипа.
 */
export function getCompanyInitial(name?: string | null): string {
  return name?.trim().toUpperCase().match(/^./u)?.[0] ?? '';
}

/**
 * Читает выбранное изображение для локального предпросмотра.
 * @param file Выбранный файл.
 * @returns Data URL изображения в Base64.
 */
export async function readProfileImagePreview(file: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = url;
  await image.decode();
  return url;
}

// Оставляем src ключом кэша. Новые байты показываем без повторного сетевого запроса.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', async ({ data }) => {
    if (data?.type !== 'profile-image-updated' || typeof data.url !== 'string') { return; }
    const images = [...document.images].filter((image) => image.src === data.url);
    // В запасе карточек могут остаться отсоединённые элементы со старым логотипом.
    cardImages = new WeakMap();
    if (!images.length) { return; }
    if (data.image === null) {
      for (const image of images) { image.dispatchEvent(new Event('profile-image-removed')); }
      return;
    }
    if (!(data.image instanceof Blob)) { return; }
    const preview = await readProfileImagePreview(data.image).catch(() => null);
    if (!preview) { return; }
    for (const image of images) {
      if (image.src === data.url && image.isConnected) { image.srcset = preview; }
    }
  });
}

/**
 * @param file PNG из поля загрузки.
 * @returns Есть ли у PNG параметры анимации перед данными изображения.
 */
async function isAnimatedPNG(file: File): Promise<boolean> {
  const data = new DataView(await file.arrayBuffer());
  const animationControl = 0x6163544c; // acTL
  const imageData = 0x49444154; // IDAT
  for (let offset = 8; offset + 12 <= data.byteLength; offset += data.getUint32(offset) + 12) {
    const type = data.getUint32(offset + 4);
    if (type === animationControl) { return true; }
    if (type === imageData) { break; }
  }
  return false;
}

/**
 * Уменьшает тяжёлое статичное фото или логотип для загрузки в профиль.
 * @param file Изображение, проверенное редактором.
 * @returns Уменьшенный WebP, если браузер смог сократить размер файла, или исходный файл.
 */
export async function prepareProfileImageUpload(file: File): Promise<File> {
  if (file.size <= LARGE_PROFILE_IMAGE_BYTES || file.type === 'image/webp') { return file; }
  try {
    if (file.type === 'image/png' && await isAnimatedPNG(file)) { return file; }
    const image = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    try {
      const scale = Math.min(1, PROFILE_IMAGE_EDGE / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      if (!context) { return file; }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
    } finally {
      image.close();
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.88));
    if (blob?.type === 'image/webp' && blob.size < file.size) {
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.webp', { type: blob.type });
    }
  } catch { /* Браузер может не поддерживать перекодирование. */ }
  return file;
}

/**
 * Подписывает на обновление аватарки без перезагрузки страницы.
 * @param listener Обработчик изменения.
 * @param signal Сигнал ухода со страницы.
 */
export function onProfileAvatarChange(listener: (change: ProfileAvatarChange, remote: boolean) => void, signal?: AbortSignal): void {
  if (signal?.aborted) { return; }
  listeners.add(listener);
  signal?.addEventListener('abort', () => listeners.delete(listener), { once: true });
}

/**
 * Сообщает о предпросмотре или о сохранении изображения и инициалов.
 * @param change Новые данные аватарки владельца.
 */
export function notifyProfileAvatarChange(change: ProfileAvatarChange): void {
  for (const listener of listeners) { listener(change, false); }
  if ('url' in change) {
    try { localStorage.setItem(SAVED_AVATAR_EVENT, JSON.stringify(change)); } catch { /* Хранилище может быть недоступно. */ }
  }
}

window.addEventListener('storage', (event) => {
  if (event.key !== SAVED_AVATAR_EVENT || !event.newValue) { return; }
  let change: ProfileAvatarChange;
  try { change = JSON.parse(event.newValue); } catch { return; }
  if (!change || !Number.isSafeInteger(change.id) || (change.role !== 'seeker' && change.role !== 'employer')
    || !('url' in change) || typeof change.url !== 'string') { return; }
  const url = profileImageURL(change.url);
  if (change.url && !url) { return; }
  for (const listener of listeners) { listener({ ...change, url }, true); }
  const path = change.role === 'employer' ? `/employers/${change.id}/logo` : `/seekers/${change.id}/avatar`;
  for (const frame of document.querySelectorAll<HTMLElement>('[data-image-url]')) {
    const src = profileImageURL(frame.dataset.imageUrl);
    if (!src || !new URL(src).pathname.endsWith(path)) { continue; }
    mountImage(frame, url, frame.textContent?.trim() || '?', true);
  }
});

/**
 * Показывает аватар профиля и применяет сохранённые изменения из других вкладок.
 * @param container Рамка изображения.
 * @param url Адрес текущей картинки.
 * @param fallback Инициалы или иконка роли.
 * @param owner Владелец профиля.
 * @param owner.id Идентификатор.
 * @param owner.role Роль.
 * @param signal Сигнал ухода со страницы.
 */
export function mountProfileAvatar(
  container: HTMLElement, url: string, fallback: string | { role: UserRole },
  { id, role }: { id: number; role: UserRole }, signal: AbortSignal,
): void {
  mountImage(container, url, fallback);
  onProfileAvatarChange((change) => {
    if (change.id === id && change.role === role && 'url' in change) { mountImage(container, change.url, fallback); }
  }, signal);
}

/**
 * Показывает изображение поверх заглушки только после успешной загрузки.
 * @param container Рамка изображения; подпись для доступности задаётся родителем.
 * @param url Адрес изображения.
 * @param fallback Инициалы или роль для иконки пустого профиля.
 * @param lazy Отложить загрузку изображений за пределами экрана.
 */
export function mountImage(container: HTMLElement, url: string, fallback: string | { role: UserRole }, lazy = false): void {
  container.replaceChildren();
  container.classList.add('image-frame');
  container.classList.remove('image-frame_loading');
  const placeholder = document.createElement('span');
  placeholder.setAttribute('aria-hidden', 'true');
  if (typeof fallback === 'string') {
    placeholder.textContent = fallback || '?';
  } else {
    placeholder.className = `image-frame__placeholder image-frame__placeholder_${fallback.role}`;
  }
  container.append(placeholder);
  if (!url) { return; }
  placeholder.hidden = true;
  container.classList.add('image-frame_loading');
  const image = document.createElement('img');
  image.alt = '';
  image.style.opacity = '0';
  if (lazy) { image.loading = 'lazy'; }
  const showImage = (): void => {
    if (image.parentElement !== container) { return; }
    image.style.opacity = '1';
    container.classList.remove('image-frame_loading');
  };
  image.addEventListener('load', showImage, { once: true });
  const showPlaceholder = (): void => {
    if (image.parentElement !== container) { return; }
    image.remove();
    placeholder.hidden = false;
    container.classList.remove('image-frame_loading');
  };
  image.addEventListener('error', showPlaceholder, { once: true });
  image.addEventListener('profile-image-removed', showPlaceholder, { once: true });
  container.append(image);
  cacheInitialImage(image, url);
  image.src = url;
  if (image.complete && image.naturalWidth > 0) { showImage(); }
}

/**
 * Подключает изображения карточек и сохраняет их элементы при поиске и пагинации.
 * @param container Контейнер карточек.
 */
export function mountCardImages(container: HTMLElement): void {
  let cache = cardImages.get(container);
  if (!cache) { cache = new Map(); cardImages.set(container, cache); }
  for (const frames of cache.values()) {
    for (const frame of frames) {
      if (!container.contains(frame)) { frame.remove(); }
    }
  }
  const used = new Map<string, number>();
  for (const element of container.querySelectorAll<HTMLElement>('[data-image-url]')) {
    const url = profileImageURL(element.dataset.imageUrl);
    const fallback = element.textContent?.trim().slice(0, 2) || '?';
    if (!url) { mountImage(element, '', fallback); continue; }
    const classes = [...element.classList].filter((name) => !name.startsWith('image-frame')).join(' ');
    const key = JSON.stringify([url, classes, fallback]);
    const frames = cache.get(key) ?? [];
    const index = used.get(key) ?? 0;
    const existing = frames[index];
    if (existing?.querySelector('img')) {
      if (existing !== element) { element.replaceWith(existing); }
    } else {
      mountImage(element, url, fallback, true);
      frames[index] = element;
    }
    used.set(key, index + 1);
    cache.delete(key);
    cache.set(key, frames);
    // Храним ограниченный запас картинок; после удаления контейнера кэш освобождается вместе с ним.
    while (cache.size > MAX_CACHED_IMAGE_GROUPS) { cache.delete(cache.keys().next().value!); }
  }
}
