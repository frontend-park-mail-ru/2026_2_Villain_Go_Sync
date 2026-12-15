import './styles/main.scss';

import { restoreSession } from './api';
import { authPath, authReturnPath, ONLINECONF_PATH } from './auth-flow';
import Header from './components/Header';
import { APP_NAME } from './config';
import ApplicantPage from './pages/ApplicantPage';
import ApplicantsPage from './pages/ApplicantsPage';
import LoginPage from './pages/LoginPage';
import MyVacanciesPage from './pages/MyVacanciesPage';
import NotFoundPage from './pages/NotFoundPage';
import ProfilePage from './pages/ProfilePage';
import RegisterPage from './pages/RegisterPage';
import ResumePage from './pages/ResumePage';
import ResumesPage from './pages/ResumesPage';
import VacanciesPage from './pages/VacanciesPage';
import VacancyPage from './pages/VacancyPage';
import Router from './router';
import { getCurrentUser, isAuthorized, onSessionChange } from './session';
import { startRuntimeConfig } from './runtime-config';
import { showToast } from './components/toast';

/**
 * Не пускает вошедшего пользователя на страницы входа и регистрации.
 * @returns Путь возврата или `null`, если пользователь — гость.
 */
function redirectAuthorized(): string | null {
  if (!isAuthorized()) { return null; }
  const next = authReturnPath();
  if (next === ONLINECONF_PATH) {
    window.location.replace(next);
    return null;
  }
  return next ?? '/';
}

/**
 * Отправляет гостя на страницу входа со страниц, которые доступны только после входа.
 * @returns Путь страницы входа или `null`, если пользователь вошёл.
 */
function redirectGuest(): string | null {
  return isAuthorized() ? null : authPath('/login', location.pathname + location.search + location.hash);
}

/**
 * @returns Куда перейти, если текущий пользователь не работодатель.
 */
function redirectNonEmployer(): string | null {
  if (!isAuthorized()) { return redirectGuest(); }
  return getCurrentUser()?.role === 'employer' ? null : '/';
}

/** @returns Куда перейти, если текущий пользователь не соискатель. */
function redirectNonSeeker(): string | null {
  if (!isAuthorized()) { return redirectGuest(); }
  return getCurrentUser()?.role === 'seeker' ? null : '/';
}

let sessionRestoring: Promise<void> | null = null;

/**
 * @param redirect Проверка доступа для маршрута.
 * @returns Проверку доступа, которая ждёт сессию, если каталог уже открылся.
 */
function afterSession(redirect: () => string | null): () => string | null | Promise<string | null> {
  return () => sessionRestoring ? sessionRestoring.then(redirect) : redirect();
}

if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
  navigator.serviceWorker.register('/sw.js');
}

/**
 * Запускает публичные маршруты сразу, а защищённые — после проверки сессии.
 */
async function startApplication(): Promise<void> {
  const isPublic = window.location.pathname === '/' || /^\/(vacancies|resumes|employers)\/[1-9]\d*\/?$/.test(window.location.pathname);
  const isAuth = /^\/(login|register)\/?$/.test(window.location.pathname);
  if (isPublic) {
    sessionRestoring = restoreSession().catch(() => {
      showToast('Не удалось проверить вход. Для проверки сессии обновите страницу', 'error');
    }).finally(() => { sessionRestoring = null; });
  } else {
    try {
      await restoreSession();
    } catch {
      if (!isAuth) {
        const container = document.getElementById('page')!;
        container.innerHTML = '<section class="empty-state"><h1 class="empty-state__title">Не удалось проверить вход</h1><p class="empty-state__text">Проверьте соединение и повторите попытку</p><button class="button" type="button" data-session-retry>Повторить</button></section>';
        container.querySelector('button')!.addEventListener('click', () => { void startApplication(); }, { once: true });
        return;
      }
    }
  }

  new Header().render(document.getElementById('header')!, sessionRestoring);

  const router = new Router(document.getElementById('page')!, { appName: APP_NAME });

  router
    .register('/', { title: 'Вакансии', page: VacanciesPage })
    .register('/vacancies/new', { title: 'Создание вакансии', loadPage: () => import('./pages/VacancyFormPage'), redirect: afterSession(redirectNonEmployer) })
    .register('/vacancies/:id', { title: 'Вакансия', page: VacancyPage })
    .register('/vacancies/:id/edit', { title: 'Редактирование вакансии', loadPage: () => import('./pages/VacancyFormPage'), redirect: afterSession(redirectNonEmployer) })
    .register('/applicants', { title: 'Отклики', page: ApplicantsPage, redirect: afterSession(redirectNonEmployer) })
    .register('/applicants/:id', { title: 'Отклик кандидата', page: ApplicantPage, redirect: afterSession(redirectNonEmployer) })
    .register('/favorites', { title: 'Избранное', loadPage: () => import('./pages/FavoritesPage'), redirect: afterSession(redirectNonSeeker) })
    .register('/my/applications', { title: 'Мои отклики', loadPage: () => import('./pages/MyApplicationsPage'), redirect: afterSession(redirectNonSeeker) })
    .register('/my/applications/:id', { title: 'История отклика', loadPage: () => import('./pages/MyApplicationPage'), redirect: afterSession(redirectNonSeeker) })
    .register('/my/vacancies', { title: 'Мои вакансии', page: MyVacanciesPage, redirect: afterSession(redirectNonEmployer) })
    .register('/resumes', { title: 'Мои резюме', page: ResumesPage, redirect: afterSession(redirectNonSeeker) })
    .register('/resumes/new', { title: 'Создание резюме', loadPage: () => import('./pages/ResumeFormPage'), redirect: afterSession(redirectNonSeeker) })
    .register('/resumes/:id', { title: 'Резюме', page: ResumePage })
    .register('/resumes/:id/edit', { title: 'Редактирование резюме', loadPage: () => import('./pages/ResumeFormPage'), redirect: afterSession(redirectNonSeeker) })
    .register('/profile', { title: 'Профиль', page: ProfilePage, redirect: afterSession(redirectGuest) })
    .register('/employers/:id', { title: 'Профиль компании', loadPage: () => import('./pages/PublicProfilePage').then((module) => ({ default: module.CompanyProfilePage })) })
    .register('/seekers/:id', { title: 'Профиль соискателя', loadPage: () => import('./pages/PublicProfilePage').then((module) => ({ default: module.SeekerProfilePage })), redirect: afterSession(redirectNonEmployer) })
    .register('/profile/edit', { title: 'Редактирование профиля', loadPage: () => import('./pages/ProfileFormPage'), redirect: afterSession(redirectGuest) })
    .register('/login', { title: 'Вход', page: LoginPage, layout: 'auth', redirect: afterSession(redirectAuthorized) })
    .register('/register', { title: 'Регистрация', page: RegisterPage, layout: 'auth', redirect: afterSession(redirectAuthorized) })
    .setNotFound({ title: 'Страница не найдена', page: NotFoundPage })
    .start();

  // После входа или выхода страница перерисовывается: пропадают кнопки владельца, а гостя уводит на вход.
  onSessionChange(() => {
    // Состояние сердечек обновится отдельно, не сбрасывая поисковую строку.
    if (sessionRestoring && location.pathname === '/') { return; }
    router.refresh();
  });
}

startRuntimeConfig();
await startApplication();
