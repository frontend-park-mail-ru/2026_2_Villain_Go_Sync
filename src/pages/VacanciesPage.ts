import { conditions, workLabel } from '../components/work-options';
import { ListFilters } from '../components/ListFilters';
import { getCompanyInitial, mountCardImages } from '../components/profile-images';
import { ApiError, getCachedVacancies, getVacancies, getVacanciesPage, getVacancyCategories, type Vacancy } from '../api';
import { formatPublished, formatSalary } from '@hirenoon/format';
import type { Page } from '../router';
import template from './VacanciesPage.hbs';
import categoryFiltersTemplate from './VacancyCategoryFilters.hbs';
import cardsTemplate from './VacanciesCards.hbs';
import resultsTemplate from './VacanciesResults.hbs';

const PAGE_SIZE = 6;
const POPULAR_CATEGORY_LIMIT = 6;

/**
 * @param vacancy Проверяемая вакансия.
 * @param category Название выбранной категории в нижнем регистре.
 * @returns Есть ли такая категория у вакансии.
 */
function matchesCategory(vacancy: Vacancy, category: string): boolean {
  return vacancy.categories?.some((name) => name.toLowerCase() === category) ?? false;
}

/**
 * Главная страница — лента вакансий.
 */
export default class VacanciesPage implements Page {
  #abortController = new AbortController();
  #vacancies: Vacancy[] = [];
  #legacyVacancies: Vacancy[] | null = null;
  #offlineVacancies: Vacancy[] | null = null;
  #pageRequest?: AbortController;
  #nextCursor?: string;
  #usedCursors = new Set<string>();
  #savedFilters = history.state?.catalogFilters as { values: string; category: string | null } | undefined;
  #listFilters = new ListFilters(this.#savedFilters?.values);
  #categoryNames = new Set<string>();
  #query = new URLSearchParams(location.search).get('query')?.trim() ?? '';
  #employerId = Number(new URLSearchParams(location.search).get('employer_id'));
  #selectedCategory = new URLSearchParams(location.search).get('category')?.trim().toLowerCase() || this.#savedFilters?.category || null;
  #input!: HTMLInputElement;
  #categories!: HTMLElement;
  #results!: HTMLElement;
  #more!: HTMLElement;
  #moreButton!: HTMLButtonElement;
  #moreError!: HTMLElement;
  #offlineStatus!: HTMLElement;

  /**
   * Рисует страницу в контейнер и загружает вакансии.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    const employerId = this.#companyFilter;
    container.innerHTML = template({ employerId });

    this.#input = container.querySelector<HTMLInputElement>('#vacancies-query')!;
    this.#input.value = this.#query;
    this.#categories = container.querySelector<HTMLElement>('[data-catalog-categories]')!;
    this.#results = container.querySelector<HTMLElement>('.vacancies__results')!;
    this.#more = container.querySelector<HTMLElement>('.vacancies__more')!;
    this.#moreButton = this.#more.querySelector<HTMLButtonElement>('button')!;
    this.#moreError = this.#more.querySelector<HTMLElement>('[role="status"]')!;
    this.#offlineStatus = container.querySelector<HTMLElement>('[data-offline-vacancies]')!;
    this.#moreButton.addEventListener('click', () => this.#load(true));

    container.querySelector('.vacancies__search')!.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#setQuery(this.#input.value);
      this.#load();
    });

    this.#categories.addEventListener('click', (event) => {
      const target = event.target as Element;
      const category = target.closest<HTMLButtonElement>('[data-category]')?.dataset.category?.toLowerCase();
      if (category) {
        this.#selectCategory(this.#selectedCategory === category ? null : category);
      }
    });

    this.#results.addEventListener('click', (event) => {
      const target = event.target as Element;
      const category = target.closest<HTMLButtonElement>('[data-card-category]')?.dataset.cardCategory?.toLowerCase();
      if (category) {
        this.#selectCategory(category);
        this.#input.focus();
        return;
      }
      const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;
      if (action === 'reset') {
        this.#listFilters.reset();
        this.#setQuery('');
        this.#selectCategory(null);
      } else if (action === 'retry') {
        this.#load();
      }
    });

    this.#listFilters.mount(container, 'catalog', () => {
      this.#saveFilters();
      this.#load();
    });
    this.#load();
    this.#loadCategories();
  }

  /**
   * Вызывается при уходе со страницы: отменяет загрузку.
   */
  destroy(): void {
    this.#abortController.abort();
    this.#pageRequest?.abort();
  }

  /** @param query Поисковый запрос для адреса и выдачи. */
  #setQuery(query: string): void {
    this.#query = query.trim();
    this.#input.value = this.#query;
    const url = new URL(location.href);
    if (this.#query) { url.searchParams.set('query', this.#query); }
    else { url.searchParams.delete('query'); }
    history.replaceState(history.state, '', url);
  }

