import { setFavorite } from '../api';
import { authPath } from '../auth-flow';
import { getCurrentUser, onSessionChange } from '../session';
import { openFavoriteNote } from './FavoriteNote';
import LoginForm from './LoginForm';
import { showToast } from './toast';
import loginTemplate from './FavoriteLogin.hbs';

interface FavoriteChange {
  userId: number;
  id: number;
  saved: boolean;
  offerNote?: { title: string; company_name?: string };
}

const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('hirenoon:favorites') : null;
const changes = new EventTarget();
const pending = new Set<string>();

channel?.addEventListener('message', (event) => {
  changes.dispatchEvent(new CustomEvent('change', { detail: event.data }));
});

/**
 * @param button Кнопка избранного на выбранной вакансии.
 * @param saved Сохранить или убрать из списка.
 */
async function changeFavorite(button: HTMLButtonElement, saved: boolean): Promise<void> {
  const id = Number(button.dataset.favorite);
  const path = location.pathname;
  const user = getCurrentUser();
  if (user?.role !== 'seeker' || !user.id || !Number.isSafeInteger(id) || id <= 0) { return; }
  const key = `${user.id}:${id}`;
  if (pending.has(key)) { return; }
  pending.add(key);
  changes.dispatchEvent(new Event('pending'));
  try {
    await setFavorite(id, saved);
  } catch {
    if (getCurrentUser()?.id === user.id) {
      showToast('Не удалось изменить избранное. Попробуйте ещё раз', 'error');
    }
    return;
  } finally {
    pending.delete(key);
    changes.dispatchEvent(new Event('pending'));
  }
  if (getCurrentUser()?.id !== user.id) { return; }
  const detail: FavoriteChange = { userId: user.id, id, saved };
  channel?.postMessage(detail);
  if (saved && location.pathname === path) {
    detail.offerNote = { title: button.dataset.title ?? '', company_name: button.dataset.company };
  }
  changes.dispatchEvent(new CustomEvent('change', { detail }));
}

/** @param button Кнопка выбранной гостем вакансии. */
function openLogin(button: HTMLButtonElement): void {
  const id = Number(button.dataset.favorite);
  const wrapper = document.createElement('div');
  wrapper.innerHTML = loginTemplate({
    title: button.dataset.title, company: button.dataset.company,
    registerPath: authPath('/register', '/vacancies/' + id),
  });
  const dialog = wrapper.querySelector('dialog')!;
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || (event.target as Element).closest('.modal__close')) { dialog.close(); }
  });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  new LoginForm(dialog.querySelector('form')!, async () => {
    if (!dialog.isConnected) { return; }
    dialog.close();
    await changeFavorite(button, true);
  });
  document.body.append(dialog);
  dialog.showModal();
}

/**
 * @param container Контейнер страницы.
 * @param signal Сигнал ухода со страницы.
 * @param onChange Обновление списка избранного после подтверждения сервером.
 * @returns Функция для обновления кнопок после отрисовки карточек.
 */
export function bindFavoriteButtons(
  container: HTMLElement, signal: AbortSignal, onChange?: (id: number, saved: boolean) => void,
): () => void {
  // Учитываем изменения, подтверждённые во время загрузки карточек, в том числе после входа из диалога.
  const updated = new Map<number, boolean>();
  const sync = (): void => {
    const user = getCurrentUser();
    for (const button of container.querySelectorAll<HTMLButtonElement>('[data-favorite]')) {
      const id = Number(button.dataset.favorite);
      const saved = updated.get(id) ?? button.getAttribute('aria-pressed') === 'true';
      const label = saved ? 'Убрать из избранного' : 'Сохранить в избранное';
      button.hidden = Boolean(user && user.role !== 'seeker');
      button.disabled = pending.has(`${user?.id}:${id}`);
      button.setAttribute('aria-pressed', String(saved));
      button.setAttribute('aria-label', label);
      button.title = label;
      const caption = button.querySelector('span');
      if (caption) { caption.textContent = label; }
    }
  };

  onSessionChange(sync, signal);
  changes.addEventListener('pending', sync, { signal });
  changes.addEventListener('change', (event) => {
    const { userId, id, saved, offerNote } = (event as CustomEvent<FavoriteChange>).detail;
    if (userId !== getCurrentUser()?.id) { return; }
    updated.set(id, saved);
    sync();
    onChange?.(id, saved);
    if (!saved) { document.querySelector<HTMLDialogElement>(`[data-favorite-note="${id}"][open]`)?.close(); }
    if (offerNote && !document.querySelector('dialog[open]')) {
      container.querySelector<HTMLButtonElement>(`[data-favorite="${id}"]`)?.focus({ preventScroll: true });
      openFavoriteNote({ id, ...offerNote, justSaved: true }, signal, () => showToast('Заметка сохранена'));
    }
  }, { signal });
  container.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-favorite]');
    if (!button || button.disabled) { return; }
    if (!getCurrentUser()) { openLogin(button); return; }
    void changeFavorite(button, button.getAttribute('aria-pressed') !== 'true');
  }, { signal });
  return sync;
}
