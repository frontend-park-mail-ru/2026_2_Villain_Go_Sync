import { workOptions } from './work-options';
import template from './ListFilters.hbs';
import type { Resume, Vacancy } from '../api';
import type { CreationDraft } from './creation-draft';

type ListKind = 'catalog' | 'vacancies' | 'resumes';

/** Фильтрация данных текущего списка до разбиения на страницы. */
export class ListFilters {
  #values: URLSearchParams;
  #usageFilters: NodeListOf<HTMLInputElement> | null = null;
  #applicationCounts: Map<number, { total: number; fresh: number }> | null = null;
  #serverApplicationFilters = false;

  /** @param saved Фильтры из текущей записи истории. */
  constructor(saved?: string) {
    this.#values = new URLSearchParams(saved);
  }

  /** @param counts Число откликов по каждому документу. */
  setApplicationCounts(counts: Map<number, { total: number; fresh: number }>): void {
    this.#applicationCounts = counts;
    this.#updateUsageFilters();
  }

  /** @param enabled Принимает ли API фильтры по откликам. */
  setServerApplicationFilters(enabled: boolean): void {
    this.#serverApplicationFilters = enabled;
    this.#updateUsageFilters();
  }

  /** Обновляет доступность фильтров по откликам в открытой панели. */
  #updateUsageFilters(): void {
    const disabled = !this.#serverApplicationFilters && !this.#applicationCounts;
    this.#usageFilters?.forEach((input) => { input.disabled = disabled; });
  }

  /**
   * @param id Идентификатор записи.
   * @returns Число откликов или `undefined`, пока данные недоступны.
   */
  getApplicationTotal(id: number): number | undefined {
    if (!this.#applicationCounts) { return undefined; }
    return this.#applicationCounts.get(id)?.total ?? 0;
  }

  /** @returns Применены ли ограничения к выдаче. */
  get active(): boolean { return this.#values.size > 0; }

  /** @returns Значения фильтров для запроса к API. */
  get params(): URLSearchParams { return new URLSearchParams(this.#values); }

  /** Убирает все ограничения выдачи. */
  reset(): void { this.#values = new URLSearchParams(); }

  /**
   * Подключает панель фильтров к кнопке страницы.
   * @param container Страница со списком.
   * @param kind Тип записей.
   * @param update Обновление выдачи.
   */
  mount(container: HTMLElement, kind: ListKind, update: () => void): void {
    const button = container.querySelector<HTMLButtonElement>('[data-filters]')!;
    const resumes = kind === 'resumes';
    container.insertAdjacentHTML('beforeend', template({
      title: kind === 'catalog' ? 'Фильтры вакансий' : resumes ? 'Фильтры моих резюме' : 'Фильтры моих вакансий',
      resumes,
      publishedLabel: kind === 'catalog' ? '' : resumes ? 'Опубликовано' : 'Опубликована',
      groups: kind === 'catalog' ? [
        ['work_format', 'Формат работы'], ['employment_type', 'Занятость'], ['work_schedule', 'График'], ['experience_level', 'Опыт'],
      ].map(([key, title]) => ({ key, title, options: Object.entries(workOptions[key]).map(([value, label]) => ({ value, label })) }))
        : resumes ? [] : [{ key: 'applications', title: 'Отклики',
          options: [{ value: 'with', label: 'Есть новые' }, { value: 'without', label: 'Нет откликов' }] },
        { key: 'deadline', title: 'Срок приёма', options: [{ value: 'soon', label: 'Скоро истекает' }, { value: 'none', label: 'Без дедлайна' }] }],
      salary: kind === 'catalog', submit: resumes ? 'Показать резюме' : 'Показать вакансии',
    }));
    const dialog = container.querySelector<HTMLDialogElement>('.list-filters')!;
    const form = dialog.querySelector('form')!;
    this.#usageFilters = form.querySelectorAll<HTMLInputElement>('[name=applications]');
    const fields = form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[name]');
    const to = form.querySelector<HTMLInputElement>('[name=to]');
    const syncRange = (): void => {
      if (to) { to.min = form.querySelector<HTMLInputElement>('[name=from]')!.value || '0'; }
    };
    button.addEventListener('click', () => {
      for (const field of fields) {
        if (field instanceof HTMLInputElement && field.type === 'checkbox') {
          field.checked = this.#values.getAll(field.name).includes(field.value);
        } else { field.value = this.#values.get(field.name) ?? (field.name === 'order' ? 'new' : ''); }
      }
      this.#updateUsageFilters();
      syncRange();
      dialog.showModal();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog || (event.target as Element).closest('[data-close]')) { dialog.close(); }
    });
    form.addEventListener('input', syncRange);
    form.addEventListener('reset', () => { this.reset(); dialog.close(); update(); });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.reset();
      for (const field of fields) {
        if (field.disabled || (field instanceof HTMLInputElement && field.type === 'checkbox' && !field.checked)) { continue; }
        if (field.value.trim() && field.value !== 'new') { this.#values.append(field.name, field.value.trim()); }
      }
      dialog.close();
      update();
    });
  }

  /**
   * Применяет диапазон зарплаты, период и сортировку.
   * @param records Найденные записи.
   * @param owner Сортировать собственные записи по дате.
   * @returns Отфильтрованный список.
   */
  apply<T extends Resume | Vacancy | CreationDraft>(records: T[], owner = false): T[] {
    const from = this.#values.get('from');
    const to = this.#values.get('to');
    const days = Number(this.#values.get('days'));
    const statuses = this.#values.getAll('status');
    const date = (item: T): number => Date.parse(item.updated_at || ('created_at' in item ? item.created_at : '')) || 0;
    const result = records.filter((item) => {
      const isDraft = 'draftPath' in item;
      if (statuses.length && !statuses.includes(isDraft ? 'draft' : 'published')) { return false; }
      for (const key of Object.keys(workOptions)) {
        const selected = this.#values.getAll(key);
        if (selected.length && !selected.includes(String((item as unknown as Record<string, unknown>)[key]))) { return false; }
      }
      const city = this.#values.get('city');
      if (city && (isDraft || !item.city?.toLowerCase().includes(city.toLowerCase()))) { return false; }
      const usage = this.#values.getAll('applications');
      if (usage.length && (isDraft || this.#applicationCounts)) {
        const counts = isDraft ? undefined : this.#applicationCounts?.get(item.id);
        const matchesNew = usage.includes('with') && (counts?.fresh ?? 0) > 0;
        if (!matchesNew && !(usage.includes('without') && !counts?.total)) { return false; }
      }
      const deadlines = this.#values.getAll('deadline');
      if (deadlines.length) {
        const deadline = 'currency' in item ? item.apply_until : null;
        const remaining = deadline ? Date.parse(deadline + 'T23:59:59') - Date.now() : NaN;
        if (!(deadlines.includes('none') && !deadline) && !(deadlines.includes('soon') && remaining >= 0 && remaining <= 7 * 86400000)) { return false; }
      }
      if (days && date(item) < Date.now() - days * 86400000) { return false; }
      if ((!from && !to) || !('currency' in item)) { return true; }
      const minimum = item.salary_from ?? item.salary_to;
      const maximum = item.salary_to ?? item.salary_from;
      if (item.currency !== 'RUB' || typeof minimum !== 'number' || typeof maximum !== 'number') { return false; }
      return (!from || maximum >= Number(from)) && (!to || minimum <= Number(to));
    });
    if (owner) {
      const order = this.#values.get('order');
      result.sort((a, b) => order === 'title' ? a.title.localeCompare(b.title, 'ru') : (date(b) - date(a)) * (order === 'old' ? -1 : 1));
    }
    return result;
  }
}
