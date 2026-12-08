/** Управляет кнопкой следующей порции и сообщением об ошибке. */
export class LoadMore {
  #container: HTMLElement;
  #button: HTMLButtonElement;
  #error: HTMLElement;

  /**
   * @param root Страница списка.
   * @param load Запрос следующей порции.
   */
  constructor(root: HTMLElement, load: () => void) {
    this.#container = root.querySelector<HTMLElement>('[data-load-more]')!;
    this.#button = this.#container.querySelector('button')!;
    this.#error = this.#container.querySelector('[role="status"]')!;
    this.#button.addEventListener('click', () => {
      if (this.#button.getAttribute('aria-disabled') !== 'true') { load(); }
    });
  }

  /**
   * @param available Есть ли следующая порция.
   * @param loading Выполняется ли запрос.
   * @param error Ошибка дозагрузки.
   */
  update(available: boolean, loading = false, error = false): void {
    this.#container.hidden = !available;
    this.#button.setAttribute('aria-disabled', String(loading));
    this.#button.textContent = loading ? 'Загрузка…' : 'Показать ещё';
    this.#error.hidden = !error;
  }
}
