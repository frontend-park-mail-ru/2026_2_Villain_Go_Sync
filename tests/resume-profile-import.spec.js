import { test, expect } from '@playwright/test';

const profile = {
  user_id: 5, first_name: 'Анна',
  experience_items: [
    { id: 77, company_name: 'ТехЛаб', position_title: 'Разработчик', is_current: true },
    { company_name: 'Не выбранная компания', position_title: 'Стажёр' },
  ],
  education_items: [{ institution: 'МГТУ', completion_year: 2027 }],
  skills: [{ name: 'go' }, { name: 'PostgreSQL' }],
  projects: [{ title: 'HireNoon', url: 'https://example.test' }],
};

test('записи профиля добавляются выборочно, без дубликатов и с сохранением в черновике', async ({ page }) => {
  const writes = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && path === '/api/resumes') {
      writes.push(request.postDataJSON());
      return route.fulfill({ json: { data: { id: 9 } } });
    }
    const data = { '/api/me': { id: 5, role: 'seeker' }, '/api/seekers/5': profile }[path] ?? [];
    return route.fulfill({ json: { data } });
  });
  await page.goto('/resumes/new');
  await page.locator('[name=title]').fill('Go-разработчик');
  await page.locator('[name=target_position]').fill('Разработчик');
  await page.locator('[data-step]').nth(1).click();
  await page.getByRole('button', { name: 'Добавить место работы' }).click();
  await page.getByLabel('Компания', { exact: true }).fill('Свой опыт');
  await page.getByLabel('Должность', { exact: true }).fill('Аналитик');
  const career = page.getByRole('button', { name: 'Выбрать записи', exact: true });
  const add = page.getByRole('button', { name: 'Добавить выбранное в резюме' });
  await career.click();
  await expect(add).toBeDisabled();
  await page.getByRole('checkbox', { name: /ТехЛаб/ }).check();
  await page.getByRole('checkbox', { name: /МГТУ/ }).check();
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 1280, height: 800 });
  await add.click();
  await career.click();
  await page.getByRole('checkbox', { name: /ТехЛаб/ }).check();
  await add.click();
  await expect(page.locator('[data-record-field=company_name]')).toHaveCount(2);
  await page.locator('[data-step]').nth(2).click();
  await page.locator('#resume-skill').fill('Go');
  await page.locator('#resume-skill').press('Enter');
  await page.locator('#resume-skill').fill('SQL');
  await page.getByRole('button', { name: '+ Навык' }).click();
  await page.getByRole('button', { name: 'Удалить навык «SQL»' }).click();
  await page.getByRole('button', { name: 'Выбрать навыки и проекты', exact: true }).click();
  for (const name of ['go', 'PostgreSQL', 'HireNoon']) {
    await page.getByRole('checkbox', { name, exact: true }).check();
  }
  await add.click();
  await expect(page.locator('[name=skills]')).toHaveValue('Go, PostgreSQL');
  await expect(page.locator('.skill-editor__tags button')).toHaveText(['Go ×', 'PostgreSQL ×']);
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await page.reload();
  await expect(page.locator('[name=title]')).toHaveValue('Go-разработчик');
  await page.locator('[data-step]').nth(3).click();
  await page.getByRole('button', { name: 'Опубликовать резюме' }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].experience_items.map(({ company_name }) => company_name)).toEqual(['Свой опыт', 'ТехЛаб']);
  expect(writes[0].experience_items[1]).not.toHaveProperty('id');
  expect(writes[0].education_items[0]).toMatchObject({ institution: 'МГТУ', completion_year: 2027 });
  expect(writes[0].skills).toEqual([{ name: 'Go' }, { name: 'PostgreSQL' }]);
  expect(writes[0].projects[0]).toMatchObject({ title: 'HireNoon', url: 'https://example.test' });
});