  /**
   * @returns Идентификатор компании из ссылки профиля, если он корректен.
   */
  get #companyFilter(): number | undefined {
    return Number.isSafeInteger(this.#employerId) && this.#employerId > 0 ? this.#employerId : undefined;
  }

  /**
   * Загружает первую или следующую порцию вакансий.
   * @param append Добавить полученные вакансии к текущему списку.
   */
  async #load(append = false): Promise<void> {
    const cursor = append ? this.#nextCursor : undefined;
    if (append && (this.#pageRequest || this.#more.hidden)) { return; }

    this.#moreError.hidden = true;
    if (!append) {
      this.#nextCursor = undefined;
      this.#usedCursors.clear();
      this.#more.hidden = true;
      this.#offlineVacancies = null;
      this.#offlineStatus.hidden = true;
    }
    if (this.#offlineVacancies) {
      this.#renderLegacyList(this.#offlineVacancies, append);
      return;
    }
    if (this.#legacyVacancies) {
      this.#renderLegacyList(this.#legacyVacancies, append);
      return;
    }

    this.#pageRequest?.abort();
    this.#pageRequest = new AbortController();
    const { signal } = this.#pageRequest;
    this.#setMoreLoading(append);
    if (!append) {
      this.#vacancies = [];
      this.#results.innerHTML = resultsTemplate({
        isLoading: true,
        skeletons: Array.from({ length: PAGE_SIZE }),
      });
    }

