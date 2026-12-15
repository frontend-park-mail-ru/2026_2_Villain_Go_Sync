import { ApiError, fetchCurrentUser, login } from '../api';
import { initPasswordToggles, setFieldError, setFieldInvalid, setLoading } from './form';
import { hideToast, showToast } from './toast';
import { getEmailError } from '@hirenoon/validation';

/**
 * Поля формы входа.
 */
interface LoginFormElements extends HTMLFormControlsCollection {
  /** Почта. */
  email: HTMLInputElement;
  /** Пароль. */
  password: HTMLInputElement;
}

/** Проверка и отправка формы входа на странице и в диалоге избранного. */
export default class LoginForm {
  #isSubmitting = false;
  #awaitingSession = false;

  /**
   * @param form Форма авторизации.
   * @param onLogin Действие после подтверждения сессии.
   */
  constructor(form: HTMLFormElement, onLogin: () => void) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.#submit(form, onLogin);
    });
    form.addEventListener('input', (event) => setFieldError(event.target as Element, ''));
    initPasswordToggles(form);
  }

  /**
   * Проверяет поля и отправляет форму входа.
   * @param form Форма входа.
   * @param onLogin Действие после подтверждения сессии.
   */
  async #submit(form: HTMLFormElement, onLogin: () => void): Promise<void> {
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
      if (form.isConnected) {
        showToast(this.#awaitingSession ? 'Не удалось подтвердить вход. Повторите проверку сессии' : (error as Error).message, 'error');
      }
      return;
    } finally {
      this.#isSubmitting = false;
      button.dataset.label = this.#awaitingSession ? 'Повторить проверку входа' : 'Войти';
      setLoading(button, false);
    }

    onLogin();
  }
}
