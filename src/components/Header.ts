import { getEmployer, getSeeker, logout, profileImageURL, type Employer, type Seeker, type UserRole } from '../api';
import { getCompanyInitial, getProfileInitials, mountImage, onProfileAvatarChange } from './profile-images';
import { APP_NAME } from '../config';
import { isProfileComplete } from '../profile-required';
import { getCurrentUser, onSessionChange } from '../session';
import template from './Header.hbs';
import { confirmAction } from './Modal';
import { showToast } from './toast';
import Notifications from './Notifications';

const LINKS = [{ title: 'Вакансии', href: '/' }];
const SEEKER_LINKS = [...LINKS, { title: 'Мои резюме', href: '/resumes' }, { title: 'Избранное', href: '/favorites' }, { title: 'Мои отклики', href: '/my/applications' }];
const EMPLOYER_LINKS = [
  ...LINKS,
  { title: 'Мои вакансии', href: '/my/vacancies' },
  { title: 'Отклики', href: '/applicants' },
];

/**
 * Шапка сайта: логотип, навигация и кнопки входа или меню профиля.
 */
export default class Header {
  #container!: HTMLElement;
  #isRestoring = false;
  #session: AbortController | null = null;
  #imageRequest: AbortController | null = null;
  #savedImageURL = '';
  #previewImageURL: string | null = null;

  /**
   * Рисует шапку в контейнер и перерисовывает её при входе и выходе пользователя.
   * @param container Контейнер шапки.
   * @param sessionRestoring Обещание проверки сессии, если страница запустилась раньше её завершения.
   */
  render(container: HTMLElement, sessionRestoring: Promise<void> | null): void {
    this.#container = container;
    this.#isRestoring = sessionRestoring !== null;

    document.addEventListener('click', (event) => {
      const target = event.target as Element;

      if (target.closest('.header__logout')) {
        this.#setMenuOpen(false);
        this.#confirmLogout();
        return;
      }

      const avatar = target.closest('.header__avatar');

      // Любой другой клик — по пункту меню или мимо него — закрывает меню.
      this.#setMenuOpen(avatar?.getAttribute('aria-expanded') === 'false');
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') { return; }
      const menu = this.#container.querySelector<HTMLElement>('.header__menu');
      if (!menu || menu.hidden) { return; }
      const focusWasInMenu = menu.contains(document.activeElement);
      this.#setMenuOpen(false);
      if (focusWasInMenu) {
        event.preventDefault();
        this.#container.querySelector<HTMLButtonElement>('.header__avatar')?.focus();
      }
    });

    onSessionChange(() => {
      if (!this.#isRestoring) { this.#update(); }
    });
    void sessionRestoring?.then(() => {
      this.#isRestoring = false;
      this.#update();
    });
    onProfileAvatarChange((change, remote) => {
      const user = getCurrentUser();
      const avatar = this.#container.querySelector<HTMLElement>('.header__avatar');
      if (user?.id !== change.id || user.role !== change.role || !avatar) { return; }
      if ('url' in change) {
        this.#imageRequest?.abort();
        this.#savedImageURL = change.url;
        if (!remote) { this.#previewImageURL = null; }
        this.#renderAvatar(avatar, user.role);
      } else if ('previewUrl' in change) {
        this.#previewImageURL = change.previewUrl;
        this.#renderAvatar(avatar, user.role);
      } else {
        avatar.dataset.initials = change.initials;
        const placeholder = avatar.querySelector('span')!;
        placeholder.className = '';
        placeholder.textContent = change.initials;
      }
    });
    this.#update();
  }

  /**
   * Рисует общую навигацию и добавляет действия только после проверки сессии.
   */
  #update(): void {
    const user = this.#isRestoring ? null : getCurrentUser();
    const role = user?.role;
    const links = role === 'seeker' ? SEEKER_LINKS : role === 'employer' ? EMPLOYER_LINKS : LINKS;

    this.#savedImageURL = '';
    this.#previewImageURL = null;
    this.#container.innerHTML = template({
      appName: APP_NAME, links, isRestoring: this.#isRestoring, isAuthorized: user !== null,
      isGuest: !this.#isRestoring && user === null, isCompany: role === 'employer',
    });
    const avatar = this.#container.querySelector<HTMLElement>('.header__avatar');
    this.#session?.abort();
    this.#imageRequest?.abort();
    if (!avatar) { return; }
    this.#renderAvatar(avatar, role);
    this.#session = new AbortController();
    new Notifications().start(this.#container, this.#session.signal);
    this.#imageRequest = new AbortController();
    void this.#loadImage(this.#imageRequest.signal);
  }

  /**
   * Загружает изображение и инициалы, не задерживая навигацию.
   * @param signal Сигнал смены пользователя.
   */
  async #loadImage(signal: AbortSignal): Promise<void> {
    const user = getCurrentUser();
    if (!user || user.id === null || user.role === null) { return; }
    try {
      const profile = user.role === 'employer' ? await getEmployer(user.id, { signal }) : await getSeeker(user.id, { signal });
      if (signal.aborted || !isProfileComplete(profile, user.id, user.role)) { return; }
      const avatar = this.#container.querySelector<HTMLElement>('.header__avatar');
      if (avatar) {
        const employer = user.role === 'employer' ? profile as Employer : null;
        const seeker = user.role === 'seeker' ? profile as Seeker : null;
        avatar.dataset.initials ??= employer
          ? getCompanyInitial(employer.company_name)
          : getProfileInitials(seeker?.first_name, seeker?.last_name);
        this.#savedImageURL = profileImageURL(employer?.logo_url ?? seeker?.avatar_url);
        this.#renderAvatar(avatar, user.role);
      }
    } catch { /* Меню доступно и при незаполненном или недоступном профиле. */ }
  }

  /**
   * Показывает предпросмотр открытой формы или сохранённое изображение.
   * @param avatar Кнопка меню профиля.
   * @param role Роль текущего пользователя.
   */
  #renderAvatar(avatar: HTMLElement, role: UserRole | null | undefined): void {
    mountImage(avatar, this.#previewImageURL ?? this.#savedImageURL, avatar.dataset.initials || (role ? { role } : '?'));
  }

  /**
   * Открывает или закрывает меню профиля.
   * @param isOpen Нужно ли показать меню.
   */
  #setMenuOpen(isOpen: boolean): void {
    const menu = this.#container.querySelector<HTMLElement>('.header__menu');

    if (menu) {
      menu.hidden = !isOpen;
      this.#container.querySelector('.header__avatar')!.setAttribute('aria-expanded', String(isOpen));
    }
  }

  /**
   * Спрашивает подтверждение и выходит из аккаунта.
   */
  async #confirmLogout(): Promise<void> {
    const isConfirmed = await confirmAction({
      title: 'Выйти из аккаунта?',
      text: 'Вы уверены, что хотите выйти?',
      confirmLabel: 'Выйти',
      cancelLabel: 'Отмена',
    });

    if (!isConfirmed) {
      return;
    }

    try {
      await logout();
      showToast('Вы вышли из аккаунта');
    } catch {
      showToast('Не удалось выйти из аккаунта', 'error');
    }
  }
}
