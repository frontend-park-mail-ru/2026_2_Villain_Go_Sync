import { ApiError, fetchCurrentUser, register, type UserRole } from '../api';
import { authPath } from '../auth-flow';
import { initPasswordToggles, setFieldError, setFieldInvalid, setLoading } from '../components/form';
import { hideToast, showToast } from '../components/toast';
import type { Page, PageProps } from '../router';
import type Router from '../router';
import { getEmailError, getPasswordError } from '@hirenoon/validation';
import template from './RegisterPage.hbs';

/**
 * Поля формы регистрации.
 */
interface RegisterFormElements extends HTMLFormControlsCollection {
  /** Почта. */
  email: HTMLInputElement;
  /** Пароль. */
  password: HTMLInputElement;
  /** Переключатели роли. */
  role: RadioNodeList;
}

/**
 * Страница регистрации.
 */
export default class RegisterPage implements Page {
  #router: Router;
  #isSubmitting = false;
  #isDestroyed = false;
  #awaitingSession = false;

  /**
   * @param props Параметры страницы.
   * @param props.router Роутер для перехода после регистрации.
   */
  constructor({ router }: PageProps) {
    this.#router = router;
  }

  /**
   * Рисует страницу в контейнер.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    container.innerHTML = template({ loginPath: authPath('/login') });

    const form = container.querySelector<HTMLFormElement>('.auth__form')!;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#submit(form);
    });
    form.addEventListener('input', (event) => setFieldError(event.target as Element, ''));
    initPasswordToggles(form);
  }

  /**
   * Вызывается при уходе со страницы.
   */
  destroy(): void {
    this.#isDestroyed = true;
  }

  /**
   * Проверяет поля и отправляет форму регистрации.
   * @param form Форма регистрации.
   */
  async #submit(form: HTMLFormElement): Promise<void> {
    if (this.#isSubmitting) {
      return;
    }

    hideToast();

    const { email, password, role } = form.elements as RegisterFormElements;
    const roleError = role.value ? '' : 'Выберите, кто вы';
    const emailError = getEmailError(email.value.trim());
    const passwordError = getPasswordError(password.value);

    // Ошибка пароля показывается под полем вместо подсказки, остальные — во всплывающем уведомлении.
    setFieldInvalid(email, Boolean(emailError));
    setFieldError(password, passwordError);

    if (!this.#awaitingSession && (roleError || emailError)) {
      showToast(roleError || emailError, 'error');
    }

    if (!this.#awaitingSession && (roleError || emailError || passwordError)) {
      return;
    }

    const button = form.querySelector<HTMLButtonElement>('[type="submit"]')!;

    this.#isSubmitting = true;
    setLoading(button, true);

    try {
      if (!this.#awaitingSession) {
        await register({ email: email.value.trim(), password: password.value, role: role.value as UserRole });
        this.#awaitingSession = true;
      }
      await fetchCurrentUser();
    } catch (error) {
      if (this.#awaitingSession && error instanceof ApiError && error.status === 401) {
        if (!this.#isDestroyed) {
          showToast('Аккаунт создан. Войдите с указанной почтой и паролем.', 'error');
          void this.#router.navigate(authPath('/login'));
        }
        return;
      }
      if (!this.#isDestroyed) {
        showToast(this.#awaitingSession ? 'Аккаунт создан. Повторите проверку входа.' : (error as Error).message, 'error');
      }
      return;
    } finally {
      this.#isSubmitting = false;
      button.dataset.label = this.#awaitingSession ? 'Повторить проверку входа' : 'Создать аккаунт';
      setLoading(button, false);
    }

    if (!this.#isDestroyed) {
      this.#router.navigate('/');
    }
  }
}
