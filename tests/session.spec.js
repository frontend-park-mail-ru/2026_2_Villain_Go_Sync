import { saveEditor } from './editor-steps.js';
import { test, expect } from '@playwright/test';

for (const role of ['seeker', 'employer', null]) {
  test(`F5 показывает действия шапки только после проверки сессии: ${role ?? 'гость'}`, async ({ page }) => {
    const pending = Promise.withResolvers();
    let reloading = false;
    await page.route('**/api/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/api/me') {
        if (reloading) { await pending.promise; }
        return role ? route.fulfill({ json: { data: { id: 5, role } } }) : route.fulfill({ status: 401 });
      }
      if (pathname === '/api/refresh') { return route.fulfill({ status: 401 }); }
      return route.fulfill({ json: { data: [] } });
    });

    const header = page.locator('#header');
    const profile = header.getByRole('button', { name: 'Меню профиля' });
    const register = header.getByRole('link', { name: 'Зарегистрироваться' });
    const login = header.getByRole('link', { name: 'Войти', exact: true });
    await page.goto('/');
    await expect(role ? profile : login).toBeVisible();

    reloading = true;
    try {
      await page.reload();
      await expect(header.getByRole('link', { name: 'Вакансии' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Вакансии', exact: true })).toBeVisible();
      await expect(login).toHaveCount(0);
      await expect(register).toHaveCount(0);
      await expect(profile).toHaveCount(0);
      await page.getByRole('combobox', { name: 'Поиск вакансий' }).fill('Go');
    } finally { pending.resolve(); }

    if (role) {
      await expect(profile).toBeVisible();
      await expect(login).toHaveCount(0);
      await expect(register).toHaveCount(0);
    } else {
      await expect(login).toBeVisible();
      await expect(register).toBeVisible();
    }
    await expect(page.getByRole('combobox', { name: 'Поиск вакансий' })).toHaveValue('Go');
  });
}

test('выход убирает меню профиля и уводит с защищённой страницы в соседней вкладке', async ({ page, context }) => {
  let signedIn = true;
  await context.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/logout') {
      signedIn = false;
      return route.fulfill({ status: 204 });
    }
    if (path === '/api/me' && !signedIn) { return route.fulfill({ status: 401 }); }
    return route.fulfill({ json: { data: path === '/api/me' ? { id: 8, role: 'employer' } : [] } });
  });
  const second = await context.newPage();
  await Promise.all([page.goto('/'), second.goto('/my/vacancies')]);
  const profile = page.getByRole('button', { name: 'Меню профиля' });
  await expect(second.getByRole('button', { name: 'Меню профиля' })).toBeVisible();
  await profile.click();
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Войти', exact: true })).toBeVisible();
  await expect(second.getByRole('heading', { name: 'Войти в HireNoon' })).toBeVisible();
  await expect(second.getByRole('button', { name: 'Меню профиля' })).toHaveCount(0);
});

test('Escape возвращает фокус к кнопке меню профиля', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: { data: path === '/api/me' ? { id: 8, role: 'employer' } : [] } });
  });
  await page.goto('/');
  const profileButton = page.getByRole('button', { name: 'Меню профиля' });
  await profileButton.press('Enter');
  const profile = page.getByRole('link', { name: 'Профиль', exact: true });
  await profile.press('Escape');
  await expect(profile).toBeHidden();
  await expect(profileButton).toBeFocused();
});

test('вход по кнопке отклика возвращает к той же вакансии', async ({ page }) => {
  let signedIn = false;
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/login') {
      signedIn = true;
      return route.fulfill({ status: 204 });
    }
    if (path === '/api/refresh' || (path === '/api/me' && !signedIn)) {
      return route.fulfill({ status: 401 });
    }
    const data = path === '/api/me' ? { id: 5, role: 'seeker' } : path === '/api/vacancies/9' ? {
      id: 9, employer_id: 8, title: 'Разработчик',
    } : [];
    return route.fulfill({ json: { data } });
  });

  await page.goto('/vacancies/9');
  await page.getByRole('link', { name: 'Откликнуться' }).click();
  await page.locator('[name=email]').fill('sample@example.test');
  await page.locator('[name=password]').fill('Password123');
  await page.locator('.auth__form button[type=submit]').click();
  await expect(page).toHaveURL('/vacancies/9');
  await expect(page.getByRole('heading', { name: 'Разработчик' })).toBeVisible();
});

test('вход возвращает работодателя к ссылке с фильтром откликов', async ({ page }) => {
  let signedIn = false;
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/login') {
      signedIn = true;
      return route.fulfill({ status: 204 });
    }
    if (path === '/api/refresh' || (path === '/api/me' && !signedIn)) { return route.fulfill({ status: 401 }); }
    return route.fulfill({ json: { data: path === '/api/me' ? { id: 8, role: 'employer' } : [] } });
  });
  await page.goto('/applicants?vacancy=4');
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.locator('[name=email]').fill('sample@example.test');
  await page.locator('[name=password]').fill('Password123');
  await page.locator('.auth__form button[type=submit]').click();
  await expect(page).toHaveURL('/applicants?vacancy=4');
  await expect(page.getByRole('combobox', { name: 'Вакансия' })).toHaveValue('4');
});

for (const failure of [null, 'expired', 'csrf', 'forbidden']) {
  test(`сохранение профиля: ${failure ?? 'успех'}`, async ({ page, context }) => {
    const requests = [];
    let saves = 0;
    let refreshes = 0;
    await context.addCookies([{ name: 'csrf_token', value: 'old-token', url: 'http://localhost:8001' }]);
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      requests.push(path);
      let status = 200;
      let body = { data: [] };
      if (path === '/api/me') {body = { data: { id: 5, role: 'seeker' } };}
      if (path === '/api/seekers/5') {body = { data: { user_id: 5, first_name: 'Иван', last_name: '', phone: '', description: '' } };}
      if (path === '/api/refresh') {
        refreshes++;
        await context.addCookies([{ name: 'csrf_token', value: 'new-token', url: 'http://localhost:8001' }]);
      }
      if (path === '/api/profile/seeker') {
        saves++;
        expect(request.headers()['x-csrf-token']).toBe(saves === 1 ? 'old-token' : 'new-token');
        if (saves === 1 && failure) {
          status = failure === 'expired' ? 401 : 403;
          body = { error: failure === 'csrf' ? 'csrf token mismatch' : 'unauthorized' };
        }
      }
      await route.fulfill({ status, json: body });
    });
    await page.goto('/profile/edit');
    await expect(page.getByRole('link', { name: 'Мои резюме' })).toBeVisible();
    await page.locator('[name="firstName"]').fill('Пётр');
    await saveEditor(page);
    if (failure === 'forbidden') {
      await expect(page.getByText('Не удалось сохранить профиль. Попробуйте ещё раз')).toBeVisible();
    } else {
      await expect(page).toHaveURL('/profile');
    }
    expect(refreshes).toBe(failure === 'expired' || failure === 'csrf' ? 1 : 0);
    expect(saves).toBe(1 + refreshes);
    expect(requests).not.toContain('/api/employer/vacancies');
  });
}
