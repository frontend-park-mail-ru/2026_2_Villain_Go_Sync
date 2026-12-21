import { ApiError, dismissNotification, getNotifications, readNotifications, type UserNotification } from '../api';
import { CursorResults } from '../components/CursorResults';
import { LoadMore } from '../components/LoadMore';
import { notificationView, onNotificationUpdate, refreshIndicators } from '../components/Notifications';
import { showToast } from '../components/toast';
import type { Page } from '../router';
import template from './NotificationsPage.hbs';
import resultsTemplate from './NotificationsResults.hbs';

const PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 100;

/** История уведомлений с выделением новых записей до ухода со страницы. */
export default class NotificationsPage implements Page {
  #controller = new AbortController();
  #feed!: HTMLElement;
  #more!: LoadMore;
  #results = new CursorResults<UserNotification>((item) => item.id);
  #highlighted = new Set<number>();
  #dismissing = new Set<number>();
  #dismissed = new Set<number>();
  #readAt: string | null = null;
  #opened = false;
  #loading = false;
  #pendingRefresh = false;

  /** @param container Контейнер страницы. */
  render(container: HTMLElement): void {
    container.innerHTML = template();
    this.#feed = container.querySelector<HTMLElement>('.notifications')!;
    this.#more = new LoadMore(container, () => { void this.#load(true); });
    const { signal } = this.#controller;
    this.#feed.addEventListener('click', (event) => {
      const button = (event.target as Element).closest('button');
      if (button?.hasAttribute('data-retry')) { void this.#load(); }
      if (button?.dataset.dismiss) { void this.#dismiss(button); }
    }, { signal });
    onNotificationUpdate(() => { void this.#load(); }, signal);
    void this.#load();
  }

  /** Завершает запросы и подписку на события. */
  destroy(): void { this.#controller.abort(); }

  /** @param append Загрузить следующую порцию вместо обновления показанных записей. */
  async #load(append = false): Promise<void> {
    if (this.#loading) {
      if (!append) { this.#pendingRefresh = true; }
      return;
    }
    const { signal } = this.#controller;
    this.#loading = true;
    this.#feed.ariaBusy = 'true';
    const previous = this.#results.items.length;
    if (!this.#opened) { this.#feed.innerHTML = resultsTemplate({ loading: Array.from({ length: 5 }) }); }
    this.#more.update(Boolean(this.#results.nextCursor), true);
    try {
      const results = append ? this.#results : new CursorResults<UserNotification>((item) => item.id);
      const limit = append ? PAGE_SIZE : Math.min(MAX_PAGE_SIZE, Math.max(PAGE_SIZE, previous));
      const first = await getNotifications(signal, results.nextCursor, limit);
      results.append(first);
      const added = first.total !== undefined && this.#results.total !== undefined
        ? Math.max(0, first.total - this.#results.total) : 0;
      const target = previous + added;
      while (!append && results.nextCursor && results.items.length < target) {
        results.append(await getNotifications(signal, results.nextCursor, Math.min(MAX_PAGE_SIZE, target - results.items.length)));
      }
      if (signal.aborted) { return; }
      results.items = results.items.filter((item) => !this.#dismissed.has(item.id));
      this.#results = results;
      for (const item of results.items) {
        if (!item.read_at) { this.#highlighted.add(item.id); }
      }
      this.#renderResults();
      if (!this.#opened) {
        this.#opened = true;
        if (first.readThrough > 0) { void this.#markRead(first.readThrough); }
      }
      if (append) {
        const actions = this.#feed.querySelectorAll<HTMLElement>('.notification-close');
        this.#more.complete(Boolean(results.nextCursor), actions[previous], actions[actions.length - 1]);
      } else { this.#more.update(Boolean(results.nextCursor)); }
    } catch (error) {
      if (signal.aborted) { return; }
      this.#more.update(Boolean(this.#results.nextCursor), false, append);
      if (!this.#opened) {
        this.#feed.innerHTML = resultsTemplate({ error: !(error instanceof ApiError && error.status === 404) });
      } else if (!append) { showToast('Не удалось обновить уведомления', 'error'); }
    } finally {
      this.#loading = false;
      this.#feed.ariaBusy = 'false';
      if (this.#pendingRefresh && !signal.aborted) {
        this.#pendingRefresh = false;
        void this.#load();
      }
    }
  }

  /** @param through Верхняя граница истории при входе, неизменная при повторе запроса. */
  async #markRead(through: number): Promise<void> {
    const { signal } = this.#controller;
    try {
      this.#readAt = await readNotifications(through, signal).catch((error) => {
        if (signal.aborted || !(error instanceof ApiError) || error.status !== 0) { throw error; }
        return readNotifications(through, signal);
      });
      if (signal.aborted) { return; }
      if (this.#readAt && this.#results.items.some((item) => item.read_at === this.#readAt && !this.#highlighted.has(item.id))) {
        this.#renderResults();
      }
      refreshIndicators();
    } catch {
      if (!signal.aborted) { showToast('Не удалось отметить уведомления прочитанными', 'error'); }
    }
  }

  /** Рисует карточки, сохраняя фокус при фоновом обновлении. */
  #renderResults(): void {
    const active = document.activeElement;
    const id = active?.closest<HTMLElement>('.notification')?.dataset.id;
    const items = this.#results.items.map((item) => ({
      ...notificationView(item),
      unread: this.#highlighted.has(item.id) || item.read_at === this.#readAt,
      dismissing: this.#dismissing.has(item.id),
    }));
    this.#feed.innerHTML = resultsTemplate({ items });
    if (id && active) {
      this.#feed.querySelector<HTMLElement>(`[data-id="${id}"] ${active.tagName}`)?.focus({ preventScroll: true });
    }
  }

  /** @param button Кнопка скрытия записи из истории. */
  async #dismiss(button: HTMLButtonElement): Promise<void> {
    const id = Number(button.dataset.dismiss);
    const { signal } = this.#controller;
    if (this.#dismissing.has(id)) { return; }
    this.#dismissing.add(id);
    button.disabled = true;
    try {
      await dismissNotification(id, signal);
      if (signal.aborted) { return; }
      this.#dismissed.add(id);
      this.#results.items = this.#results.items.filter((item) => item.id !== id);
      if (this.#results.total) { this.#results.total--; }
      document.querySelector(`.live-notification[data-notification="${id}"]`)?.remove();
      refreshIndicators();
      if (!this.#results.items.length && this.#results.nextCursor) { void this.#load(); }
    } catch {
      if (!signal.aborted) { showToast('Не удалось скрыть уведомление', 'error'); }
    } finally {
      this.#dismissing.delete(id);
      if (!signal.aborted) { this.#renderResults(); }
    }
  }
}
