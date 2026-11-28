import { conditions, workLabel } from '../components/work-options';
import { isFavorite, toggleFavorite } from '../components/favorites';
import { getCurrentUser } from '../session';
import { ListFilters } from '../components/ListFilters';
import { mountCardImages } from '../components/profile-images';
import { getVacanciesPage, getVacancyCategories, type Vacancy } from '../api';
import { formatPublished, formatSalary } from '@hirenoon/format';
import type { Page } from '../router';
import template from './VacanciesPage.hbs';
import categoryFiltersTemplate from './VacancyCategoryFilters.hbs';
import cardsTemplate from './VacanciesCards.hbs';
import resultsTemplate from './VacanciesResults.hbs';

const PAGE_SIZE = 6;
const POPULAR_CATEGORY_LIMIT = 6;

/**
 * Главная страница — лента вакансий.
 */
export default class VacanciesPage implements Page {
  #abortController = new AbortController();
  #vacancies: Vacancy[] = [];
  #legacyVacancies: Vacancy[] | null = null;
  #pageRequest?: AbortController;
  #nextCursor?: string;
  #listFilters = new ListFilters();
  #query = '';
  #employerId = Number(new URLSearchParams(location.search).get('employer_id'));
  #selectedCategory: string | null = null;
  #input!: HTMLInputElement;
  #filters!: HTMLElement;
  #results!: HTMLElement;
  #more!: HTMLElement;
  #moreButton!: HTMLButtonElement;
  #moreError!: HTMLElement;

  /**
   * Рисует страницу в контейнер и загружает вакансии.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    const employerId = this.#companyFilter;
    container.innerHTML = template({ employerId });

    this.#input = container.querySelector<HTMLInputElement>('#vacancies-query')!;
    this.#filters = container.querySelector<HTMLElement>('.vacancies__filters')!;
    this.#results = container.querySelector<HTMLElement>('.vacancies__results')!;
    this.#more = container.querySelector<HTMLElement>('.vacancies__more')!;
    this.#moreButton = this.#more.querySelector<HTMLButtonElement>('button')!;
    this.#moreError = this.#more.querySelector<HTMLElement>('[role="status"]')!;
    this.#moreButton.addEventListener('click', () => this.#load(true));

    container.querySelector('.vacancies__search')!.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#query = this.#input.value.trim();
      this.#input.value = this.#query;
      this.#load();
    });

    this.#filters.addEventListener('click', (event) => {
      const target = event.target as Element;
      const category = target.closest<HTMLButtonElement>('[data-category]')?.dataset.category?.toLowerCase();
      if (category) {
        this.#selectCategory(this.#selectedCategory === category ? null : category);
      } else if (target.closest('[data-retry-categories]')) {
        this.#loadCategories();
      }
    });

    this.#results.addEventListener('click', (event) => {
      const favorite = (event.target as Element).closest<HTMLButtonElement>('[data-favorite]');
      if (favorite) {
        const vacancy = this.#vacancies.find((item) => item.id === Number(favorite.dataset.favorite));
        if (vacancy) { toggleFavorite(vacancy, favorite); }
        return;
      }
      const action = (event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
      if (action === 'reset') {
        this.#listFilters.reset();
        this.#query = '';
        this.#input.value = '';
        this.#selectCategory(null);
      } else if (action === 'retry') {
        this.#load();
      }
    });

    this.#listFilters.mount(container, 'catalog', () => this.#load());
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
      this.#more.hidden = true;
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
      const response = await getVacanciesPage(filters, { limit: PAGE_SIZE, cursor, signal });
      if (signal.aborted) { return; }
      if (Array.isArray(response)) {
        this.#legacyVacancies = response;
        this.#renderLegacyList(response, append);
        return;
      }

      this.#renderList(response.items, append);
      this.#nextCursor = response.nextCursor ?? undefined;
      this.#more.hidden = !this.#nextCursor;
    } catch (error) {
      if (signal.aborted) { return; }
      if (append) {
        this.#moreError.hidden = false;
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
    this.#filters.replaceChildren();

    try {
      const categories = await getVacancyCategories(signal);
      if (!signal.aborted) {
        const popular = categories.filter(({ vacancy_count: count }) => count > 0)
          .sort((a, b) => b.vacancy_count - a.vacancy_count || a.name.localeCompare(b.name, 'ru'))
          .slice(0, POPULAR_CATEGORY_LIMIT);
        if (popular.length) { this.#filters.innerHTML = categoryFiltersTemplate({ categories: popular }); }
      }
    } catch {
      if (!signal.aborted) {
        this.#filters.innerHTML = categoryFiltersTemplate({ error: true });
      }
    }
  }

  /**
   * Обновляет состояние кнопок категорий и выдачу.
   * @param category Название выбранной категории в нижнем регистре или null для сброса.
   */
  #selectCategory(category: string | null): void {
    this.#selectedCategory = category;
    for (const chip of this.#filters.querySelectorAll<HTMLButtonElement>('[data-category]')) {
      const selected = chip.dataset.category?.toLowerCase() === category;
      chip.classList.toggle('chip_selected', selected);
      chip.setAttribute('aria-pressed', String(selected));
    }
    this.#load();
  }

  /**
   * Фильтрует ответ API прежнего формата, когда сервер присылает весь список.
   * @param allVacancies Вакансии из ответа без курсора.
   * @param append Добавить полученные вакансии к текущему списку.
   */
  #renderLegacyList(allVacancies: Vacancy[], append: boolean): void {
    const query = this.#query.toLowerCase();
    const selectedCategory = this.#selectedCategory;
    const employerId = this.#companyFilter;
    const found = this.#listFilters.apply(allVacancies.filter(({ title, description, company_name, categories, city }) =>
      (selectedCategory === null || categories?.some((category) => category.toLowerCase() === selectedCategory)) &&
      `${title} ${description} ${company_name || ''} ${categories?.join(' ') ?? ''} ${city ?? ''}`.toLowerCase().includes(query),
    ));
    const matching = employerId ? found.filter((vacancy) => vacancy.employer_id === employerId) : found;
    const start = append ? this.#vacancies.length : 0;
    this.#renderList(matching.slice(start, start + PAGE_SIZE), append);
    this.#more.hidden = start + PAGE_SIZE >= matching.length;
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
        favorite: isFavorite(id),
        company,
        logoUrl,
        id,
        title,
        salary: formatSalary(from, to, currency),
        hasSalary: (from !== null && from !== undefined) || (to !== null && to !== undefined),
        published: formatPublished(createdAt),
      };
    });

    const cards = { vacancies, showFavorites: getCurrentUser()?.role !== 'employer' };
    const grid = append && this.#results.querySelector<HTMLElement>('.card-grid');
    if (grid) {
      const batch = document.createElement('div');
      batch.innerHTML = cardsTemplate(cards);
      const firstLink = this.#moreButton.matches(':focus-visible') ? batch.querySelector<HTMLAnchorElement>('.card-link') : null;
      mountCardImages(batch);
      grid.append(...batch.children);
      this.#vacancies.push(...items);
      firstLink?.focus({ preventScroll: true });
      return;
    }

    this.#results.innerHTML = resultsTemplate({
      ...cards,
      hasQuery: Boolean(this.#query) || this.#selectedCategory !== null || this.#listFilters.active,
    });
    mountCardImages(this.#results);
    this.#vacancies = items;
  }
}
