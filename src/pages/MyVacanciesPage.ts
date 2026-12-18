import { ListFilters } from '../components/ListFilters';
import { CursorResults } from '../components/CursorResults';
import { LoadMore } from '../components/LoadMore';
import { formatApplicationCount } from '../components/application-status';
import { clearCreationDraft, getCreationDrafts } from '../components/creation-draft';
import { getEmployerApplicants, deleteVacancy, getEmployerVacanciesPage, type Vacancy } from '../api';
import { confirmAction } from '../components/Modal';
import { showToast } from '../components/toast';
import { formatSalary } from '@hirenoon/format';
import type { Page } from '../router';
import { currentRuntimeConfig, onRuntimeConfigChange, VACANCY_CREATION_DISABLED } from '../runtime-config';
import { getCurrentUser } from '../session';
import template from './MyVacanciesPage.hbs';
import resultsTemplate from './MyVacanciesResults.hbs';

const SKELETON_COUNT = 6;
const PAGE_SIZE = 5;

/**
 * Страница «Мои вакансии»: вакансии вошедшего работодателя с поиском по названию.
 */
export default class MyVacanciesPage implements Page {
  #abortController = new AbortController();
  #vacancies = new CursorResults<Vacancy>((vacancy) => vacancy.id);
  #request?: AbortController;
  #legacy = false;
  #localLimit = PAGE_SIZE;
  #listFilters = new ListFilters();
  #query = '';
  #isDeleting = false;
  #search!: HTMLFormElement;
  #input!: HTMLInputElement;
  #content!: HTMLElement;
  #creationNotice!: HTMLElement;
  #more!: LoadMore;

  /**
   * Рисует страницу в контейнер и загружает вакансии.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    container.innerHTML = template();

    this.#search = container.querySelector<HTMLFormElement>('.owner-list__search')!;
    this.#input = this.#search.querySelector<HTMLInputElement>('.owner-list__search-input')!;
    const saved = history.state?.myVacancies;
    if (saved && saved.userId === getCurrentUser()?.id) {
      this.#query = this.#input.value = saved.query;
      this.#listFilters = new ListFilters(saved.filters);
    }
    this.#content = container.querySelector<HTMLElement>('.owner-list__content')!;
    this.#creationNotice = container.querySelector<HTMLElement>('[data-vacancy-creation-notice]')!;
    this.#more = new LoadMore(container, () => { void this.#load(true); });
    onRuntimeConfigChange(() => this.#updateCreationAction(), this.#abortController.signal);
    this.#updateCreationAction();

    this.#search.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#setQuery(this.#input.value);
    });
    this.#input.addEventListener('input', () => {
      if (!this.#input.value && this.#query) { this.#setQuery(''); }
    });

    this.#content.addEventListener('click', (event) => {
      const target = event.target as Element;
      const actionElement = target.closest<HTMLElement>('[data-action]');

      if (actionElement?.dataset.action === 'delete') {
        this.#confirmDelete(actionElement.dataset.draftPath ?? Number(actionElement.dataset.id));
      } else if (actionElement?.dataset.action === 'reset') {
        this.#listFilters.reset();
        this.#setQuery('');
      } else if (actionElement?.dataset.action === 'retry') {
        this.#load();
      }
    });

    this.#listFilters.mount(container, 'vacancies', () => this.#saveSearch());
    void this.#load();
    void this.#loadApplicationCounts();
  }

  /**
   * Вызывается при уходе со страницы: отменяет загрузку.
   */
  destroy(): void {
    this.#abortController.abort();
    this.#request?.abort();
  }

