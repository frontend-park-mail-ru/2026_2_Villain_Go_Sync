import { getMyApplicationsPage, getVacancy, type SeekerApplication, type SeekerApplicationGroup } from '../api';
import { applicationDate, formatApplicationCount } from '../components/application-status';
import { CursorResults } from '../components/CursorResults';
import { LoadMore } from '../components/LoadMore';
import { getCompanyInitial, mountCardImages } from '../components/profile-images';
import type { Page } from '../router';
import { getCurrentUser } from '../session';
import { seekerApplicationStatus } from './my-application-view';
import template from './MyApplicationsPage.hbs';
import resultsTemplate from './MyApplicationsResults.hbs';

const completedStatuses = new Set(['offer', 'rejected', 'accepted']);
const PAGE_SIZE = 12;
const SEARCH_DELAY = 250;

/** Список откликов текущего соискателя. */
export default class MyApplicationsPage implements Page {
  #abortController = new AbortController();
  #request?: AbortController;
  #results = new CursorResults<SeekerApplication>((application) => application.id);
  #loading = false;
  #searchTimer?: number;
  #companyLogos = new Map<number, string>();
  #requestedLogos = new Set<number>();
  #logoObserver?: IntersectionObserver;
  #content!: HTMLElement;
  #loadingStatus!: HTMLElement;
  #filters!: HTMLElement;
  #search!: HTMLInputElement;
  #description!: HTMLElement;
  #more!: LoadMore;
  #filter: SeekerApplicationGroup = 'all';

