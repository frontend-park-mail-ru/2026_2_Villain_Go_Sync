import { bindFavoriteButtons } from '../components/FavoriteButton';
import { hasUnsavedNote } from '../components/FavoriteNote';
import { conditions, workLabel } from '../components/work-options';
import { getMyApplications, ApiError, deleteVacancy, getSeekerResumes, getVacancy, type Vacancy } from '../api';
import { openApplicationDialog } from '../components/ApplicationDialog';
import { setLoading } from '../components/form';
import { confirmAction } from '../components/Modal';
import { showToast } from '../components/toast';
import { formatVacancyDeadline, hasVacancyDeadlinePassed } from '../components/vacancy-deadline';
import { formatSalary } from '@hirenoon/format';
import type { Page, PageProps } from '../router';
import type Router from '../router';
import { getCurrentUser, isAuthorized } from '../session';
import { APPLICATIONS_DISABLED, currentRuntimeConfig, onRuntimeConfigChange } from '../runtime-config';
import template from './VacancyPage.hbs';

/**
 * Страница одной вакансии: для работодателя-владельца — с кнопками редактирования и удаления,
 * для остальных — с кнопкой отклика.
 */
export default class VacancyPage implements Page {
  hasUnsavedChanges = hasUnsavedNote;
  #router: Router;
  #id: number;
  #abortController = new AbortController();
  #container!: HTMLElement;
  #syncFavorites!: () => void;
  #isDeleting = false;
  #isApplying = false;
  #hasApplied = false;
  #checkingApplication = false;
  #deadline?: string | null;

  /**
   * @param props Параметры страницы.
   * @param props.router Роутер для перехода после удаления.
   * @param props.params Параметры пути; `id` — идентификатор вакансии.
   */
  constructor({ router, params }: PageProps) {
    this.#router = router;
    this.#id = Number(params.id);
  }

  /**
   * Рисует страницу в контейнер и загружает вакансию.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    this.#container = container;
    this.#syncFavorites = bindFavoriteButtons(container, this.#abortController.signal);

    // Контейнер общий для всех страниц, поэтому обработчик снимается в destroy через signal.
    container.addEventListener(
      'click',
      (event) => {
        const action = (event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;

        if (action === 'retry') {
          this.#load();
        } else if (action === 'delete') {
          this.#confirmDelete();
        } else if (action === 'apply') {
          this.#apply(event.target as Element);
        }
      },
      { signal: this.#abortController.signal },
    );
    onRuntimeConfigChange(() => this.#updateApplyButton(), this.#abortController.signal);

    this.#load();
  }

  /**
   * Вызывается при уходе со страницы: отменяет загрузку.
   */
  destroy(): void {
    this.#abortController.abort();
  }

  /**
   * Загружает вакансию и название компании и показывает их.
   */
  async #load(): Promise<void> {
    const { signal } = this.#abortController;

    this.#container.innerHTML = template({ isLoading: true });

    if (!Number.isInteger(this.#id) || this.#id <= 0) {
      this.#renderNotFound();
      return;
    }

    let vacancy: Vacancy;

    try {
      vacancy = await getVacancy(this.#id, { signal });
    } catch (error) {
      if (signal.aborted) {
        return;
      }

      if (error instanceof ApiError && error.status === 404) {
        this.#renderNotFound();
      } else {
        this.#container.innerHTML = template({
          error: { title: 'Не удалось загрузить вакансию', text: (error as Error).message, canRetry: true },
        });
      }

      return;
    }

    if (signal.aborted) {
      return;
    }

    this.#hasApplied = false;
    this.#deadline = vacancy.apply_until;
    const deadline = formatVacancyDeadline(this.#deadline);
    const deadlinePassed = hasVacancyDeadlinePassed(this.#deadline);
    const user = getCurrentUser();
    const isOwner = user?.id !== null && user?.id === vacancy.employer_id;
    this.#checkingApplication = user?.role === 'seeker' && !isOwner && !deadlinePassed;

    this.#container.innerHTML = template({
      vacancy, conditions: conditions(vacancy), level: workLabel('experience_level', vacancy.experience_level),
      categories: vacancy.categories?.map((name) => ({ name, href: `/?${new URLSearchParams({ category: name })}` })),
      company: vacancy.company_name,
      companyPath: Number.isSafeInteger(vacancy.employer_id) && vacancy.employer_id > 0 ? `/employers/${vacancy.employer_id}` : '',
      isOwner,
      // Гостя кнопка отклика ведёт на вход, работодателю отклик не нужен.
      isGuest: !isAuthorized(),
      deadlinePassed,
      deadline,
      hasConditions: Boolean(vacancy.offer || vacancy.work_hours || vacancy.office_address || deadline),
      loginPath: '/login?' + new URLSearchParams({ next: `/vacancies/${vacancy.id}` }),
      showActions: isOwner || user?.role !== 'employer',
      published: Number.isNaN(Date.parse(vacancy.created_at)) ? '' : new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' }).format(new Date(vacancy.created_at)),
      salary: formatSalary(vacancy.salary_from, vacancy.salary_to, vacancy.currency),
      hasSalary: (vacancy.salary_from !== null && vacancy.salary_from !== undefined) || (vacancy.salary_to !== null && vacancy.salary_to !== undefined),
    });
    this.#syncFavorites();
    this.#updateApplyButton();
    if (this.#checkingApplication) {
      try {
        const mine = await getMyApplications(signal);
        this.#hasApplied = mine.some((item) => item.vacancy_id === vacancy.id);
      } catch { /* API отклонит дубликат, даже если список временно недоступен. */ }
      finally {
        this.#checkingApplication = false;
        if (!signal.aborted) { this.#updateApplyButton(); }
      }
    }
  }

