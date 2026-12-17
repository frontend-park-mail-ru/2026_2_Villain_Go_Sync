import { getProfileImageError } from '@hirenoon/validation';
import { ApiError, profileImageURL, saveProfileImage, type UserRole } from '../api';
import template from './ProfileImage.hbs';
import { notifyProfileAvatarChange, prepareProfileImageUpload, readProfileImagePreview } from './profile-images';

/** Изменение фотографии или логотипа в форме профиля. */
export interface ProfileImageEditor {
  /** Выбрано новое изображение или отмечено удаление. */
  hasChanges(): boolean;
  /** Отправляет выбранное изменение, сохраняя его при ошибке. */
  save(): Promise<boolean>;
}

/**
 * Подключает предпросмотр и откладывает запись изображения до сохранения профиля.
 * @param container Контейнер поля.
 * @param user Владелец профиля.
 * @param user.id Идентификатор пользователя.
 * @param user.role Роль пользователя.
 * @param path Текущий путь изображения.
 * @param signal Сигнал ухода со страницы.
 * @returns Управление изменениями изображения.
 */
export function mountProfileImage(container: HTMLElement, user: { id: number; role: UserRole }, path: string | null | undefined, signal: AbortSignal): ProfileImageEditor {
  let savedUrl = profileImageURL(path);
  const isCompany = user.role === 'employer';
  container.innerHTML = template({ isCompany, label: isCompany ? 'Логотип компании' : 'Фотография' });
  const input = container.querySelector<HTMLInputElement>('input')!;
  const image = container.querySelector<HTMLImageElement>('img')!;
  const remove = container.querySelector<HTMLButtonElement>('[data-image-delete]')!;
  const restore = container.querySelector<HTMLButtonElement>('[data-image-restore]')!;
  const message = container.querySelector<HTMLElement>('[role="status"]')!;
  let file: File | null | undefined;
  let previewUrl = '';
  let reading: Promise<void> | null = null;

  const renderImage = (): void => {
    const url = file === null ? '' : previewUrl || savedUrl;
    if (url && image.getAttribute('src') !== url) {
      image.removeAttribute('srcset');
      image.src = url;
      image.hidden = false;
    } else if (!url) {
      image.removeAttribute('srcset');
      image.removeAttribute('src');
      image.hidden = true;
    }
    remove.hidden = !url;
    restore.hidden = !savedUrl || file === undefined;
  };

  const renderPreview = (): void => {
    renderImage();
    notifyProfileAvatarChange({ ...user, previewUrl: file === undefined ? null : previewUrl });
  };

  signal.addEventListener('abort', () => {
    if (file !== undefined) { notifyProfileAvatarChange({ ...user, previewUrl: null }); }
  }, { once: true });
  image.addEventListener('error', () => {
    image.hidden = true;
    if (file === undefined && savedUrl && image.getAttribute('src') === savedUrl) {
      message.textContent = 'Не удалось загрузить сохранённое изображение. Можно выбрать новое';
    }
  }, { signal });
  image.addEventListener('profile-image-removed', () => {
    savedUrl = '';
    renderImage();
  }, { signal });
  renderImage();
  input.addEventListener('change', () => {
    const selected = input.files?.[0];
    if (!selected) { return; }
    input.value = '';
    reading = null;
    const error = getProfileImageError(selected);
    if (error) {
      message.textContent = error;
      return;
    }
    message.textContent = 'Открываем изображение…';
    const request = readProfileImagePreview(selected).then((url) => {
      if (reading !== request || signal.aborted) { return; }
      file = selected;
      previewUrl = url;
      renderPreview();
      message.textContent = 'Изображение выбрано. Оно сохранится вместе с профилем';
    }, () => {
      if (reading === request && !signal.aborted) {
        message.textContent = 'Не удалось открыть изображение. Выберите другой файл';
      }
    }).finally(() => {
      if (reading === request) { reading = null; }
    });
    reading = request;
  }, { signal });

  remove.addEventListener('click', () => {
    reading = null;
    file = savedUrl ? null : undefined;
    previewUrl = '';
    renderPreview();
    message.textContent = savedUrl ? 'Изображение будет удалено при сохранении профиля' : 'Выбор изображения отменён';
  }, { signal });
  restore.addEventListener('click', () => {
    reading = null;
    file = undefined;
    previewUrl = '';
    renderPreview();
    message.textContent = 'Изменение изображения отменено';
  }, { signal });

  return {
    hasChanges: () => file !== undefined || reading !== null,
    save: async () => {
      await reading;
      if (signal.aborted) { return false; }
      const selected = file;
      if (selected === undefined) { return true; }
      message.textContent = 'Сохранение изображения…';
      try {
        const upload = selected ? await prepareProfileImageUpload(selected) : null;
        if (signal.aborted) { return false; }
        savedUrl = await saveProfileImage(user, upload, signal);
      } catch (error) {
        if (!signal.aborted) {
          if (selected && error instanceof ApiError && error.status === 413) {
            message.textContent = 'Сервер отклонил размер изображения. Выберите файл меньшего размера';
          } else {
            message.textContent = selected
              ? 'Профиль сохранён, но изображение загрузить не удалось. Нажмите «Сохранить», чтобы повторить'
              : 'Профиль сохранён, но изображение удалить не удалось. Нажмите «Сохранить», чтобы повторить';
          }
        }
        return false;
      }
      if (signal.aborted) { return false; }
      file = undefined;
      previewUrl = '';
      renderImage();
      message.textContent = selected ? 'Изображение сохранено' : 'Изображение удалено';
      notifyProfileAvatarChange({ ...user, url: savedUrl });
      return true;
    },
  };
}
