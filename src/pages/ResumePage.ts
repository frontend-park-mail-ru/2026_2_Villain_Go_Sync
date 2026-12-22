import { experienceRecords, experienceSummary } from '../components/career-view';
import { educationRecords } from '../components/profile-sections';
import { recordText, conditions, workLabel } from '../components/work-options';
import { ApiError, deleteResume, getResume, getResumePdf, type Resume } from '../api';
import { authPath } from '../auth-flow';
import { confirmAction } from '../components/Modal';
import { showToast } from '../components/toast';
import type { Page, PageProps } from '../router';
import type Router from '../router';
import { getCurrentUser } from '../session';
import template from './ResumePage.hbs';

const SKELETON_SECTIONS = 3;

/**
 * Страница одного резюме: владельцу доступны редактирование и удаление.
 */
export default class ResumePage implements Page {
  #router: Router;
  #id: number;
  #abortController = new AbortController();
  #container!: HTMLElement;
  #isDeleting = false;

  /**
   * @param props Параметры страницы.
   * @param props.router Роутер для перехода после удаления.
   * @param props.params Параметры пути; `id` — идентификатор резюме.
   */
  constructor({ router, params }: PageProps) {
    this.#router = router;
    this.#id = Number(params.id);
  }

  /**
   * Рисует страницу в контейнер и загружает резюме.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    this.#container = container;

    // Контейнер общий для всех страниц, поэтому обработчик снимается в destroy через signal.
    container.addEventListener(
      'click',
      (event) => {
        const button = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
        const action = button?.dataset.action;

        if (action === 'retry') {
          this.#load();
        } else if (action === 'delete') {
          this.#confirmDelete();
        } else if (action === 'download-pdf' && button) {
          void this.#downloadPdf(button);
        }
      },
      { signal: this.#abortController.signal },
    );

    this.#load();
  }

  /**
   * Вызывается при уходе со страницы: отменяет загрузку.
   */
  destroy(): void {
    this.#abortController.abort();
  }

  /**
   * Загружает резюме и показывает его.
   */
  async #load(): Promise<void> {
    const { signal } = this.#abortController;

    this.#container.innerHTML = template({
      isLoading: true,
      skeletonSections: Array.from({ length: SKELETON_SECTIONS }),
    });

    if (!Number.isInteger(this.#id) || this.#id <= 0) {
      this.#renderNotFound();
      return;
    }

    let resume: Resume;

    try {
      resume = await getResume(this.#id, { signal });
    } catch (error) {
      if (signal.aborted) {
        return;
      }

      if (error instanceof ApiError && error.status === 401) {
        this.#container.innerHTML = template({ error: {
          title: 'Войдите, чтобы открыть резюме',
          text: 'После входа вы вернётесь к этому резюме',
          loginPath: authPath('/login', `/resumes/${this.#id}`),
        } });
      } else if (error instanceof ApiError && error.status === 404) {
        this.#renderNotFound();
      } else {
        this.#container.innerHTML = template({
          error: { title: 'Не удалось загрузить резюме', text: (error as Error).message, canRetry: true },
        });
      }

      return;
    }

    const user = getCurrentUser();
    const salary = typeof resume.salary_from === 'number' ? 'от ' + resume.salary_from.toLocaleString('ru-RU') + ' ₽' : '';
    const preferences = [
      { label: 'Должность', value: resume.target_position },
      { label: 'Город поиска', value: resume.city },
      { label: 'Формат работы', value: workLabel('work_format', resume.work_format) },
      { label: 'Тип занятости', value: workLabel('employment_type', resume.employment_type) },
      { label: 'График', value: workLabel('work_schedule', resume.work_schedule) },
      { label: 'Зарплата', value: salary },
    ].filter(({ value }) => value);
    const sections = [
      { title: 'О себе', text: resume.description },
      { title: 'Опыт работы', text: resume.experience, records: experienceRecords(resume.experience_items) },
      { title: 'Образование', text: resume.education, records: educationRecords(resume.education_items) },
      { title: 'Навыки и языки', text: [resume.skills?.map((skill) => skill.name).join(' · '), resume.languages].filter(Boolean).join('\n') },
      { title: 'Портфолио и проекты', text: [resume.portfolio_url, recordText(resume.projects)].filter(Boolean).join('\n') },
    ].filter(({ text, records }) => text?.trim() || records?.length);

    const isOwner = user?.role === 'seeker' && user.id === resume.seeker_id;
    this.#container.innerHTML = template({
      resume,
      sections, salary, preferences,
      meta: [conditions(resume), experienceSummary(resume.experience_items)].filter(Boolean).join(' · '),
      showSeekerProfile: user?.role === 'employer' && Number.isSafeInteger(resume.seeker_id) && resume.seeker_id > 0,
      isOwner,
      canDownload: isOwner || user?.role === 'employer',
    });
  }

  /**
   * Скачивает файл, не уводя пользователя со страницы при ошибке API.
   * @param button Кнопка скачивания.
   */
  async #downloadPdf(button: HTMLButtonElement): Promise<void> {
    const { signal } = this.#abortController;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Готовим PDF…';
    try {
      const file = await getResumePdf(this.#id, signal);
      if (signal.aborted) { return; }

      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = `resume-${this.#id}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) {
      if (!signal.aborted) {
        showToast(`Не удалось скачать резюме. ${(error as Error).message}`, 'error');
      }
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }

  /**
   * Показывает, что такого резюме нет.
   */
  #renderNotFound(): void {
    this.#container.innerHTML = template({
      error: { title: 'Резюме не найдено', text: 'Возможно, его удалили или ссылка устарела' },
    });
  }

  /**
   * Спрашивает подтверждение, удаляет резюме и возвращает к списку резюме.
   */
  async #confirmDelete(): Promise<void> {
    if (this.#isDeleting) {
      return;
    }

    const isConfirmed = await confirmAction({
      title: 'Удалить резюме?',
      text: 'Восстановить его после удаления не получится',
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
    });

    if (!isConfirmed || this.#abortController.signal.aborted) {
      return;
    }

    this.#isDeleting = true;

    try {
      await deleteResume(this.#id);
    } catch (error) {
      if (!this.#abortController.signal.aborted) { showToast((error as Error).message, 'error'); }
      return;
    } finally {
      this.#isDeleting = false;
    }

    if (this.#abortController.signal.aborted) { return; }
    showToast('Резюме удалено');
    this.#router.navigate('/resumes');
  }
}
