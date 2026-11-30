import './styles/main.scss';

import { restoreSession } from './api';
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
 * @returns Путь главной страницы или `null`, если пользователь — гость.
 */
function redirectAuthorized(): string | null {
  return isAuthorized() ? '/' : null;
}

/** @returns Вакансия, из которой открыт вход, или обычный маршрут после входа. */
function redirectLogin(): string | null {
  if (!isAuthorized()) { return null; }
  const next = new URLSearchParams(location.search).get('next');
  return next && /^\/vacancies\/[1-9]\d*$/.test(next) ? next : '/';
}

/**
 * Отправляет гостя на страницу входа со страниц, которые доступны только после входа.
 * @returns Путь страницы входа или `null`, если пользователь вошёл.
 */
function redirectGuest(): string | null {
  return isAuthorized() ? null : '/login';
}

/**
 * @returns Куда перейти, если текущий пользователь не работодатель.
 */
function redirectNonEmployer(): string | null {
  if (!isAuthorized()) { return '/login'; }
  return getCurrentUser()?.role === 'employer' ? null : '/';
}

/** @returns Куда перейти, если текущий пользователь не соискатель. */
function redirectNonSeeker(): string | null {
  if (!isAuthorized()) { return '/login'; }
  return getCurrentUser()?.role === 'seeker' ? null : '/';
}

if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
  navigator.serviceWorker.register('/sw.js');
}

/**
 * Проверяет сессию до запуска маршрутов. Сбой сети не считается подтверждённым выходом.
 */
async function startApplication(): Promise<void> {
  // Шапка и перенаправления зависят от сессии, поэтому сначала узнаём у бэкенда, вошёл ли пользователь.
  try {
    await restoreSession();
  } catch {
    const isPublic = window.location.pathname === '/' || /^\/(vacancies|resumes|employers)\/[1-9]\d*\/?$/.test(window.location.pathname);
    if (!isPublic) {
      const container = document.getElementById('page')!;
      container.innerHTML = '<section class="empty-state"><h1 class="empty-state__title">Не удалось проверить вход</h1><p class="empty-state__text">Проверьте соединение и повторите попытку</p><button class="button button_secondary" type="button" data-session-retry>Повторить</button></section>';
      container.querySelector('button')!.addEventListener('click', () => { void startApplication(); }, { once: true });
      return;
    }
    showToast('Не удалось проверить вход. Для проверки сессии обновите страницу', 'error');
  }

  new Header().render(document.getElementById('header')!);

  const router = new Router(document.getElementById('page')!, { appName: APP_NAME });

  router
    .register('/', { title: 'Вакансии', page: VacanciesPage })
    .register('/vacancies/new', { title: 'Создание вакансии', loadPage: () => import('./pages/VacancyFormPage'), redirect: redirectNonEmployer })
    .register('/vacancies/:id', { title: 'Вакансия', page: VacancyPage })
    .register('/vacancies/:id/edit', { title: 'Редактирование вакансии', loadPage: () => import('./pages/VacancyFormPage'), redirect: redirectNonEmployer })
    .register('/applicants', { title: 'Отклики', page: ApplicantsPage, redirect: redirectNonEmployer })
    .register('/applicants/:id', { title: 'Отклик кандидата', page: ApplicantPage, redirect: redirectNonEmployer })
    .register('/my/applications', { title: 'Мои отклики', loadPage: () => import('./pages/MyApplicationsPage'), redirect: redirectNonSeeker })
    .register('/my/applications/:id', { title: 'История отклика', loadPage: () => import('./pages/MyApplicationPage'), redirect: redirectNonSeeker })
    .register('/my/vacancies', { title: 'Мои вакансии', page: MyVacanciesPage, redirect: redirectNonEmployer })
    .register('/resumes', { title: 'Мои резюме', page: ResumesPage, redirect: redirectNonSeeker })
    .register('/resumes/new', { title: 'Создание резюме', loadPage: () => import('./pages/ResumeFormPage'), redirect: redirectNonSeeker })
    .register('/resumes/:id', { title: 'Резюме', page: ResumePage })
    .register('/resumes/:id/edit', { title: 'Редактирование резюме', loadPage: () => import('./pages/ResumeFormPage'), redirect: redirectNonSeeker })
    .register('/profile', { title: 'Профиль', page: ProfilePage, redirect: redirectGuest })
    .register('/employers/:id', { title: 'Профиль компании', loadPage: () => import('./pages/PublicProfilePage').then((module) => ({ default: module.CompanyProfilePage })) })
    .register('/seekers/:id', { title: 'Профиль соискателя', loadPage: () => import('./pages/PublicProfilePage').then((module) => ({ default: module.SeekerProfilePage })), redirect: redirectNonEmployer })
    .register('/profile/edit', { title: 'Редактирование профиля', loadPage: () => import('./pages/ProfileFormPage'), redirect: redirectGuest })
    .register('/login', { title: 'Вход', page: LoginPage, layout: 'auth', redirect: redirectLogin })
    .register('/register', { title: 'Регистрация', page: RegisterPage, layout: 'auth', redirect: redirectAuthorized })
    .setNotFound({ title: 'Страница не найдена', page: NotFoundPage })
    .start();

  // После входа или выхода страница перерисовывается: пропадают кнопки владельца, а гостя уводит на вход.
  onSessionChange(() => router.refresh());
}

startRuntimeConfig();
await startApplication();
