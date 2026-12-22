import { openApplicantPreview } from '../components/ApplicantPreview';
import { applicationStatuses } from '../components/application-status';
import { mountCardImages } from '../components/profile-images';
import { getEmployerApplicantsPage, getEmployerVacancies, type Applicant } from '../api';
import { CursorResults } from '../components/CursorResults';
import { LoadMore } from '../components/LoadMore';
import type { Page } from '../router';
import template from './ApplicantsPage.hbs';
import resultsTemplate from './ApplicantsResults.hbs';

const SKELETON_COUNT = 3;
const PAGE_SIZE = 12;
const SEARCH_DELAY = 250;
const DAY_MS = 86_400_000;
const STAGES = [
  { type: 'new', title: 'Новые' },
  { type: 'viewed', title: 'Рассмотрение', stage: 'reviewing' },
  { type: 'interview', title: 'Собеседование', stage: 'interview' },
  { type: 'accepted', title: 'Предложение', stage: 'offer' },
  { type: 'rejected', title: 'Отказ', stage: 'rejected' },
];

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
const cardDateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });

/**
 * Страница «Отклики»: отклики на все вакансии вошедшего работодателя.
 */
export default class ApplicantsPage implements Page {
  #abortController = new AbortController();
  #results = new CursorResults<Applicant>((applicant) => applicant.application_id);
  #loaded = false;
  #searchError?: string;
  #searchRequest?: AbortController;
  #searchTimer?: number;
  #query = '';
  #vacancy = 0;
  #days = 0;
  #period: { appliedFrom?: string; appliedTo?: string } = {};
  #compact = window.matchMedia('(max-width: 768px), (hover: none) and (pointer: coarse)');
  #selectedView?: string;
  #boardStage = '';
  #search!: HTMLFormElement;
  #input!: HTMLInputElement;
  #content!: HTMLElement;
  #loadingStatus!: HTMLElement;
  #more!: LoadMore;