    const filters = this.#listFilters.params;
    if (this.#query) { filters.set('query', this.#query); }
    if (this.#selectedCategory) { filters.set('category', this.#selectedCategory); }
    const employerId = this.#companyFilter;
    if (employerId) { filters.set('employer_id', String(employerId)); }

    try {
      if (this.#categoryNames.has(this.#query.toLowerCase())) {
        const vacancies = await getVacancies({ signal, employerId });
        if (signal.aborted) { return; }
        this.#legacyVacancies = vacancies;
        this.#renderLegacyList(vacancies, append);
        return;
      }
      const response = await getVacanciesPage(filters, { limit: PAGE_SIZE, cursor, signal });
      if (signal.aborted) { return; }
      if (Array.isArray(response)) {
        this.#legacyVacancies = response;
        this.#renderLegacyList(response, append);
        return;
      }
      const category = this.#selectedCategory;
      if (response.items.some((item) =>
        (employerId && item.employer_id !== employerId) || (category && !matchesCategory(item, category)),
      )) {
        const vacancies = await getVacancies({ signal, employerId });
        if (signal.aborted) { return; }
        this.#legacyVacancies = vacancies;
        this.#renderLegacyList(vacancies, false, this.#vacancies.length + PAGE_SIZE);
        return;
      }

      const seen = new Set(this.#vacancies.map(({ id }) => id));
      const items = response.items.filter(({ id }) => {
        if (seen.has(id)) { return false; }
        seen.add(id);
        return true;
      });
      if (!append || items.length) { this.#renderList(items, append && this.#vacancies.length > 0); }
      if (cursor) { this.#usedCursors.add(cursor); }
      this.#nextCursor = response.nextCursor && !this.#usedCursors.has(response.nextCursor) ? response.nextCursor : undefined;
      this.#more.hidden = !this.#nextCursor;
    } catch (error) {
      if (signal.aborted) { return; }
      if (append) {
        this.#moreError.hidden = false;
        return;
      }
      if (error instanceof ApiError && error.status === 0) {
        const cached = await getCachedVacancies(PAGE_SIZE, signal).catch(() => null);
        if (signal.aborted) { return; }
        if (cached) {
          this.#offlineVacancies = cached;
          this.#offlineStatus.hidden = false;
          this.#renderLegacyList(cached, false);
          return;
        }
      }
      this.#results.innerHTML = resultsTemplate({ error: (error as Error).message });
    } finally {
      if (!signal.aborted) {
        this.#pageRequest = undefined;
        this.#setMoreLoading(false);
      }
    }
  }

  /** @param loading Идёт ли загрузка следующей порции. */
  #setMoreLoading(loading: boolean): void {
    this.#moreButton.setAttribute('aria-disabled', String(loading));
    this.#moreButton.textContent = loading ? 'Загрузка…' : 'Показать ещё';
  }

  /**
   * Загружает справочник независимо от списка вакансий.
   */
  async #loadCategories(): Promise<void> {
    const { signal } = this.#abortController;
    const categories = await getVacancyCategories(signal).catch(() => []);
    if (signal.aborted) { return; }
    this.#categoryNames = new Set(categories.map(({ name }) => name.toLowerCase()));

    const popular = categories.filter(({ vacancy_count }) => vacancy_count === undefined || vacancy_count > 0)
      .sort((a, b) => (b.vacancy_count ?? 0) - (a.vacancy_count ?? 0) || a.name.localeCompare(b.name, 'ru'))
      .slice(0, POPULAR_CATEGORY_LIMIT);

    this.#categories.querySelector('.vacancies__filters')!.innerHTML = categoryFiltersTemplate({ categories: popular });
    const all = this.#categories.querySelector<HTMLDetailsElement>('details')!;
    if (categories.length > popular.length) {
      categories.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
      all.querySelector('.chips')!.innerHTML = categoryFiltersTemplate({ categories });
      all.hidden = false;
    }
    this.#syncCategoryButtons();
    if (this.#categoryNames.has(this.#query.toLowerCase()) && !this.#legacyVacancies) {
      void this.#load();
    }
  }

  /**
   * Обновляет состояние кнопок категорий и выдачу.
   * @param category Название выбранной категории в нижнем регистре или null для сброса.
   */
  #selectCategory(category: string | null): void {
    this.#selectedCategory = category;
    this.#saveFilters();
    this.#syncCategoryButtons();
    this.#load();
  }

  /** Сохраняет настройки для возврата к этой записи истории. */
  #saveFilters(): void {
    const url = new URL(location.href);
    if (this.#selectedCategory) { url.searchParams.set('category', this.#selectedCategory); }
    else { url.searchParams.delete('category'); }
    history.replaceState({
      ...history.state,
      catalogFilters: { category: this.#selectedCategory, values: this.#listFilters.params.toString() },
    }, '', url);
  }

  /** Отмечает выбранную категорию в обоих списках. */
  #syncCategoryButtons(): void {
    for (const chip of this.#categories.querySelectorAll<HTMLButtonElement>('[data-category]')) {
      const selected = chip.dataset.category?.toLowerCase() === this.#selectedCategory;
      chip.classList.toggle('chip_selected', selected);
      chip.setAttribute('aria-pressed', String(selected));
    }
  }

  /**
   * Фильтрует ответ API прежнего формата, когда сервер присылает весь список.
   * @param allVacancies Вакансии из ответа без курсора.
   * @param append Добавить полученные вакансии к текущему списку.
   * @param limit Количество карточек при показе накопленной выдачи.
   */
  #renderLegacyList(allVacancies: Vacancy[], append: boolean, limit = PAGE_SIZE): void {
    const query = this.#query.toLowerCase();
    const selectedCategory = this.#selectedCategory;
    const employerId = this.#companyFilter;
    const found = this.#listFilters.apply(allVacancies.filter((vacancy) =>
      (!selectedCategory || matchesCategory(vacancy, selectedCategory)) &&
      [vacancy.title, vacancy.description, vacancy.company_name, vacancy.city, ...(vacancy.categories ?? [])]
        .some((value) => value?.toLowerCase().includes(query)),
    ), this.#offlineVacancies === allVacancies && this.#listFilters.params.has('order'));
    const matching = employerId ? found.filter((vacancy) => vacancy.employer_id === employerId) : found;
    const start = append ? this.#vacancies.length : 0;
    this.#renderList(matching.slice(start, start + limit), append);
    this.#more.hidden = start + limit >= matching.length;
  }

  /**
   * @param items Вакансии полученной порции.
   * @param append Добавить карточки к текущему списку.
   */
  #renderList(items: Vacancy[], append: boolean): void {
    const vacancies = items.map((vacancy) => {
      const { id, title, salary_from: from, salary_to: to, currency, created_at: createdAt, company_name: company, logo_url: logoUrl } = vacancy;
      return {
        conditions: conditions(vacancy), tags: vacancy.categories, level: workLabel('experience_level', vacancy.experience_level), deadline: vacancy.apply_until,
        company,
        companyInitial: getCompanyInitial(company),
        logoUrl,
        id,
        title,
        salary: formatSalary(from, to, currency),
        hasSalary: (from !== null && from !== undefined) || (to !== null && to !== undefined),
        published: formatPublished(createdAt),
      };
    });

    const grid = append && this.#results.querySelector<HTMLElement>('.card-grid');
    if (grid) {
      const batch = document.createElement('div');
      batch.innerHTML = cardsTemplate({ vacancies });
      const firstLink = this.#moreButton.matches(':focus-visible') ? batch.querySelector<HTMLAnchorElement>('.card-link') : null;
      mountCardImages(batch);
      grid.append(...batch.children);
      this.#vacancies.push(...items);
      firstLink?.focus({ preventScroll: true });
      return;
    }

    this.#results.innerHTML = resultsTemplate({
      vacancies,
      hasQuery: Boolean(this.#query) || this.#selectedCategory !== null || this.#listFilters.active,
    });
    mountCardImages(this.#results);
    this.#vacancies = items;
  }
}
