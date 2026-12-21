import type { Page } from '../router';
import template from './NotificationsPage.hbs';

/** Страница уведомлений соискателя и работодателя. */
export default class NotificationsPage implements Page {
  /**
   * Отображает пустую ленту уведомлений.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    container.innerHTML = template();
  }
}
