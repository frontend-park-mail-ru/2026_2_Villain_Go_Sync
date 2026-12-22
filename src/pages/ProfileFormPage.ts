import { mountEditorDetails, readEditorDetails, validateEditorDetails } from '../components/editor-details';
import { formatProfilePhone } from '../components/profile-phone';
import { mountFormSteps } from '../components/form-steps';
import { mountProfileImage, type ProfileImageEditor } from '../components/ProfileImage';
import { getCompanyInitial, getProfileInitials, notifyProfileAvatarChange } from '../components/profile-images';
import { isProfileForUser, profileReturnPath } from '../profile-required';
import {
  ApiError,
  getEmployer,
  getSeeker,
  saveEmployerProfile,
  saveSeekerProfile,
  type Employer,
  type Seeker,
} from '../api';
import { setFieldError, setLoading, updateTextFields } from '../components/form';
import { confirmAction } from '../components/Modal';
import { hideToast, showToast } from '../components/toast';
import type { Page, PageProps } from '../router';
import type Router from '../router';
import { getCurrentUser } from '../session';
import { getProfileFieldError, PROFILE_FIELD_LIMITS, normalizeWebsite } from '@hirenoon/validation';
import template from './ProfileFormPage.hbs';

const SKELETON_FIELDS = 3;

/**
 * Поля формы профиля; набор зависит от роли, поэтому все они необязательные.
 */
interface ProfileFormElements extends HTMLFormControlsCollection {
  /** Имя соискателя. */
  firstName?: HTMLInputElement;
  /** Фамилия соискателя. */
  lastName?: HTMLInputElement;
  /** Телефон соискателя. */
  phone?: HTMLInputElement;
  /** Название компании. */
  companyName?: HTMLInputElement;
  /** Сайт компании. */
  website?: HTMLInputElement;
  /** Рассказ о себе или о компании. */
  description: HTMLTextAreaElement;
}

/**
 * Страница редактирования профиля соискателя или компании.
 */
export default class ProfileFormPage implements Page {
  #router: Router;
  #backPath = profileReturnPath(window.location.search);
  #abortController = new AbortController();
  #container!: HTMLElement;
  #form: HTMLFormElement | null = null;
  #isCompany = false;
  #profileExists = false;
  /** Значения полей при открытии формы — чтобы понять, есть ли несохранённые изменения. */
  #initialValues = '';
  #isSubmitting = false;
  #isDestroyed = false;
  #imageEditor: ProfileImageEditor | null = null;

  /**
   * @param props Параметры страницы.
   * @param props.router Роутер для перехода после сохранения или отмены.
   */
  constructor({ router }: PageProps) {
    this.#router = router;
  }

  /**
   * Загружает профиль и рисует форму.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    this.#container = container;

    // Контейнер общий для всех страниц, поэтому обработчики снимаются в destroy через signal.
    const { signal } = this.#abortController;

    container.addEventListener(
      'click',
      (event) => {
        const action = (event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;

        if (action === 'retry') {
          this.#load();
        } else if (action === 'cancel') {
          this.#cancel();
        }
      },
      { signal },
    );

    container.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        this.#submit();
      },
      { signal },
    );

    container.addEventListener('input', (event) => {
      const field = event.target as Element;
      setFieldError(field, '');
      if (field instanceof HTMLInputElement && (field.name === 'phone' || field.name === 'website')) {
        setFieldError(field, getProfileFieldError(field.name, field.value));
      }
      if (this.#form) { updateTextFields(this.#form, PROFILE_FIELD_LIMITS, getProfileFieldError, field); }
    }, { signal });

    this.#load();
  }

  /**
   * Вызывается при уходе со страницы: отменяет загрузку.
   */
  destroy(): void {
    this.#isDestroyed = true;
    this.#abortController.abort();
  }

