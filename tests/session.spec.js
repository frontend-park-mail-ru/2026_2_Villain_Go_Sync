import { saveEditor } from './editor-steps.js';
import { test, expect } from '@playwright/test';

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
