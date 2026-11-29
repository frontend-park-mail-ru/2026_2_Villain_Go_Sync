import { getMyApplications, getVacancy, type SeekerApplication } from '../api';
import { workLabel } from '../components/work-options';
import type { Page, PageProps } from '../router';
import { applicationDate, seekerApplicationStatus } from './my-application-view';
import template from './MyApplicationPage.hbs';

const rejectionReasons: Record<string, string> = {
  insufficient_experience: 'Недостаточный опыт',
  skills_mismatch: 'Не подходят профессиональные навыки',
  salary_mismatch: 'Зарплатные ожидания',
  work_format_mismatch: 'Формат работы',
  location_mismatch: 'Местоположение',
  candidate_declined: 'Отказ кандидата',
  other: 'Другая причина',
};

const eventDescriptions: Record<string, string> = {
  reviewing: 'Ваш отклик перешёл на этап «Рассмотрение».',
  interview: 'Работодатель перевёл ваш отклик на этап собеседования.',
  offer: 'Работодатель сделал предложение. Свяжитесь с ним для обсуждения условий.',
  rejected: 'Работодатель отклонил отклик.',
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
    this.#container.innerHTML = template({ loading: true });
    try {
      const applications = await getMyApplications(signal);
      if (signal.aborted) { return; }
      const application = applications.find(({ id }) => id === this.#id);
      if (!application) {
        this.#container.innerHTML = template({ notFound: true });
        return;
      }
      this.#renderApplication(application);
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
   * Рисует дату отклика и последнее известное изменение статуса.
   * @param application Отклик соискателя.
   */
  #renderApplication(application: SeekerApplication): void {
    const status = seekerApplicationStatus(application.status);
    const reason = application.reason_code ?? '';
    const changed = applicationDate(application.status_changed_at, true);
    this.#container.innerHTML = template({
      application,
      status,
      statusDescription: Object.hasOwn(eventDescriptions, application.status) ? eventDescriptions[application.status] : '',
      sent: applicationDate(application.created_at),
      sentAt: applicationDate(application.created_at, true),
      updated: applicationDate(application.status_changed_at),
      changed,
      reason: application.status === 'rejected' && Object.hasOwn(rejectionReasons, reason) ? rejectionReasons[reason] : '',
    });
  }
}
