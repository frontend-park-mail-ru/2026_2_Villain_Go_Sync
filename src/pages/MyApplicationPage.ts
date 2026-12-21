import { getMyApplication, getVacancy, type SeekerApplication } from '../api';
import { applicationDate, applicationHistory, rejectionReasonLabel } from '../components/application-status';
import { workLabel } from '../components/work-options';
import { confirmApplicationView } from '../components/Notifications';
import type { Page, PageProps } from '../router';
import { seekerApplicationStatus } from './my-application-view';
import template from './MyApplicationPage.hbs';

const eventDescriptions: Record<string, string> = {
  created: 'Работодатель получил ваше резюме',
  pending: 'Работодатель получил ваше резюме',
  reviewing: 'Ваш отклик перешёл на этап «Рассмотрение»',
  interview: 'Работодатель перевёл ваш отклик на этап собеседования',
  offer: 'Работодатель сделал предложение. Свяжитесь с ним для обсуждения условий',
  rejected: 'Работодатель отклонил отклик',
};

/** Данные отдельного отклика текущего соискателя. */
export default class MyApplicationPage implements Page {
  #id: number;
  #abortController = new AbortController();
  #container!: HTMLElement;

  /**
   * @param props Параметры маршрута.
   * @param props.params Идентификатор отклика.
   */
  constructor({ params }: PageProps) {
    this.#id = /^[1-9]\d*$/.test(params.id) ? Number(params.id) : NaN;
  }

  /** @param container Контейнер страницы. */
  render(container: HTMLElement): void {
    this.#container = container;
    container.addEventListener('click', (event) => {
      if ((event.target as Element).closest('[data-application-retry]')) { void this.#load(); }
    }, { signal: this.#abortController.signal });
    void this.#load();
  }

  /** Отменяет загрузку при переходе на другую страницу. */
  destroy(): void { this.#abortController.abort(); }

  /** Находит отклик по идентификатору в выдаче текущего соискателя. */
  async #load(): Promise<void> {
    const { signal } = this.#abortController;
    if (!Number.isSafeInteger(this.#id)) {
      this.#container.innerHTML = template({ notFound: true });
      return;
    }
    this.#container.innerHTML = template({ skeletons: Array.from({ length: 3 }) });
    try {
      const application = await getMyApplication(this.#id, signal);
      if (signal.aborted) { return; }
      if (!application) {
        this.#container.innerHTML = template({ notFound: true });
        return;
      }
      this.#renderApplication(application);
      void confirmApplicationView(application.id, application.status_changed_at, signal);
      if (application.vacancy_version > 0) { void this.#loadVacancyDetails(application); }
    } catch {
      if (!signal.aborted) { this.#container.innerHTML = template({ error: true }); }
    }
  }

  /**
   * Показывает условия вакансии, если её версия совпадает с версией на момент отклика.
   * @param application Отклик соискателя.
   */
  async #loadVacancyDetails(application: SeekerApplication): Promise<void> {
    const { signal } = this.#abortController;
    try {
      const vacancy = await getVacancy(application.vacancy_id, { signal });
      if (signal.aborted || vacancy.version !== application.vacancy_version) { return; }
      const summary = this.#container.querySelector<HTMLElement>('[data-application-company]')!;
      summary.textContent = [application.company_name, vacancy.city, workLabel('work_format', vacancy.work_format)]
        .filter(Boolean).join(' · ');
    } catch { /* Отклик доступен и без актуальной карточки вакансии. */ }
  }

  /**
   * Рисует текущий этап и историю отклика.
   * @param application Отклик соискателя.
   */
  #renderApplication(application: SeekerApplication): void {
    const status = seekerApplicationStatus(application.status);
    const history = applicationHistory(application, application.created_at).map((event) => ({
      ...event,
      title: seekerApplicationStatus(event.code).event ?? event.title,
      description: Object.hasOwn(eventDescriptions, event.code) ? eventDescriptions[event.code] : '',
    }));
    this.#container.innerHTML = template({
      application, status, history,
      partialHistory: !application.status_history?.length && history.length > 1,
      sent: applicationDate(application.created_at),
      updated: applicationDate(application.status_changed_at),
      reason: application.status === 'rejected' ? rejectionReasonLabel(application.reason_code) : '',
    });
  }
}