  /** @returns Выбранный вид или вид по умолчанию для текущего экрана. */
  get #view(): string {
    return this.#selectedView ?? (this.#compact.matches ? 'cards' : 'board');
  }

  /**
   * Рисует страницу в контейнер и загружает отклики.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    container.innerHTML = template();

    this.#search = container.querySelector<HTMLFormElement>('.applicants__search')!;
    this.#input = this.#search.querySelector<HTMLInputElement>('#applicants-query')!;
    this.#content = container.querySelector<HTMLElement>('.applicants__content')!;
    this.#loadingStatus = container.querySelector<HTMLElement>('.applicants__loading-status')!;
    this.#more = new LoadMore(container, () => { void this.#load(true); });

    this.#search.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#applyFilters(true);
    });

    this.#search.addEventListener('input', () => this.#applyFilters());
    this.#search.addEventListener('reset', (event) => {
      event.preventDefault();
      this.#input.value = '';
      for (const select of this.#search.querySelectorAll('select')) { select.selectedIndex = 0; }
      this.#applyFilters(true);
    });
    const viewButtons = container.querySelectorAll<HTMLButtonElement>('[data-view]');
    const updateView = (): void => {
      for (const button of viewButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.view === this.#view));
      }
      if (this.#content.inert) { this.#renderLoading(); }
      else if (this.#loaded || this.#searchError) { this.#renderList(); }
    };
    for (const button of viewButtons) {
      button.addEventListener('click', () => {
        this.#selectedView = button.dataset.view;
        updateView();
      });
    }
    this.#compact.addEventListener('change', updateView, { signal: this.#abortController.signal });
    updateView();

    this.#content.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLSelectElement) || !target.matches('[data-board-stage]')) { return; }
      this.#boardStage = target.value;
      const focused = document.activeElement === target;
      this.#renderList();
      if (focused) { this.#content.querySelector<HTMLSelectElement>('[data-board-stage]')?.focus({ preventScroll: true }); }
    });

    const openPreview = (id: number, nextStage?: string, chooseStage = false): void => {
      const applicant = this.#results.items.find((item) => item.application_id === id);
      if (!applicant) { return; }
      const date = new Date(applicant.applied_at);
      openApplicantPreview(container, applicant, {
        date: Number.isNaN(date.getTime()) ? '' : dateFormat.format(date),
        actionTitle: chooseStage ? 'Изменить этап отклика' : undefined,
        chooseStage,
      }, this.#abortController.signal, () => this.#renderList(), nextStage);
    };

    let dragged: HTMLElement | null = null;
    this.#content.addEventListener('dragstart', (event) => {
      dragged = (event.target as Element).closest<HTMLElement>('[data-candidate][draggable]');
      if (dragged && event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', dragged.dataset.candidate!);
      }
    });
    this.#content.addEventListener('dragend', () => { dragged = null; });
    this.#content.addEventListener('dragover', (event) => {
      const column = (event.target as Element).closest<HTMLElement>('[data-stage]');
      if (dragged && column?.dataset.stage && !column.contains(dragged)) { event.preventDefault(); }
    });
    this.#content.addEventListener('drop', (event) => {
      const column = (event.target as Element).closest<HTMLElement>('[data-stage]');
      if (!dragged || !column?.dataset.stage || column.contains(dragged)) { return; }
      event.preventDefault();
      openPreview(Number(dragged.dataset.candidate), column.dataset.stage);
      dragged = null;
    });

    this.#content.addEventListener('click', (event) => {
      const target = event.target as Element;
      const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;

      const preview = target.closest<HTMLElement>('[data-preview]');
      if (preview) {
        openPreview(Number(preview.dataset.preview), undefined, preview.hasAttribute('data-change-stage'));
      } else if (action === 'reset') {
        this.#search.reset();
      } else if (action === 'retry') {
        void this.#load();
      }
    });

    const initialVacancy = Number(new URLSearchParams(location.search).get('vacancy'));
    if (Number.isSafeInteger(initialVacancy) && initialVacancy > 0) {
      this.#vacancy = initialVacancy;
      this.#addVacancyOptions([[initialVacancy, 'Выбранная вакансия']]);
      (this.#search.elements.namedItem('vacancy') as HTMLSelectElement).value = String(initialVacancy);
    }
    void this.#load();
    void this.#loadVacancyOptions();
  }

  /**
   * Вызывается при уходе со страницы: отменяет загрузку.
   */
  destroy(): void {
    this.#abortController.abort();
    this.#cancelSearch();
  }

  /** @param append Дозагрузить отклики с теми же фильтрами. */
  async #load(append = false): Promise<void> {
    const cursor = append ? this.#results.nextCursor : undefined;
    if (append && (!cursor || this.#searchRequest || this.#searchTimer !== undefined)) { return; }
    this.#cancelSearch();
    this.#searchRequest = new AbortController();
    const { signal } = this.#searchRequest;
    this.#searchError = undefined;
    if (append) {
      this.#more.update(true, true);
      this.#setLoading('Загрузка откликов', false);
    } else {
      this.#results.reset();
      this.#more.update(false);
      this.#search.hidden = false;
      this.#search.inert = !this.#loaded;
      const now = Date.now();
      this.#period = this.#days ? {
        appliedFrom: new Date(now - (this.#days - 1) * DAY_MS).toISOString().slice(0, 10),
        appliedTo: new Date(now).toISOString().slice(0, 10),
      } : {};
      this.#setLoading(this.#loaded ? 'Поиск откликов' : 'Загрузка откликов');
      if (!this.#loaded) { this.#renderLoading(); }
    }

    try {
      const page = await getEmployerApplicantsPage({ query: this.#query, vacancyId: this.#vacancy, ...this.#period },
        { limit: PAGE_SIZE, cursor, signal });
      if (signal.aborted) { return; }
      this.#addVacancyOptions(page.items.map(({ vacancy_id, vacancy_title }) => [vacancy_id, vacancy_title]));
      const { appliedFrom, appliedTo } = this.#period;
      const records = page.items.filter((applicant) => {
        if (this.#vacancy && applicant.vacancy_id !== this.#vacancy) { return false; }
        if (!appliedFrom || !appliedTo || applicant.status_history !== undefined) { return true; }
        const appliedAt = Date.parse(applicant.applied_at);
        return appliedAt >= Date.parse(appliedFrom) && appliedAt < Date.parse(appliedTo) + DAY_MS;
      });
      if (page.legacy) { records.sort((a, b) => Date.parse(b.applied_at) - Date.parse(a.applied_at)); }
      const previousCount = this.#results.items.length;
      this.#results.append(page, records);
      this.#loaded = true;
      this.#renderList();
      const available = Boolean(this.#results.nextCursor);
      if (append) {
        const links = [...this.#content.querySelectorAll<HTMLAnchorElement>('a[href^="/applicants/"]')];
        const newPaths = new Set(this.#results.items.slice(previousCount).map(({ application_id }) => `/applicants/${application_id}`));
        const firstNew = links.find((link) => newPaths.has(link.pathname));
        const fallback = this.#content.querySelector<HTMLElement>('[data-board-stage]') ?? links.at(-1);
        this.#more.complete(available, firstNew, fallback);
      } else { this.#more.update(available); }
    } catch (error) {
      if (signal.aborted) { return; }
      if (append) { this.#more.update(true, false, true); }
      else {
        this.#search.hidden = !this.#loaded;
        this.#searchError = (error as Error).message || 'Ошибка поиска';
        this.#renderList();
      }
    } finally {
      if (!signal.aborted) {
        this.#searchRequest = undefined;
        this.#search.inert = false;
        this.#setLoading();
      }
    }
  }

  /** Загружает варианты фильтра отдельно от страниц откликов. */
  async #loadVacancyOptions(): Promise<void> {
    const { signal } = this.#abortController;
    const vacancies = await getEmployerVacancies({ signal }).catch(() => []);
    if (!signal.aborted) { this.#addVacancyOptions(vacancies.map(({ id, title }) => [id, title])); }
  }

  /** @param vacancies Идентификаторы и названия вакансий для фильтра. */
  #addVacancyOptions(vacancies: [number, string][]): void {
    const select = this.#search.elements.namedItem('vacancy') as HTMLSelectElement;
    const options = new Map([...select.options].map((option) => [option.value, option]));
    for (const [id, title] of vacancies) {
      if (!Number.isSafeInteger(id) || id <= 0 || !title) { continue; }
      const value = String(id);
      const option = options.get(value);
      if (option) { option.text = title; }
      else {
        const option = new Option(title, value);
        select.add(option);
        options.set(value, option);
      }
    }
  }

  /** Показывает заглушки для выбранного вида откликов. */
  #renderLoading(): void {
    const board = this.#view === 'board';
    const compactBoard = board && this.#compact.matches;
    this.#content.innerHTML = resultsTemplate({
      isLoading: true,
      hasResults: true,
      board,
      compactBoard,
      table: this.#view === 'table',
      columns: compactBoard ? STAGES.slice(0, 1) : STAGES,
      skeletons: Array.from({ length: SKELETON_COUNT }),
    });
  }

  /**
   * Применяет фильтры и запускает поиск после паузы ввода.
   * @param immediately Не ждать паузу при отправке формы.
   */
  #applyFilters(immediately = false): void {
    const query = this.#input.value.trim();
    const filters = new FormData(this.#search);
    const vacancy = Number(filters.get('vacancy'));
    const days = Number(filters.get('days'));
    const queryChanged = query !== this.#query;

    if (queryChanged || vacancy !== this.#vacancy || days !== this.#days) {
      if (vacancy !== this.#vacancy) {
        const url = new URL(location.href);
        if (vacancy) { url.searchParams.set('vacancy', String(vacancy)); }
        else { url.searchParams.delete('vacancy'); }
        history.replaceState(history.state, '', url);
      }
      this.#query = query;
      this.#vacancy = vacancy;
      this.#days = days;
      this.#cancelSearch();
      this.#more.update(false);
      if (immediately || !queryChanged || !query) { void this.#load(); }
      else {
        this.#setLoading('Поиск откликов');
        this.#searchTimer = window.setTimeout(() => { void this.#load(); }, SEARCH_DELAY);
      }
    } else if (immediately && this.#searchTimer !== undefined) {
      void this.#load();
    }
  }

  /** Отменяет отложенный и выполняющийся запросы поиска. */
  #cancelSearch(): void {
    window.clearTimeout(this.#searchTimer);
    this.#searchTimer = undefined;
    this.#searchRequest?.abort();
    this.#searchRequest = undefined;
  }

  /**
   * Объявляет состояние загрузки списка.
   * @param message Сообщение для скринридера.
   * @param lock Сделать старую выдачу неактивной на время запроса с новыми фильтрами.
   */
  #setLoading(message = '', lock = true): void {
    this.#content.ariaBusy = String(Boolean(message));
    this.#content.inert = Boolean(message) && lock;
    this.#loadingStatus.textContent = message;
  }

  /** Рисует загруженные отклики или пустое состояние. */
  #renderList(): void {
    if (this.#searchError) {
      this.#content.innerHTML = resultsTemplate({ error: this.#searchError });
      return;
    }
    const found = this.#results.items;
    const board = this.#view === 'board';
    const compactBoard = board && this.#compact.matches;
    const format = this.#view === 'cards' ? cardDateFormat : dateFormat;
    const applicants = found.map((applicant) => {
      const date = new Date(applicant.applied_at);

      return {
        id: applicant.application_id,
        name: `${applicant.first_name} ${applicant.last_name}`.trim(),
        initials: [applicant.first_name, applicant.last_name]
          .map((word) => word.trim().charAt(0).toUpperCase())
          .join(''),
        status: applicationStatuses[applicant.status] ?? { type: 'unknown', label: 'Неизвестный статус' },
        date: Number.isNaN(date.getTime()) ? '' : format.format(date),
        vacancy: applicant.vacancy_title,
        resume: applicant.resume_title,
        resumeId: applicant.resume_id,
        avatarUrl: applicant.avatar_url,
        coverLetter: applicant.cover_letter?.trim() ? applicant.cover_letter : null,
      };
    });
    const stages = [...STAGES];
    if (applicants.some((item) => item.status.type === 'unknown')) { stages.push({ type: 'unknown', title: 'Другой статус' }); }
    const columns = board ? stages.map((stage) => {
      const cards = applicants.filter((item) => item.status.type === stage.type);
      return { ...stage, count: cards.length, cards };
    }) : [];
    const activeColumn = compactBoard
      ? columns.find(({ type }) => type === this.#boardStage) ?? columns.find(({ count }) => count > 0)
      : undefined;
    this.#content.innerHTML = resultsTemplate({
      applicants, total: this.#results.total ?? found.length, hasResults: applicants.length > 0,
      board, compactBoard, table: this.#view === 'table',
      boardHasMore: board && Boolean(this.#results.nextCursor),
      columns: activeColumn ? [activeColumn] : columns,
      boardStages: activeColumn
        ? columns.map(({ type, title, count }) => ({ type, title, count, selected: type === activeColumn.type }))
        : [],
      hasQuery: Boolean(this.#query || this.#vacancy || this.#days),
    });
    mountCardImages(this.#content);
  }
}
