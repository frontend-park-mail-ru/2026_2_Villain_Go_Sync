import { getMyApplications, getVacancy, type SeekerApplication } from '../api';
import { getCompanyInitial, mountCardImages } from '../components/profile-images';
import type { Page } from '../router';
import { applicationDate, seekerApplicationStatus } from './my-application-view';
import template from './MyApplicationsPage.hbs';
import resultsTemplate from './MyApplicationsResults.hbs';

const plural = new Intl.PluralRules('ru');
const countLabels = { one: 'отклик', few: 'отклика', many: 'откликов', other: 'откликов', zero: 'откликов', two: 'отклика' };
const completedStatuses = new Set(['offer', 'rejected', 'accepted']);

/** Список откликов текущего соискателя. */
export default class MyApplicationsPage implements Page {
  #abortController = new AbortController();
  #applications: SeekerApplication[] = [];
  #companyLogos = new Map<number, string>();
  #content!: HTMLElement;
  #filters!: HTMLElement;
  #search!: HTMLInputElement;
  #description!: HTMLElement;
  #filter = 'all';

  /** @param container Контейнер страницы. */
  render(container: HTMLElement): void {
    container.innerHTML = template();
    this.#content = container.querySelector<HTMLElement>('[data-application-results]')!;
    this.#filters = container.querySelector<HTMLElement>('[data-application-filters]')!;
    this.#search = this.#filters.querySelector<HTMLInputElement>('input')!;
    this.#description = container.querySelector<HTMLElement>('[data-application-description]')!;
    const { signal } = this.#abortController;
    this.#search.addEventListener('input', () => this.#renderResults(), { signal });
    this.#filters.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-filter]');
      if (!button) { return; }
      this.#filter = button.dataset.filter!;
      this.#renderResults();
    }, { signal });
    this.#content.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-action]');
      if (button?.dataset.action === 'retry') { void this.#load(); }
      if (button?.dataset.action === 'reset') {
        this.#search.value = '';
        this.#filter = 'all';
        this.#renderResults();
        this.#search.focus();
      }
    }, { signal });
    void this.#load();
  }

  /** Отменяет загрузку и обработчики при уходе со страницы. */
  destroy(): void { this.#abortController.abort(); }

  /** Загружает отклики для поиска и фильтрации по всей выдаче. */
  async #load(): Promise<void> {
    const { signal } = this.#abortController;
    this.#content.innerHTML = resultsTemplate({ loading: true });
    try {
      const applications = await getMyApplications(signal);
      if (signal.aborted) { return; }
      this.#applications = applications.filter(({ id }) => Number.isSafeInteger(id) && id > 0)
        .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || b.id - a.id);
      this.#renderResults();
      void this.#loadCompanyLogos();
    } catch {
      if (!signal.aborted) { this.#content.innerHTML = resultsTemplate({ error: true }); }
    }
  }

  /** Загружает логотипы из карточек вакансий и обновляет их без перерисовки списка. */
  async #loadCompanyLogos(): Promise<void> {
    const { signal } = this.#abortController;
    const vacancyIds = new Set(this.#applications.map(({ vacancy_id }) => vacancy_id)
      .filter((id) => Number.isSafeInteger(id) && id > 0));
    await Promise.all([...vacancyIds].map(async (id) => {
      const vacancy = await getVacancy(id, { signal }).catch(() => null);
      if (!signal.aborted && vacancy?.logo_url) { this.#companyLogos.set(id, vacancy.logo_url); }
    }));
    if (signal.aborted || !this.#companyLogos.size) { return; }

    for (const frame of this.#content.querySelectorAll<HTMLElement>('[data-vacancy-logo]')) {
      frame.dataset.imageUrl = this.#companyLogos.get(Number(frame.dataset.vacancyLogo)) ?? '';
    }
    mountCardImages(this.#content);
  }

  /** Применяет поиск и выбранный фильтр, сохраняя фокус на элементах управления. */
  #renderResults(): void {
    const query = this.#search.value.trim().toLocaleLowerCase('ru');
    const applications = this.#applications.filter((application) => {
      const completed = completedStatuses.has(application.status);
      if (this.#filter !== 'all' && completed !== (this.#filter === 'completed')) { return false; }
      return !query || [application.vacancy_title, application.company_name].some((label) => label?.toLocaleLowerCase('ru').includes(query));
    });
    const count = applications.length;
    this.#filters.hidden = this.#applications.length === 0;
    this.#description.textContent = this.#filters.hidden
      ? 'Здесь будут храниться отклики и изменения их статусов.'
      : 'Отслеживайте этапы рассмотрения заявок в одном месте.';
    this.#filters.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.filter === this.#filter));
    });
    this.#content.innerHTML = resultsTemplate({
      empty: this.#applications.length === 0,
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
