import { getMyApplications, getVacancy, type SeekerApplication, type SeekerApplicationGroup } from '../api';
import { applicationDate } from '../components/application-status';
import { getCompanyInitial, mountCardImages } from '../components/profile-images';
import type { Page } from '../router';
import { seekerApplicationStatus } from './my-application-view';
import template from './MyApplicationsPage.hbs';
import resultsTemplate from './MyApplicationsResults.hbs';

const plural = new Intl.PluralRules('ru');
const countLabels = { one: 'отклик', few: 'отклика', many: 'откликов', other: 'откликов', zero: 'откликов', two: 'отклика' };
const completedStatuses = new Set(['offer', 'rejected', 'accepted']);
const SEARCH_DELAY = 250;

/** Список откликов текущего соискателя. */
export default class MyApplicationsPage implements Page {
  #abortController = new AbortController();
  #request?: AbortController;
  #searchTimer?: number;
  #companyLogos = new Map<number, string>();
  #content!: HTMLElement;
  #filters!: HTMLElement;
  #search!: HTMLInputElement;
  #description!: HTMLElement;
  #filter: SeekerApplicationGroup = 'all';

  /** @param container Контейнер страницы. */
  render(container: HTMLElement): void {
    container.innerHTML = template();
    this.#content = container.querySelector<HTMLElement>('[data-application-results]')!;
    this.#filters = container.querySelector<HTMLElement>('[data-application-filters]')!;
    this.#search = this.#filters.querySelector<HTMLInputElement>('input')!;
    this.#description = container.querySelector<HTMLElement>('[data-application-description]')!;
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
    window.clearTimeout(this.#searchTimer);
  }

  /**
   * Отменяет устаревшую выдачу и планирует запрос по текущим фильтрам.
   * @param delay Пауза перед запросом при вводе текста.
   */
  #scheduleLoad(delay = 0): void {
    this.#request?.abort();
    window.clearTimeout(this.#searchTimer);
    if (delay) { this.#searchTimer = window.setTimeout(() => { void this.#load(); }, delay); }
    else { void this.#load(); }
  }

  /** Запрашивает отклики с текущим поиском и группой статусов. */
  async #load(): Promise<void> {
    this.#request = new AbortController();
    const { signal } = this.#request;
    const query = this.#search.value.trim();
    const statusGroup = this.#filter;
    const filtered = Boolean(query) || statusGroup !== 'all';
    this.#filters.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.filter === statusGroup));
    });
    this.#content.innerHTML = resultsTemplate({ loading: true });
    try {
      const applications = await getMyApplications(signal, { query, statusGroup });
      if (signal.aborted) { return; }
      const lowerQuery = query.toLocaleLowerCase('ru');
      const results = applications.filter((item) => {
        if (!Number.isSafeInteger(item.id) || item.id <= 0) { return false; }
        if (!filtered || item.status_history !== undefined) { return true; }
        const completed = completedStatuses.has(item.status);
        if (statusGroup !== 'all' && completed !== (statusGroup === 'completed')) { return false; }
        return !lowerQuery || [item.vacancy_title, item.company_name].some((label) => label?.toLocaleLowerCase('ru').includes(lowerQuery));
      })
        .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || b.id - a.id);
      this.#renderResults(results, filtered);
      this.#observeCompanyLogos(signal);
    } catch {
      if (!signal.aborted) { this.#content.innerHTML = resultsTemplate({ error: true }); }
    }
  }

  /**
   * Загружает логотипы только у карточек, к которым прокрутил пользователь.
   * @param signal Сигнал отмены при смене фильтров или уходе со страницы.
   */
  #observeCompanyLogos(signal: AbortSignal): void {
    const requested = new Set<number>();
    const observer = new IntersectionObserver((entries) => {
      if (signal.aborted) { return; }
      const ids: number[] = [];
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) { continue; }
        observer.unobserve(target);
        const id = Number((target as HTMLElement).dataset.vacancyLogo);
        if (requested.has(id)) { continue; }
        requested.add(id);
        ids.push(id);
      }
      if (ids.length) { void this.#loadCompanyLogos(ids, signal); }
    }, { rootMargin: '120px' });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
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

  /**
   * Показывает результаты и сохраняет доступ к фильтрам при пустой выдаче.
   * @param applications Отклики, которые нужно показать.
   * @param filtered Применены ли поиск или группа статусов.
   */
  #renderResults(applications: SeekerApplication[], filtered: boolean): void {
    const count = applications.length;
    const empty = !filtered && count === 0;
    this.#filters.hidden = empty;
    this.#description.textContent = empty
      ? 'Здесь будут храниться отклики и изменения их статусов.'
      : 'Отслеживайте этапы рассмотрения заявок в одном месте.';
    this.#content.innerHTML = resultsTemplate({
      empty,
      countLabel: `${count} ${countLabels[plural.select(count)]}`,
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