  /**
   * Сообщает роутеру о несохранённых полях и изменении изображения.
   * @returns Есть ли изменения формы.
   */
  hasUnsavedChanges(): boolean {
    return this.#form !== null && (this.#snapshot() !== this.#initialValues || Boolean(this.#imageEditor?.hasChanges()));
  }

  /**
   * Загружает текущий профиль; если его ещё нет, показывает пустую форму.
   */
  async #load(): Promise<void> {
    const { signal } = this.#abortController;
    const user = getCurrentUser();

    this.#isCompany = user?.role === 'employer';

    const heading = this.#isCompany ? 'Редактирование компании' : 'Редактирование профиля';

    if (!user || user.id === null || user.role === null) {
      this.#form = null;
      this.#container.innerHTML = template({ heading, error: 'Не удалось узнать, кто вошёл в аккаунт' });
      return;
    }

    this.#container.innerHTML = template({
      heading,
      isLoading: true,
      skeletonFields: Array.from({ length: SKELETON_FIELDS }),
    });

    let profile: Seeker | Employer | null;

    try {
      profile = this.#isCompany ? await getEmployer(user.id, { signal }) : await getSeeker(user.id, { signal });
    } catch (error) {
      if (signal.aborted) {
        return;
      }

      // 404 — профиль ещё не заполняли, форма будет пустой.
      if (!(error instanceof ApiError && error.status === 404)) {
        this.#form = null;
        this.#container.innerHTML = template({ heading, error: (error as Error).message, canRetry: true });
        return;
      }

      profile = null;
    }

    if (signal.aborted) { return; }
    if (!isProfileForUser(profile, user.id)) { profile = null; }
    this.#profileExists = profile !== null;
    this.#container.innerHTML = template({ heading, profile, isCompany: this.#isCompany });
    this.#form = this.#container.querySelector<HTMLFormElement>('.edit-form');
    mountEditorDetails(this.#form!, profile ?? {});
    const phone = (this.#form!.elements as ProfileFormElements).phone;
    if (phone) {
      const formatPhone = (): void => { phone.value = formatProfilePhone(phone.value); };
      formatPhone();
      phone.addEventListener('blur', formatPhone);
    }
    this.#initialValues = this.#snapshot();
    updateTextFields(this.#form!, PROFILE_FIELD_LIMITS, getProfileFieldError);
    for (const name of ['phone', 'website'] as const) {
      const field = (this.#form!.elements as ProfileFormElements)[name];
      if (field) { setFieldError(field, getProfileFieldError(name, field.value)); }
    }
    const container = this.#form!.querySelector<HTMLElement>('[data-image-editor]')!;
    if (this.#isCompany) {
      const preview = (): void => {
        for (const display of this.#form!.querySelectorAll<HTMLElement>('[data-value]')) {
          const field = this.#form!.elements.namedItem(display.dataset.value!) as HTMLInputElement;
          display.textContent = field.value;
        }
      };
      preview();
      this.#form!.addEventListener('input', preview);
    } else {
      mountFormSteps(this.#form!, (field) => getProfileFieldError(field.name as keyof typeof PROFILE_FIELD_LIMITS | 'phone', field.value));
    }
    const imagePath = this.#isCompany ? (profile as Employer | null)?.logo_url : (profile as Seeker | null)?.avatar_url;
    this.#imageEditor = mountProfileImage(container, { id: user.id, role: user.role }, imagePath, signal);
  }

  /**
   * Собирает текущие значения полей в строку, чтобы сравнить их с исходными.
   * @returns Значения полей без пробелов по краям.
   */
  #snapshot(): string {
    const fields = [...this.#form!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[name]:not([type="file"]), textarea[name], select[name]')];

    return JSON.stringify(fields.map((field) => field.value.trim()));
  }

  /**
   * Уходит на страницу профиля; если в форме есть изменения, сначала спрашивает подтверждение.
   */
  async #cancel(): Promise<void> {
    if (this.#isSubmitting) { return; }
    if (this.hasUnsavedChanges()) {
      const isConfirmed = await confirmAction({
        title: 'Отменить изменения?',
        text: 'Несохранённые изменения будут потеряны',
        confirmLabel: 'Отменить',
        cancelLabel: 'Остаться',
      });

      if (!isConfirmed || this.#isDestroyed) {
        return;
      }
    }

    this.#router.navigate(this.#backPath, { force: true });
  }

  /**
   * Проверяет поля и показывает ошибки под ними.
   * @returns Действие, которое сохраняет профиль и возвращает инициалы, или `null` при ошибке проверки.
   */
  #validate(): (() => Promise<string>) | null {
    if (!validateEditorDetails(this.#form!)) { return null; }
    const elements = this.#form!.elements as ProfileFormElements;
    const value = (field?: HTMLInputElement | HTMLTextAreaElement): string => field?.value.trim() ?? '';
    let firstInvalid: HTMLInputElement | HTMLTextAreaElement | null = null;
    for (const field of this.#form!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[name]:not([type="file"]), textarea[name], select[name]')) {
      if (field.hasAttribute('data-extra')) { continue; }
      const error = getProfileFieldError(field.name as keyof typeof PROFILE_FIELD_LIMITS | 'phone' | 'website', field.value);
      setFieldError(field, error);
      if (error) { firstInvalid ??= field; }
    }
    if (firstInvalid) { firstInvalid.focus(); return null; }

    const { signal } = this.#abortController;
    if (this.#isCompany) {
      const { companyName, website } = elements as Required<ProfileFormElements>;
      const normalizedWebsite = normalizeWebsite(value(website));

      return async () => {
        const name = value(companyName);
        await saveEmployerProfile({
          ...readEditorDetails(this.#form!),
          company_name: name,
          description: value(elements.description),
          website: normalizedWebsite ?? '',
        }, signal);
        return getCompanyInitial(name);
      };
    } else {
      const { firstName, lastName, phone } = elements as Required<ProfileFormElements>;
      return async () => {
        const first = value(firstName);
        const last = value(lastName);
        await saveSeekerProfile({
          ...readEditorDetails(this.#form!),
          first_name: first,
          last_name: last,
          phone: value(phone),
          description: value(elements.description),
        }, signal);
        return getProfileInitials(first, last);
      };
    }
  }

  /**
   * Проверяет поля и сохраняет профиль.
   */
  async #submit(): Promise<void> {
    if (this.#isSubmitting || !this.#form) {
      return;
    }

    hideToast();

    const save = this.#validate();

    if (!save) {
      return;
    }

    const user = getCurrentUser();
    const form = this.#form;
    const button = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
    const values = this.#snapshot();

    this.#isSubmitting = true;
    form.inert = true;
    setLoading(button, true);

    try {
      if (!this.#profileExists || values !== this.#initialValues) {
        const initials = await save();
        if (this.#isDestroyed) { return; }
        this.#profileExists = true;
        this.#initialValues = values;
        if (user && user.id !== null && user.role !== null) {
          notifyProfileAvatarChange({ id: user.id, role: user.role, initials });
        }
      }
      if (this.#imageEditor && !(await this.#imageEditor.save())) {
        queueMicrotask(() => {
          if (this.#isDestroyed) { return; }
          this.#form?.querySelector<HTMLButtonElement>('[data-step]')?.click();
          this.#form?.querySelector<HTMLInputElement>('#profile-image')?.focus();
        });
        return;
      }
    } catch {
      if (!this.#isDestroyed) {
        showToast('Не удалось сохранить профиль. Попробуйте ещё раз', 'error');
        queueMicrotask(() => button.focus());
      }
      return;
    } finally {
      this.#isSubmitting = false;
      form.inert = false;
      setLoading(button, false);
    }

    if (!this.#isDestroyed) {
      this.#router.navigate(this.#backPath, { force: true });
    }
  }
}
