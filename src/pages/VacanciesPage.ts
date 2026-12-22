import { bindFavoriteButtons } from '../components/FavoriteButton';
import { hasUnsavedNote } from '../components/FavoriteNote';
import { ListFilters } from '../components/ListFilters';
import { mountCardImages } from '../components/profile-images';
import { vacancyCard } from './vacancy-card';
import { ApiError, getCachedVacancies, getVacancies, getVacanciesPage, getVacancyCategories, type Vacancy } from '../api';
import type { Page } from '../router';
import template from './VacanciesPage.hbs';
import categoryFiltersTemplate from './VacancyCategoryFilters.hbs';
import cardsTemplate from './VacanciesCards.hbs';
import resultsTemplate from './VacanciesResults.hbs';

const PAGE_SIZE = 6;
const POPULAR_CATEGORY_LIMIT = 6;
const SUGGESTION_LIMIT = 4;
const SUGGESTION_DELAY = 200;

interface SearchSuggestion {
  name: string;
  kind: 'Вакансия' | 'Компания' | 'Категория';
}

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
  hasUnsavedChanges = hasUnsavedNote;
  #abortController = new AbortController();
  #vacancies: Vacancy[] = [];
  #legacyVacancies: Vacancy[] | null = null;
  #offlineVacancies: Vacancy[] | null = null;
  #pageRequest?: AbortController;
  #nextCursor?: string;
  #usedCursors = new Set<string>();
  #savedFilters = history.state?.catalogFilters as { values: string; category: string | null } | undefined;
  #listFilters = new ListFilters(this.#savedFilters?.values);
  #categoryNames = new Map<string, string>();
  #query = new URLSearchParams(location.search).get('query')?.trim() ?? '';
  #employerId = Number(new URLSearchParams(location.search).get('employer_id'));
  #selectedCategory = new URLSearchParams(location.search).get('category')?.trim().toLowerCase() || this.#savedFilters?.category || null;
  #input!: HTMLInputElement;
  #options!: HTMLUListElement;
  #suggestionRequest?: AbortController;
  #suggestionTimer?: number;
  #suggestionVacancies: Vacancy[] = [];
  #suggestions: SearchSuggestion[] = [];
  #activeSuggestion = -1;
  #categories!: HTMLElement;
  #results!: HTMLElement;
  #syncFavorites!: () => void;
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
    this.#options = container.querySelector<HTMLUListElement>('#vacancies-suggestions')!;
    this.#categories = container.querySelector<HTMLElement>('[data-catalog-categories]')!;
    this.#results = container.querySelector<HTMLElement>('.vacancies__results')!;
    this.#more = container.querySelector<HTMLElement>('.vacancies__more')!;
    this.#moreButton = this.#more.querySelector<HTMLButtonElement>('button')!;
    this.#moreError = this.#more.querySelector<HTMLElement>('[role="status"]')!;
    this.#offlineStatus = container.querySelector<HTMLElement>('[data-offline-vacancies]')!;
    this.#syncFavorites = bindFavoriteButtons(this.#results, this.#abortController.signal);
    this.#moreButton.addEventListener('click', () => this.#load(true));

    const searchForm = this.#input.form!;
    this.#input.addEventListener('input', () => {
      if (!this.#input.value && this.#query) {
        searchForm.requestSubmit();
      } else {
        this.#queueSuggestions();
      }
    });
    this.#input.addEventListener('focus', () => this.#queueSuggestions());
    this.#input.addEventListener('keydown', (event) => this.#handleSuggestionKey(event));
    this.#input.addEventListener('blur', () => this.#closeSuggestions());
    this.#options.addEventListener('mousedown', (event) => event.preventDefault());
    this.#options.addEventListener('click', (event) => {
      const option = (event.target as Element).closest<HTMLElement>('[data-suggestion]');
      if (option) { this.#applySuggestion(Number(option.dataset.suggestion)); }
    });
    searchForm.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#closeSuggestions();
      this.#setQuery(this.#input.value);
      this.#load();
    });

    this.#categories.addEventListener('click', (event) => {
      const target = event.target as Element;
      const toggle = target.closest<HTMLButtonElement>('[data-toggle-categories]');
      if (toggle) {
        const expanded = this.#categories.classList.toggle('vacancies__categories_expanded');
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.textContent = expanded ? 'Свернуть' : 'Показать все';
        return;
      }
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
    this.#closeSuggestions();
  }

  /** Перезапускает подсказки для введённого текста с задержкой между запросами. */
  #queueSuggestions(): void {
    this.#closeSuggestions();
    const query = this.#input.value.trim();
    if (query.length < 2) { return; }
    this.#suggestionRequest = new AbortController();
    const { signal } = this.#suggestionRequest;
    this.#renderSuggestions();
    this.#suggestionTimer = window.setTimeout(() => { void this.#loadSuggestions(query, signal); }, SUGGESTION_DELAY);
  }

  /**
   * Получает названия вакансий и компаний из отдельного запроса к каталогу.
   * @param query Введённый текст.
   * @param signal Сигнал отмены устаревшего запроса.
   */
  async #loadSuggestions(query: string, signal: AbortSignal): Promise<void> {
    const filters = this.#listFilters.params;
    filters.set('query', query);
    if (this.#selectedCategory) { filters.set('category', this.#selectedCategory); }
    const employerId = this.#companyFilter;
    if (employerId) { filters.set('employer_id', String(employerId)); }
    const result = await getVacanciesPage(filters, { limit: 24, signal }).catch(() => null);
    if (signal.aborted || !result) { return; }
    this.#suggestionVacancies = (Array.isArray(result) ? result : result.items).filter((vacancy) =>
      (!employerId || vacancy.employer_id === employerId) &&
      (!this.#selectedCategory || matchesCategory(vacancy, this.#selectedCategory)),
    );
    this.#renderSuggestions();
  }

  /** Рисует общий список подсказок и сохраняет текущий выбор при получении нового ответа. */
  #renderSuggestions(): void {
    const query = this.#input.value.trim().toLowerCase();
    const active = this.#suggestions[this.#activeSuggestion];
    const groups: [SearchSuggestion['kind'], Iterable<string | undefined>][] = [
      ['Вакансия', this.#suggestionVacancies.map(({ title }) => title)],
      ['Компания', this.#suggestionVacancies.map(({ company_name }) => company_name)],
      ['Категория', this.#categoryNames.values()],
    ];
    this.#suggestions = groups.flatMap(([kind, names]) => {
      const matches = new Map<string, SearchSuggestion>();
      for (const name of names) {
        const key = name?.toLowerCase();
        if (!name || !key?.includes(query) || matches.has(key)) { continue; }
        matches.set(key, { name, kind });
        if (matches.size === SUGGESTION_LIMIT) { break; }
      }
      return [...matches.values()];
    });
    this.#options.replaceChildren(...this.#suggestions.map(({ name, kind }, index) => {
      const option = document.createElement('li');
      option.id = `vacancy-suggestion-${index}`;
      option.dataset.suggestion = String(index);
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      const label = document.createElement('span');
      label.textContent = name;
      const description = document.createElement('small');
      description.textContent = kind;
      option.append(label, description);
      return option;
    }));
    this.#options.hidden = !this.#suggestions.length;
    this.#input.setAttribute('aria-expanded', String(!this.#options.hidden));
    this.#activeSuggestion = -1;
    this.#highlightSuggestion(this.#suggestions.findIndex(({ name, kind }) => name === active?.name && kind === active.kind));
  }

  /** @param index Индекс подсказки или -1, если выбор снят. */
  #highlightSuggestion(index: number): void {
    this.#options.children[this.#activeSuggestion]?.setAttribute('aria-selected', 'false');
    this.#activeSuggestion = index;
    const option = this.#options.children[index];
    if (option) {
      option.setAttribute('aria-selected', 'true');
      this.#input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    } else {
      this.#input.removeAttribute('aria-activedescendant');
    }
  }

  /** @param event Клавиша в поле поиска. */
  #handleSuggestionKey(event: KeyboardEvent): void {
    if (event.isComposing || !this.#suggestionRequest) { return; }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.#closeSuggestions();
    } else if (event.key === 'Enter' && this.#activeSuggestion >= 0) {
      event.preventDefault();
      this.#applySuggestion(this.#activeSuggestion);
    } else if (this.#suggestions.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const count = this.#suggestions.length;
      const next = event.key === 'ArrowDown' ? (this.#activeSuggestion + 1) % count : (Math.max(0, this.#activeSuggestion) + count - 1) % count;
      this.#highlightSuggestion(next);
    }
  }

  /** @param index Индекс выбранной подсказки. */
  #applySuggestion(index: number): void {
    const suggestion = this.#suggestions[index];
    this.#closeSuggestions();
    if (suggestion.kind === 'Категория') {
      this.#setQuery('');
      this.#selectCategory(suggestion.name.toLowerCase());
    } else {
      this.#setQuery(suggestion.name);
      this.#load();
    }
  }

  /** Закрывает список и отменяет запросы, которые больше не нужны. */
  #closeSuggestions(): void {
    window.clearTimeout(this.#suggestionTimer);
    this.#suggestionRequest?.abort();
    this.#suggestionRequest = undefined;
    this.#suggestionVacancies = [];
    this.#suggestions = [];
    this.#options.replaceChildren();
    this.#options.hidden = true;
    this.#input.setAttribute('aria-expanded', 'false');
    this.#highlightSuggestion(-1);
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
    const queryCategory = this.#categoryNames.has(this.#query.toLowerCase()) ? this.#query.toLowerCase() : null;
    const category = this.#selectedCategory ?? queryCategory;
    if (this.#query && (!queryCategory || this.#selectedCategory)) { filters.set('query', this.#query); }
    if (category) { filters.set('category', category); }
    const employerId = this.#companyFilter;
    if (employerId) { filters.set('employer_id', String(employerId)); }

    try {
      let fromCache = false;
      const response = await getVacanciesPage(filters, {
        limit: PAGE_SIZE, cursor, signal,
        onCached: () => { fromCache = true; },
      });
      if (signal.aborted) { return; }
      if (fromCache) { this.#offlineStatus.hidden = false; }
      if (Array.isArray(response)) {
        if (fromCache) { this.#offlineVacancies = response; }
        else { this.#legacyVacancies = response; }
        this.#renderLegacyList(response, append);
        return;
      }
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
      if (error instanceof ApiError && (error.status === 0 || error.status >= 500)) {
        const cached = await getCachedVacancies(PAGE_SIZE, signal).catch(() => null);
        if (signal.aborted) { return; }
        if (cached) {
          this.#offlineVacancies = cached;
          this.#offlineStatus.hidden = false;
          this.#renderLegacyList(cached, false);
          return;
        }
        this.#results.innerHTML = resultsTemplate({ error: 'Сервер недоступен. Сохранённых вакансий пока нет' });
        return;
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
    this.#categoryNames = new Map(categories.map(({ name }) => [name.toLowerCase(), name]));
    if (this.#suggestionRequest) { this.#renderSuggestions(); }

    const popular = categories.filter(({ vacancy_count }) => vacancy_count === undefined || vacancy_count > 0)
      .sort((a, b) => (b.vacancy_count ?? 0) - (a.vacancy_count ?? 0) || a.name.localeCompare(b.name, 'ru'))
      .slice(0, POPULAR_CATEGORY_LIMIT);

    const extra = categories.filter((category) => !popular.includes(category))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
      .map(({ name }) => ({ name, extra: true }));
    this.#categories.innerHTML = categoryFiltersTemplate({ categories: [...popular, ...extra], hasExtra: extra.length > 0 });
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

  /** Отмечает выбранную категорию в списке. */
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
    const vacancies = items.map(vacancyCard);

    const grid = append && this.#results.querySelector<HTMLElement>('.card-grid');
    if (grid) {
      const batch = document.createElement('div');
      batch.innerHTML = cardsTemplate({ vacancies });
      const firstLink = this.#moreButton.matches(':focus-visible') ? batch.querySelector<HTMLAnchorElement>('.card-link') : null;
      mountCardImages(batch);
      grid.append(...batch.children);
      this.#syncFavorites();
      this.#vacancies.push(...items);
      firstLink?.focus({ preventScroll: true });
      return;
    }

    this.#results.innerHTML = resultsTemplate({
      vacancies,
      hasQuery: Boolean(this.#query) || this.#selectedCategory !== null || this.#listFilters.active,
    });
    this.#syncFavorites();
    mountCardImages(this.#results);
    this.#vacancies = items;
  }
}