  /** @param container Контейнер страницы. */
  render(container: HTMLElement): void {
    container.innerHTML = template();
    this.#content = container.querySelector<HTMLElement>('[data-application-results]')!;
    this.#loadingStatus = container.querySelector<HTMLElement>('[data-application-loading]')!;
    this.#filters = container.querySelector<HTMLElement>('[data-application-filters]')!;
    this.#search = this.#filters.querySelector<HTMLInputElement>('input')!;
    const saved = history.state?.myApplications;
    if (saved && saved.userId === getCurrentUser()?.id) {
      this.#search.value = saved.query;
      this.#filter = saved.group;
    }
    this.#description = container.querySelector<HTMLElement>('[data-application-description]')!;
    this.#more = new LoadMore(container, () => { void this.#load(true); });
    const { signal } = this.#abortController;
    this.#search.addEventListener('input', () => this.#scheduleLoad(SEARCH_DELAY), { signal });
    this.#filters.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-filter]');
      const group = button?.dataset.filter;
      if (group !== 'all' && group !== 'in_progress' && group !== 'completed') { return; }
      if (group === this.#filter) { return; }
      this.#filter = group;
      this.#scheduleLoad();
    }, { signal });
    this.#content.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-action]');
      if (button?.dataset.action === 'retry') { this.#scheduleLoad(); }
      if (button?.dataset.action === 'reset') {
        this.#search.value = '';
        this.#filter = 'all';
        this.#scheduleLoad();
        this.#search.focus();
      }
    }, { signal });
    this.#scheduleLoad();
  }

  /** Отменяет загрузку и обработчики при уходе со страницы. */
  destroy(): void {
    this.#abortController.abort();
    this.#request?.abort();
    this.#logoObserver?.disconnect();
    window.clearTimeout(this.#searchTimer);
  }

  /**
   * Отменяет устаревшую выдачу и планирует запрос по текущим фильтрам.
   * @param delay Пауза перед запросом при вводе текста.
   */
  #scheduleLoad(delay = 0): void {
    history.replaceState({
      ...history.state,
      myApplications: { userId: getCurrentUser()?.id, query: this.#search.value, group: this.#filter },
    }, '');
    this.#request?.abort();
    this.#logoObserver?.disconnect();
    this.#more.update(false);
    window.clearTimeout(this.#searchTimer);
    this.#searchTimer = undefined;
    if (delay) { this.#searchTimer = window.setTimeout(() => { void this.#load(); }, delay); }
    else { void this.#load(); }
  }

  /** @param append Дозагрузить отклики с теми же фильтрами. */
  async #load(append = false): Promise<void> {
    const cursor = append ? this.#results.nextCursor : undefined;
    if (append && (!cursor || this.#loading || this.#searchTimer !== undefined)) { return; }
    this.#searchTimer = undefined;
    if (!append) {
      this.#request = new AbortController();
      this.#results.reset();
      this.#requestedLogos.clear();
      this.#setEmpty(false);
      this.#content.innerHTML = resultsTemplate({ skeletons: Array.from({ length: 6 }) });
    } else { this.#more.update(true, true); }
    const { signal } = this.#request!;
    this.#setLoading(true);
    const query = this.#search.value.trim();
    const statusGroup = this.#filter;
    const filtered = Boolean(query) || statusGroup !== 'all';
    this.#filters.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.filter === statusGroup));
    });
    try {
      const page = await getMyApplicationsPage({ query, statusGroup }, { limit: PAGE_SIZE, cursor, signal });
      if (signal.aborted) { return; }
      const lowerQuery = query.toLocaleLowerCase('ru');
      const results = page.items.filter((item) => {
        if (!Number.isSafeInteger(item.id) || item.id <= 0) { return false; }
        if (!filtered || item.status_history !== undefined) { return true; }
        const completed = completedStatuses.has(item.status);
        if (statusGroup !== 'all' && completed !== (statusGroup === 'completed')) { return false; }
        return !lowerQuery || [item.vacancy_title, item.company_name].some((label) => label?.toLocaleLowerCase('ru').includes(lowerQuery));
      });
      if (page.legacy) { results.sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || b.id - a.id); }
      const previousCount = this.#results.items.length;
      this.#results.append(page, results);
      this.#renderResults(this.#results.items, filtered);
      this.#observeCompanyLogos(signal);
      const available = Boolean(this.#results.nextCursor);
      if (append) {
        const links = this.#content.querySelectorAll<HTMLAnchorElement>('.my-applications__card-footer a');
        this.#more.complete(available, links[previousCount], links[links.length - 1]);
      } else { this.#more.update(available); }
    } catch {
      if (signal.aborted) { return; }
      if (append) { this.#more.update(true, false, true); }
      else { this.#content.innerHTML = resultsTemplate({ error: true }); }
    } finally {
      if (!signal.aborted) { this.#setLoading(false); }
    }
  }

  /** @param loading Выполняется ли запрос откликов. */
  #setLoading(loading: boolean): void {
    this.#loading = loading;
    this.#content.ariaBusy = String(loading);
    this.#loadingStatus.textContent = loading ? 'Загрузка откликов…' : '';
  }

  /**
   * Загружает логотипы только у карточек, к которым прокрутил пользователь.
   * @param signal Сигнал отмены при смене фильтров или уходе со страницы.
   */
  #observeCompanyLogos(signal: AbortSignal): void {
    this.#logoObserver?.disconnect();
    const observer = new IntersectionObserver((entries) => {
      if (signal.aborted) { return; }
      const ids: number[] = [];
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) { continue; }
        observer.unobserve(target);
        const id = Number((target as HTMLElement).dataset.vacancyLogo);
        if (this.#requestedLogos.has(id)) { continue; }
        this.#requestedLogos.add(id);
        ids.push(id);
      }
      if (ids.length) { void this.#loadCompanyLogos(ids, signal); }
    }, { rootMargin: '120px' });
    this.#logoObserver = observer;
    for (const frame of this.#content.querySelectorAll<HTMLElement>('[data-vacancy-logo]')) {
      const id = Number(frame.dataset.vacancyLogo);
      if (Number.isSafeInteger(id) && id > 0 && !this.#companyLogos.has(id)) { observer.observe(frame); }
    }
  }

  /**
   * Загружает адреса логотипов видимых карточек.
   * @param vacancyIds Идентификаторы вакансий.
   * @param signal Сигнал отмены при смене выдачи.
   */
  async #loadCompanyLogos(vacancyIds: number[], signal: AbortSignal): Promise<void> {
    await Promise.all(vacancyIds.map(async (id) => {
      const vacancy = await getVacancy(id, { signal }).catch(() => null);
      if (!signal.aborted) { this.#companyLogos.set(id, vacancy?.logo_url ?? ''); }
    }));
    if (signal.aborted || !this.#companyLogos.size) { return; }

    for (const frame of this.#content.querySelectorAll<HTMLElement>('[data-vacancy-logo]')) {
      frame.dataset.imageUrl = this.#companyLogos.get(Number(frame.dataset.vacancyLogo)) ?? '';
    }
    mountCardImages(this.#content);
  }

  /** @param empty Нет ни одного отклика без учёта фильтров. */
  #setEmpty(empty: boolean): void {
    this.#filters.hidden = empty;
    this.#description.textContent = empty
      ? 'Здесь будут храниться отклики и изменения их статусов'
      : 'Отслеживайте этапы рассмотрения заявок в одном месте';
  }

  /**
   * Показывает результаты и сохраняет доступ к фильтрам при пустой выдаче.
   * @param applications Отклики, которые нужно показать.
   * @param filtered Применены ли поиск или группа статусов.
   */
  #renderResults(applications: SeekerApplication[], filtered: boolean): void {
    const count = this.#results.total ?? applications.length;
    const empty = !filtered && applications.length === 0 && !this.#results.nextCursor;
    this.#setEmpty(empty);
    this.#content.innerHTML = resultsTemplate({
      empty,
      countLabel: formatApplicationCount(count),
      applications: applications.map((application) => ({
        ...application,
        companyInitial: getCompanyInitial(application.company_name),
        logoUrl: this.#companyLogos.get(application.vacancy_id),
        status: seekerApplicationStatus(application.status),
        sent: applicationDate(application.created_at),
        changed: applicationDate(application.status_changed_at),
      })),
    });
    mountCardImages(this.#content);
  }
}
