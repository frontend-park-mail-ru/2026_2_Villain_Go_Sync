import { authPath } from '../auth-flow';
import LoginForm from '../components/LoginForm';
import type { Page, PageProps } from '../router';
import type Router from '../router';
import template from './LoginPage.hbs';

/** Страница авторизации. */
export default class LoginPage implements Page {
  #router: Router;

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

    new LoginForm(form, () => {
      if (form.isConnected) { this.#router.navigate('/'); }
    });
  }
}
