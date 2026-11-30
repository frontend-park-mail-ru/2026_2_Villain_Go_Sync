import { openApplicantPreview } from '../components/ApplicantPreview';
import { applicationStatuses } from '../components/application-status';
import { mountCardImages } from '../components/profile-images';
import { getEmployerApplicants, type Applicant } from '../api';
import { renderPagination } from '../components/pagination';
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

/**
 * Страница «Отклики»: отклики на все вакансии вошедшего работодателя.
 */
export default class ApplicantsPage implements Page {
  #abortController = new AbortController();
  #applicants: Applicant[] | null = null;
  #searchResults: Applicant[] | null = null;
  #searchError = '';
  #searchRequest?: AbortController;
  #searchTimer?: number;
  #query = '';
  #vacancy = 0;
  #days = 0;
  #compact = window.matchMedia('(max-width: 768px), (hover: none) and (pointer: coarse)');
  #selectedView?: string;
  #boardStage = '';
  #page = 1;
  #search!: HTMLFormElement;
  #input!: HTMLInputElement;
  #content!: HTMLElement;
  #loadingStatus!: HTMLElement;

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
      if (this.#applicants) { this.#renderList(); }
      else if (this.#content.ariaBusy === 'true') { this.#renderLoading(); }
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
      const applicant = (this.#searchResults ?? this.#applicants)?.find((item) => item.application_id === id);
      if (!applicant) { return; }
      const date = new Date(applicant.applied_at);
      openApplicantPreview(container, applicant, {
        date: Number.isNaN(date.getTime()) ? '' : dateFormat.format(date),
        actionTitle: chooseStage ? 'Изменить этап отклика' : undefined,
        chooseStage,
      }, this.#abortController.signal, () => this.#refreshStatus(applicant), nextStage);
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
      const page = target.closest<HTMLElement>('[data-page]')?.dataset.page;
      const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;

      const preview = target.closest<HTMLElement>('[data-preview]');
      if (preview) {
        openPreview(Number(preview.dataset.preview), undefined, preview.hasAttribute('data-change-stage'));
      } else if (page) {
        this.#page = Number(page);
        this.#renderList();
        window.scrollTo(0, 0);
      } else if (action === 'reset') {
        this.#search.reset();
      } else if (action === 'retry') {
        if (this.#query || this.#vacancy || this.#days) { void this.#loadSearch(); }
        else { void this.#load(); }
      }
    });

    this.#load();
  }

  /**
   * Вызывается при уходе со страницы: отменяет загрузку.
   */
  destroy(): void {
    this.#abortController.abort();
    this.#cancelSearch();
  }

  /**
   * Загружает общий список откликов работодателя.
   */
  async #load(): Promise<void> {
    const { signal } = this.#abortController;

    this.#applicants = null;
    this.#search.inert = true;
    this.#search.hidden = false;
    this.#setLoading('Загрузка откликов');
    this.#renderLoading();

    try {
      this.#applicants = (await getEmployerApplicants({ signal }))
        .sort((a, b) => new Date(b.applied_at).getTime() - new Date(a.applied_at).getTime());
    } catch (error) {
      if (!signal.aborted) {
        this.#search.hidden = true;
        this.#content.innerHTML = resultsTemplate({ error: (error as Error).message });
      }

      return;
    } finally {
      this.#search.inert = false;
      this.#setLoading();
    }

    if (signal.aborted) { return; }

    const select = this.#search.elements.namedItem('vacancy') as HTMLSelectElement;
    const vacancies = new Map(this.#applicants.map((item) => [item.vacancy_id, item.vacancy_title]));
    const initialVacancy = Number(new URLSearchParams(location.search).get('vacancy'));
    if (Number.isSafeInteger(initialVacancy) && initialVacancy > 0 && !vacancies.has(initialVacancy)) {
      vacancies.set(initialVacancy, 'Выбранная вакансия');
    }
    select.options.length = 1;
    for (const [id, title] of vacancies) { select.add(new Option(title, String(id))); }
    if (vacancies.has(initialVacancy)) {
      select.value = String(initialVacancy);
      this.#applyFilters(true);
    } else { this.#renderList(); }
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
    this.#page = 1;

    if (queryChanged || vacancy !== this.#vacancy || days !== this.#days) {
      this.#query = query;
      this.#vacancy = vacancy;
      this.#days = days;
      this.#cancelSearch();
      this.#searchError = '';
      if (query || vacancy || days) {
        if (immediately || !queryChanged || !query) { void this.#loadSearch(); }
        else {
          this.#setLoading('Поиск откликов');
          this.#searchTimer = window.setTimeout(() => { void this.#loadSearch(); }, SEARCH_DELAY);
        }
        return;
      }
      this.#searchResults = null;
      this.#setLoading();
    }
    if (immediately && this.#searchTimer !== undefined) {
      void this.#loadSearch();
    } else if (!this.#searchRequest && this.#searchTimer === undefined) {
      this.#renderList();
    }
  }

  /** Отменяет отложенный и выполняющийся запросы поиска. */
  #cancelSearch(): void {
    window.clearTimeout(this.#searchTimer);
    this.#searchTimer = undefined;
    this.#searchRequest?.abort();
    this.#searchRequest = undefined;
  }

  /** Загружает найденные сервером отклики для текущего запроса и вакансии. */
  async #loadSearch(): Promise<void> {
    this.#cancelSearch();
    this.#searchRequest = new AbortController();
    const { signal } = this.#searchRequest;
    this.#searchError = '';
    this.#setLoading('Поиск откликов');
    try {
      const now = Date.now();
      const appliedFrom = this.#days ? new Date(now - (this.#days - 1) * DAY_MS).toISOString().slice(0, 10) : undefined;
      const appliedTo = this.#days ? new Date(now).toISOString().slice(0, 10) : undefined;
      const results = await getEmployerApplicants({ signal, query: this.#query, vacancyId: this.#vacancy, appliedFrom, appliedTo });
      if (signal.aborted) { return; }
      this.#searchResults = appliedFrom && appliedTo ? results.filter((applicant) =>
        applicant.status_history !== undefined ||
        (Date.parse(applicant.applied_at) >= Date.parse(appliedFrom) && Date.parse(applicant.applied_at) < Date.parse(appliedTo) + DAY_MS),
      ) : results;
      this.#page = 1;
    } catch (error) {
      if (!signal.aborted) { this.#searchError = (error as Error).message || 'Ошибка поиска'; }
    } finally {
      if (!signal.aborted) {
        this.#searchRequest = undefined;
        this.#renderList();
        this.#setLoading();
      }
    }
  }

  /**
   * Объявляет состояние загрузки списка.
   * @param message Сообщение для скринридера.
   */
  #setLoading(message = ''): void {
    this.#content.ariaBusy = String(Boolean(message));
    this.#content.inert = Boolean(message);
    this.#loadingStatus.textContent = message;
  }

  /**
   * Отражает сохранённый этап в общем списке и поисковой выдаче.
   * @param applicant Отклик с новым этапом.
   */
  #refreshStatus(applicant: Applicant): void {
    for (const items of [this.#applicants, this.#searchResults]) {
      const item = items?.find(({ application_id }) => application_id === applicant.application_id);
      if (item && item !== applicant) { Object.assign(item, applicant); }
    }
    if (this.#searchRequest) { void this.#loadSearch(); }
    this.#renderList();
  }

  /**
   * Рисует текущую страницу откликов, подходящих под запрос, или пустое состояние.
   */
  #renderList(): void {
    if (this.#searchError) {
      this.#content.innerHTML = resultsTemplate({ error: this.#searchError });
      return;
    }
    const found = (this.#searchResults ?? this.#applicants ?? []).filter(
      (applicant) => !this.#vacancy || applicant.vacancy_id === this.#vacancy,
    );
    const pageCount = Math.ceil(found.length / PAGE_SIZE);

    this.#page = Math.min(this.#page, Math.max(pageCount, 1));

    this.#search.hidden = false;

    const board = this.#view === 'board';
    const compactBoard = board && this.#compact.matches;
    const records = board ? found : found.slice((this.#page - 1) * PAGE_SIZE, this.#page * PAGE_SIZE);
    const applicants = records.map((applicant) => {
      const date = new Date(applicant.applied_at);

      return {
        id: applicant.application_id,
        name: `${applicant.first_name} ${applicant.last_name}`.trim(),
        initials: [applicant.first_name, applicant.last_name]
          .map((word) => word.trim().charAt(0).toUpperCase())
          .join(''),
        status: applicationStatuses[applicant.status] ?? { type: 'unknown', label: 'Неизвестный статус' },
        date: Number.isNaN(date.getTime()) ? '' : dateFormat.format(date),
        vacancy: applicant.vacancy_title,
        resume: applicant.resume_title,
        resumeId: applicant.resume_id,
        avatarUrl: applicant.avatar_url,
        coverLetter: applicant.cover_letter,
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
      applicants, total: found.length, hasResults: applicants.length > 0,
      board, compactBoard, table: this.#view === 'table',
      columns: activeColumn ? [activeColumn] : columns,
      boardStages: activeColumn
        ? columns.map(({ type, title, count }) => ({ type, title, count, selected: type === activeColumn.type }))
        : [],
      hasQuery: Boolean(this.#query || this.#vacancy || this.#days),
      pagination: board ? '' : renderPagination(this.#page, pageCount),
    });
    mountCardImages(this.#content);
  }
}
