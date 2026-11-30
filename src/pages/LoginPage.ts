import { ApiError, fetchCurrentUser, login } from '../api';
import { authPath } from '../auth-flow';
import { initPasswordToggles, setFieldError, setFieldInvalid, setLoading } from '../components/form';
import { hideToast, showToast } from '../components/toast';
import type { Page, PageProps } from '../router';
import type Router from '../router';
import { getEmailError } from '@hirenoon/validation';
import template from './LoginPage.hbs';

/**
 * Поля формы входа.
 */
interface LoginFormElements extends HTMLFormControlsCollection {
  /** Почта. */
  email: HTMLInputElement;
  /** Пароль. */
  password: HTMLInputElement;
}

/**
 * Страница авторизации.
 */
export default class LoginPage implements Page {
  #router: Router;
  #isSubmitting = false;
  #isDestroyed = false;
  #awaitingSession = false;

  /**
   * @param props Параметры страницы.
   * @param props.router Роутер для перехода после входа.
   */
  constructor({ router }: PageProps) {
    this.#router = router;
  }

  /**
   * Рисует страницу в контейнер.
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    container.innerHTML = template({ registerPath: authPath('/register') });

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
   * Проверяет поля и отправляет форму входа.
   * @param form Форма входа.
   */
  async #submit(form: HTMLFormElement): Promise<void> {
    if (this.#isSubmitting) {
      return;
    }

    hideToast();

    const { email, password } = form.elements as LoginFormElements;
    const emailError = getEmailError(email.value.trim());
    const passwordError = password.value ? '' : 'Введите пароль';

    setFieldInvalid(email, Boolean(emailError));
    setFieldInvalid(password, Boolean(passwordError));

    if (!this.#awaitingSession && (emailError || passwordError)) {
      showToast(emailError || passwordError, 'error');
      return;
    }

    const button = form.querySelector<HTMLButtonElement>('[type="submit"]')!;

    this.#isSubmitting = true;
    setLoading(button, true);

    try {
      if (!this.#awaitingSession) {
        await login({ email: email.value.trim(), password: password.value });
        this.#awaitingSession = true;
      }
      await fetchCurrentUser();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { this.#awaitingSession = false; }
      if (!this.#isDestroyed) {
        showToast(this.#awaitingSession ? 'Не удалось подтвердить вход. Повторите проверку сессии.' : (error as Error).message, 'error');
      }
      return;
    } finally {
      this.#isSubmitting = false;
      button.dataset.label = this.#awaitingSession ? 'Повторить проверку входа' : 'Войти';
      setLoading(button, false);
    }

    if (!this.#isDestroyed) {
      this.#router.navigate('/');
    }
  }
}
