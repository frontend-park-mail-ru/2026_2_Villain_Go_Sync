import type { ListPage } from '../api';

/** Накопленные записи и курсор следующего запроса. */
export class CursorResults<T> {
  items: T[] = [];
  nextCursor?: string;
  total?: number;
  #usedCursors = new Set<string>();
  #seenIds = new Set<number>();
  #id: (item: T) => number;

  /** @param id Читает идентификатор записи списка. */
  constructor(id: (item: T) => number) { this.#id = id; }

  /** Очищает результат перед запросом с новыми фильтрами. */
  reset(): void {
    this.items = [];
    this.nextCursor = undefined;
    this.total = undefined;
    this.#usedCursors.clear();
    this.#seenIds.clear();
  }

  /**
   * @param page Полученная страница.
   * @param items Записи страницы после проверок формата и совместимости.
   */
  append(page: ListPage<T>, items = page.items): void {
    if (this.nextCursor) { this.#usedCursors.add(this.nextCursor); }
    for (const item of items) {
      const id = this.#id(item);
      if (this.#seenIds.has(id)) { continue; }
      this.#seenIds.add(id);
      this.items.push(item);
    }
    this.total = page.total ?? this.total;
    this.nextCursor = page.nextCursor && !this.#usedCursors.has(page.nextCursor) ? page.nextCursor : undefined;
  }
}