  /** Обновляет кнопку отклика и подсказку, не перерисовывая вакансию. */
  #updateApplyButton(): void {
    const button = this.#container.querySelector<HTMLButtonElement>('[data-action="apply"]');
    if (!button) { return; }
    const enabled = currentRuntimeConfig().applicationsEnabled;
    const deadlinePassed = hasVacancyDeadlinePassed(this.#deadline);
    button.disabled = this.#checkingApplication || this.#hasApplied || deadlinePassed || !enabled;
    button.dataset.label = this.#checkingApplication ? 'Проверяем отклик…'
      : this.#hasApplied ? 'Вы уже откликнулись' : deadlinePassed ? 'Приём откликов завершён' : 'Откликнуться';
    if (button.getAttribute('aria-busy') !== 'true') { button.textContent = button.dataset.label; }
    const notice = this.#container.querySelector<HTMLElement>('[data-applications-notice]')!;
    notice.hidden = enabled || this.#hasApplied || deadlinePassed;
    notice.textContent = notice.hidden ? '' : APPLICATIONS_DISABLED;
  }

  /**
   * Загружает резюме соискателя и открывает окно отклика.
   * @param target Элемент, по которому кликнули.
   */
  async #apply(target: Element): Promise<void> {
    const button = target.closest<HTMLButtonElement>('[data-action="apply"]')!;
    const userId = getCurrentUser()?.id ?? null;

    if (hasVacancyDeadlinePassed(this.#deadline)) {
      this.#updateApplyButton();
      return;
    }

    if (this.#isApplying || this.#checkingApplication || this.#hasApplied || !currentRuntimeConfig().applicationsEnabled) {
      return;
    }

    if (userId === null) {
      showToast('Не удалось узнать, кто вошёл в аккаунт', 'error');
      return;
    }

    this.#isApplying = true;
    setLoading(button, true);

    try {
      const resumes = await getSeekerResumes(userId, { signal: this.#abortController.signal });

      setLoading(button, false);
      if (this.#abortController.signal.aborted) { return; }
      if (hasVacancyDeadlinePassed(this.#deadline) || !currentRuntimeConfig().applicationsEnabled) { return; }
      if (await openApplicationDialog(this.#id, resumes, this.#abortController.signal)) {
        this.#hasApplied = true;
      }
    } catch (error) {
      if (!this.#abortController.signal.aborted) {
        showToast((error as Error).message, 'error');
      }
    } finally {
      this.#isApplying = false;
      setLoading(button, false);
      if (!this.#abortController.signal.aborted) { this.#updateApplyButton(); }
    }
  }

  /**
   * Показывает, что такой вакансии нет.
   */
  #renderNotFound(): void {
    this.#container.innerHTML = template({
      error: { title: 'Вакансия не найдена', text: 'Возможно, её удалили или ссылка устарела' },
    });
  }

  /**
   * Спрашивает подтверждение, удаляет вакансию и возвращает к списку вакансий работодателя.
   */
  async #confirmDelete(): Promise<void> {
    if (this.#isDeleting) {
      return;
    }

    const isConfirmed = await confirmAction({
      title: 'Удалить вакансию?',
      text: 'Восстановить её после удаления не получится',
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
    });

    if (!isConfirmed || this.#abortController.signal.aborted) {
      return;
    }

    this.#isDeleting = true;

    try {
      await deleteVacancy(this.#id);
    } catch (error) {
      if (!this.#abortController.signal.aborted) { showToast((error as Error).message, 'error'); }
      return;
    } finally {
      this.#isDeleting = false;
    }

    if (this.#abortController.signal.aborted) { return; }
    showToast('Вакансия удалена');
    this.#router.navigate('/my/vacancies');
  }
}
