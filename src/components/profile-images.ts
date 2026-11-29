import type { UserRole } from '../api';
import { profileImageURL } from '../api';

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

const listeners = new Set<(change: ProfileAvatarChange) => void>();
const MAX_CACHED_IMAGE_GROUPS = 48;
const cardImages = new WeakMap<HTMLElement, Map<string, HTMLElement[]>>();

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
export async function readProfileImagePreview(file: File): Promise<string> {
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

/**
 * Подписывает шапку на обновление аватарки без перезагрузки страницы.
 * @param listener Обработчик изменения.
 */
export function onProfileAvatarChange(listener: (change: ProfileAvatarChange) => void): void {
  listeners.add(listener);
}

/**
 * Сообщает о предпросмотре или о сохранении изображения и инициалов.
 * @param change Новые данные аватарки владельца.
 */
export function notifyProfileAvatarChange(change: ProfileAvatarChange): void {
  for (const listener of listeners) { listener(change); }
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
  image.addEventListener('error', () => {
    if (image.parentElement !== container) { return; }
    image.remove();
    placeholder.hidden = false;
    container.classList.remove('image-frame_loading');
  }, { once: true });
  container.append(image);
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