  /** @param append Дозагрузить следующую порцию с текущими фильтрами. */
  async #load(append = false): Promise<void> {
    const filters = this.#listFilters.params;
    const order = filters.get('order');
    const alphabetical = order === 'title';
    if (append && this.#request) { return; }
    if (append && (this.#legacy || alphabetical)) {
      this.#localLimit += PAGE_SIZE;
      this.#renderList(true);
      return;
    }
    const cursor = append ? this.#vacancies.nextCursor : undefined;
    if (append && !cursor) { return; }

    this.#request?.abort();
    this.#request = undefined;
    const statuses = filters.getAll('status');
    if (!append) {
      this.#vacancies.reset();
      this.#legacy = false;
      this.#localLimit = PAGE_SIZE;
      this.#more.update(false);
      if (statuses.includes('draft') && !statuses.includes('published')) {
        this.#renderList();
        return;
      }
      this.#content.innerHTML = resultsTemplate({ isLoading: true, skeletons: Array.from({ length: SKELETON_COUNT }) });
    } else { this.#more.update(true, true); }

    const params = new URLSearchParams({ sort: order === 'old' ? 'oldest' : 'newest' });
    if (this.#query) { params.set('query', this.#query); }
    for (const deadline of filters.getAll('deadline')) { params.append('deadline', deadline); }
    for (const usage of filters.getAll('applications')) { params.append('applications', usage === 'with' ? 'new' : 'none'); }

    this.#request = new AbortController();
    const { signal } = this.#request;
    try {
      const options = { limit: alphabetical ? 100 : PAGE_SIZE, signal };
      const page = await getEmployerVacanciesPage(params, { ...options, cursor });
      if (signal.aborted) { return; }
      this.#legacy = Boolean(page.legacy);
      this.#listFilters.setServerApplicationFilters(!this.#legacy);
      this.#vacancies.append(page);
      // Сервер фильтрует вакансии и сортирует по дате. Для алфавитного порядка нужны все совпадения.
      while (alphabetical && this.#vacancies.nextCursor) {
        const next = await getEmployerVacanciesPage(params, { ...options, cursor: this.#vacancies.nextCursor });
        if (signal.aborted) { return; }
        this.#vacancies.append(next);
      }
      this.#renderList(append);
    } catch (error) {
      if (signal.aborted) { return; }
      if (append) { this.#more.update(true, false, true); }
      else {
        this.#content.innerHTML = resultsTemplate({ error: (error as Error).message });
      }
    } finally {
      if (!signal.aborted) { this.#request = undefined; }
    }
  }

  /** Заполняет счётчики откликов независимо от порций вакансий. */
  async #loadApplicationCounts(): Promise<void> {
    const { signal } = this.#abortController;
    try {
      const applications = await getEmployerApplicants({ signal });
      if (signal.aborted) { return; }
      const counts = new Map<number, { total: number; fresh: number }>();
      for (const item of applications) {
        if (!item.vacancy_id) { continue; }
        const count = counts.get(item.vacancy_id) ?? { total: 0, fresh: 0 };
        count.total++;
        if (item.status === 'created' || item.status === 'pending') { count.fresh++; }
        counts.set(item.vacancy_id, count);
      }
      this.#listFilters.setApplicationCounts(counts);
      if (this.#legacy && this.#listFilters.params.has('applications') && !this.#request) { this.#renderList(); }
      else { this.#updateApplicationCounts(); }
    } catch { /* Список документов доступен независимо от списка откликов. */ }
  }

  /**
   * Запоминает поисковый запрос и загружает выдачу по нему.
   * @param query Текст запроса.
   */
  #setQuery(query: string): void {
    this.#query = query.trim();
    this.#input.value = this.#query;
    this.#saveSearch();
  }

  /** Сохраняет поиск и фильтры для возврата к текущей записи истории. */
  #saveSearch(): void {
    history.replaceState({
      ...history.state,
      myVacancies: { userId: getCurrentUser()?.id, query: this.#query, filters: this.#listFilters.params.toString() },
    }, '');
    void this.#load();
  }

  /**
   * Рисует загруженные вакансии, локальные черновики или пустое состояние.
   * @param append Добавляется ли следующая порция.
   */
  #renderList(append = false): void {
    const previousCount = this.#content.querySelectorAll('.vacancy-card .card-link').length;
    const drafts = getCreationDrafts('/vacancies/new', 'Вакансия без названия');
    const query = this.#query.toLowerCase();
    const alphabetical = this.#listFilters.params.get('order') === 'title';
    const found = this.#legacy
      ? this.#listFilters.apply([...drafts, ...this.#vacancies.items].filter(({ title }) => title.toLowerCase().includes(query)), true)
      : [...this.#listFilters.apply(drafts.filter(({ title }) => title.toLowerCase().includes(query)), true), ...this.#vacancies.items];
    if (alphabetical && !this.#legacy) { found.sort((a, b) => a.title.localeCompare(b.title, 'ru')); }
    const visible = this.#legacy || alphabetical ? found.slice(0, this.#localLimit) : found;

    this.#content.innerHTML = resultsTemplate({
      vacancies: visible
        .map((item) => {
          if ('draftPath' in item) { return { ...item, href: item.draftPath }; }
          const { id, title, description, salary_from: from, salary_to: to, currency } = item;
          const categories = item.categories ?? [];
          const hiddenCategoryCount = categories.length > 3 ? categories.length - 2 : 0;
          return {
            id, title, description,
            href: `/vacancies/${id}`,
            categories: hiddenCategoryCount ? categories.slice(0, 2) : categories,
            hiddenCategoryCount,
            salary: formatSalary(from, to, currency),
            hasSalary: (from !== null && from !== undefined) || (to !== null && to !== undefined),
          };
        }),
      canCreate: !drafts.some(({ draftPath }) => draftPath === '/vacancies/new'),
      hasQuery: Boolean(query) || this.#listFilters.active,
    });
    const available = Boolean(this.#vacancies.nextCursor) || found.length > visible.length;
    if (append) {
      const links = this.#content.querySelectorAll<HTMLAnchorElement>('.vacancy-card .card-link');
      this.#more.complete(available, links[previousCount], links[links.length - 1]);
    } else { this.#more.update(available); }
    this.#updateApplicationCounts();
    this.#updateCreationAction();
  }

  /** Обновляет подписи откликов на отрисованных карточках. */
  #updateApplicationCounts(): void {
    for (const label of this.#content.querySelectorAll<HTMLElement>('[data-vacancy-applications]')) {
      const count = this.#listFilters.getApplicationTotal(Number(label.dataset.vacancyApplications));
      if (count === undefined) { continue; }
      label.textContent = formatApplicationCount(count);
      label.hidden = false;
    }
  }

  /** Синхронизирует доступность создания без перерисовки списка и фильтров. */
  #updateCreationAction(): void {
    const enabled = currentRuntimeConfig().vacancyCreationEnabled;
    const link = this.#content.querySelector<HTMLElement>('[data-vacancy-create]');
    if (link) { link.hidden = !enabled; }
    this.#creationNotice.hidden = enabled;
    this.#creationNotice.textContent = enabled ? '' : VACANCY_CREATION_DISABLED;
  }

  /**
   * Спрашивает подтверждение и удаляет вакансию из списка.
   * @param idOrDraftPath Идентификатор опубликованной записи или путь к черновику.
   */
  async #confirmDelete(idOrDraftPath: number | string): Promise<void> {
    if (this.#isDeleting) {
      return;
    }

    const isConfirmed = await confirmAction({
      title: typeof idOrDraftPath === 'string' ? 'Удалить черновик?' : 'Удалить вакансию?',
      text: 'Восстановить её после удаления не получится',
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
    });

    if (!isConfirmed || this.#abortController.signal.aborted) {
      return;
    }

    if (typeof idOrDraftPath === 'string') {
      const deleted = clearCreationDraft(idOrDraftPath);
      showToast(deleted ? 'Черновик удалён' : 'Не удалось удалить черновик', deleted ? 'success' : 'error');
      if (deleted) { this.#renderList(); }
      return;
    }

    this.#isDeleting = true;

    try {
      await deleteVacancy(idOrDraftPath);
    } catch (error) {
      showToast((error as Error).message, 'error');
      return;
    } finally {
      this.#isDeleting = false;
    }

    showToast('Вакансия удалена');

    if (!this.#abortController.signal.aborted) {
      this.#vacancies.items = this.#vacancies.items.filter((vacancy) => vacancy.id !== idOrDraftPath);
      this.#renderList();
    }
  }
}
