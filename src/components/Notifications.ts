import { ApiError, getIndicators, markApplicationSeen, type Indicators, type UserNotification } from '../api';
import { normalizeAPIText } from '../api-text';
import { API_URL } from '../config';
import { getCurrentUser } from '../session';
import template from './LiveNotification.hbs';

const updates = new EventTarget();
const dayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const timeFormat = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });

/** Запрашивает актуальные счётчики после действия пользователя. */
export function refreshIndicators(): void {
  updates.dispatchEvent(new Event('indicators'));
}

/**
 * @param listener Обновляет открытую ленту при подключении и новых событиях.
 * @param signal Сигнал ухода со страницы.
 */
export function onNotificationUpdate(listener: () => void, signal: AbortSignal): void {
  updates.addEventListener('history', listener, { signal });
}

/**
 * @param id Идентификатор открытого отклика.
 * @param through Время показанного изменения статуса.
 * @param signal Сигнал ухода со страницы.
 */
export async function confirmApplicationView(id: number, through: string | null | undefined, signal: AbortSignal): Promise<void> {
  if (!through) { return; }
  try {
    await markApplicationSeen(id, through, signal);
    refreshIndicators();
  } catch { /* Данные отклика остаются доступны при сбое счётчиков. */ }
}

/**
 * @param item Уведомление из истории или потока.
 * @returns Ссылка на доступный отклик и дата события по местному времени.
 */
export function notificationView(item: UserNotification) {
  const date = new Date(item.created_at);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  let time = '';
  if (Number.isFinite(date.getTime())) {
    const day = date.toDateString() === today.toDateString() ? 'Сегодня'
      : date.toDateString() === yesterday.toDateString() ? 'Вчера' : dayFormat.format(date);
    time = day + ', ' + timeFormat.format(date);
  }
  const id = item.application_id;
  const path = getCurrentUser()?.role === 'employer' ? '/applicants/' : '/my/applications/';
  const href = id && Number.isSafeInteger(id) && id > 0 && item.type !== 'vacancy_unavailable' ? path + id : null;
  return { ...item, time, href };
}

/** Поток событий и индикаторы одной авторизованной сессии. */
export default class Notifications {
  #header!: HTMLElement;
  #signal!: AbortSignal;
  #stream?: EventSource;
  #retry?: number;
  #generation = 0;
  #shown = new Set<string>();

  /**
   * @param header Шапка текущего пользователя.
   * @param signal Сигнал завершения сессии.
   */
  start(header: HTMLElement, signal: AbortSignal): void {
    this.#header = header;
    this.#signal = signal;
    updates.addEventListener('indicators', () => { void this.#refresh(); }, { signal });
    signal.addEventListener('abort', () => {
      this.#stream?.close();
      window.clearTimeout(this.#retry);
    }, { once: true });
    void this.#refresh();
  }

  /** Загружает счётчики и проверяет сессию перед повторным открытием потока. */
  async #refresh(): Promise<void> {
    const generation = ++this.#generation;
    try {
      const counts = await getIndicators(this.#signal);
      if (this.#signal.aborted || generation !== this.#generation || !Number.isInteger(counts?.unread_notifications_count)) { return; }
      this.#display(counts);
      if (!this.#stream && typeof EventSource !== 'undefined') { this.#connect(); }
    } catch (error) {
      if (this.#signal.aborted || generation !== this.#generation || this.#stream) { return; }
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) { return; }
      this.#scheduleRetry();
    }
  }

  /** Повторяет проверку сессии после разрыва потока или сетевой ошибки. */
  #scheduleRetry(): void {
    window.clearTimeout(this.#retry);
    this.#retry = window.setTimeout(() => { void this.#refresh(); }, 5000);
  }

  /** @param counts Счётчики колокольчика и ссылки на отклики текущей роли. */
  #display(counts: Indicators): void {
    const bell = this.#header.querySelector<HTMLAnchorElement>('.header__bell')!;
    const unread = counts.unread_notifications_count;
    const icon = bell.querySelector('img')!;
    const src = unread ? '/images/bell-unread.svg' : '/images/bell.svg';
    if (icon.getAttribute('src') !== src) {
      icon.src = src;
      icon.width = icon.height = unread ? 48 : 24;
    }
    bell.title = unread ? 'Непрочитанных уведомлений: ' + unread : 'Уведомления';
    const link = this.#header.querySelector<HTMLAnchorElement>('a[href="/my/applications"], a[href="/applicants"]');
    if (!link) { return; }
    const count = getCurrentUser()?.role === 'employer' ? counts.new_applications_count : counts.unseen_application_updates_count;
    link.classList.toggle('header__link_unread', count > 0);
    link.title = count ? 'Новых событий: ' + count : '';
  }

  /** При восстановлении связи сверяет данные с сервером без повторного показа старых событий. */
  #connect(): void {
    window.clearTimeout(this.#retry);
    const stream = new EventSource(API_URL + '/notifications/stream', { withCredentials: true });
    this.#stream = stream;
    const refresh = (): void => {
      void this.#refresh();
      updates.dispatchEvent(new Event('history'));
    };
    stream.addEventListener('ready', refresh, { signal: this.#signal });
    stream.addEventListener('notification', (event) => {
      let item: UserNotification;
      try { item = normalizeAPIText(JSON.parse(event.data)) as UserNotification; }
      catch { return; }
      if (!item || item.user_id !== getCurrentUser()?.id || !Number.isSafeInteger(item.id)) { return; }
      const key = event.lastEventId || String(item.id);
      if (this.#shown.has(key)) { return; }
      this.#shown.add(key);
      const view = notificationView(item);
      if (view.href) { this.#show(view); }
      refresh();
    }, { signal: this.#signal });
    stream.onerror = () => {
      if (this.#signal.aborted || stream.readyState !== EventSource.CLOSED) { return; }
      this.#stream = undefined;
      this.#scheduleRetry();
    };
  }

  /** @param view Содержимое всплывающей карточки со ссылкой на отклик. */
  #show(view: ReturnType<typeof notificationView>): void {
    const host = this.#header.querySelector<HTMLElement>('.live-notifications')!;
    host.insertAdjacentHTML('afterbegin', template(view));
    const card = host.firstElementChild!;
    card.addEventListener('click', () => card.remove());
    window.setTimeout(() => card.remove(), 8000);
  }
}
