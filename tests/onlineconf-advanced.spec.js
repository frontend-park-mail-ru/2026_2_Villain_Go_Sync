import { expect, test } from '@playwright/test';

const scope = { id: 2, name: 'vacancy', description: null };
const storedFlag = {
  id: 20, scope_id: scope.id, scope_name: scope.name, type: 'feature_flag',
  name: 'creation_enabled', owner_user_id: 1, description: null, enabled: true, rollout_percentage: 0,
};
const asPage = (items) => ({ items, next_cursor: null });

/**
 * Имитирует административные ответы и сохраняет отправленные команды.
 * @param {import('@playwright/test').Page} page Тестовая страница.
 * @param {'owner' | 'member'} role Роль текущего пользователя.
 * @returns {Promise<object>} Состояние для проверки запросов и имитации работы планировщика.
 */
async function mockOnlineConf(page, role = 'owner') {
  const state = {
    flag: { ...storedFlag }, policies: [], groups: [], grants: [], rollout: null, confirmation: null, lastGrant: null,
    pausedRead: null, lastGroupUpdate: null, lastFlagCreate: null,
  };
  await page.route('**/api/onlineconf/admin/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice('/api/onlineconf/admin'.length);
    const body = request.postDataJSON();
    const write = request.method() === 'POST';
    let data;
    switch (path) {
      case '/me': data = { user_id: 1, role }; break;
      case '/access':
        data = { full: role !== 'member', grants: role === 'member' ? [
          { id: 51, key_id: 20, action: 'read' }, { id: 52, scope_id: 2, key_type: 'feature_flag', action: 'create' },
        ] : [] };
        break;
      case '/scopes': data = asPage([scope]); break;
      case '/keys': data = asPage([state.flag]); break;
      case '/flags':
        state.lastFlagCreate = body;
        data = { ...storedFlag, ...body, id: 21 };
        break;
      case '/flags/20': data = state.flag; break;
      case '/flags/20/overrides': data = asPage([]); break;
      case '/rollout-policies':
        if (write) { state.policies.push({ id: 10, ...body }); }
        data = write ? state.policies.at(-1) : state.policies;
        break;
      case '/flags/20/rollout':
        if (write) {
          const policy = state.policies.find(({ id }) => id === body.policy_id);
          state.rollout = {
            key_id: 20, run_id: 30, policy_name: policy.name, steps: policy.steps, status: 'running',
            next_step: 0, approved_by: null, due_at: new Date().toISOString(),
          };
        }
        data = structuredClone(state.rollout);
        if (!write && state.pausedRead) {
          const pause = state.pausedRead;
          state.pausedRead = null;
          pause.entered();
          await pause.release;
          await route.fulfill({ json: { data } }).catch(() => {});
          pause.delivered();
          return;
        }
        break;
      case '/flags/20/rollout/approve':
        state.confirmation = body;
        state.rollout.approved_by = 1;
        data = state.rollout;
        break;
      case '/groups':
        if (write) { state.groups.push({ id: 40, revision: 1, ...body }); }
        data = write ? state.groups.at(-1) : state.groups;
        break;
      case '/groups/40':
        state.lastGroupUpdate = body;
        state.groups[0] = { id: 40, ...body, revision: 2 };
        data = state.groups[0];
        break;
      case '/grants':
        if (write) {
          state.lastGrant = body;
          state.grants.push({ id: 50, ...body });
        }
        data = write ? state.grants.at(-1) : state.grants;
        break;
      default:
        await route.fulfill({ status: 404, json: { error: 'unexpected path' } });
        return;
    }
    await route.fulfill({ json: { data } });
  });
  return state;
}

test('админка создаёт регламент, запускает раскатку и подтверждает выбранный этап', async ({ page }) => {
  const state = await mockOnlineConf(page);
  await page.goto('/admin/onlineconf/');
  await page.getByRole('button', { name: 'Регламенты раскатки' }).click();
  const policy = page.getByRole('dialog', { name: 'Регламенты раскатки' });
  await policy.getByLabel('Название').fill('Проверка вакансий');
  await policy.getByRole('button', { name: 'Добавить этап' }).click();
  await policy.getByRole('button', { name: 'Сохранить регламент' }).click();
  await expect(policy.getByRole('status')).toHaveText('Регламент сохранён.');
  expect(state.policies[0].steps.map(({ percentage }) => percentage)).toEqual([10, 55, 100]);
  await policy.getByRole('button', { name: 'Закрыть' }).click();

  await page.getByRole('button', { name: 'creation_enabled' }).click();
  const details = page.getByRole('dialog', { name: 'vacancy.creation_enabled' });
  await details.getByLabel('Регламент').selectOption({ label: 'Проверка вакансий' });
  await details.getByRole('button', { name: 'Запустить' }).click();
  await expect(details.locator('#flag-rollout-status')).toContainText('Нужно подтверждение');
  await details.getByRole('button', { name: 'Подтвердить этап' }).click();
  await expect(details.locator('#flag-rollout-status')).toContainText('Подтвердил пользователь #1');
  expect(state.confirmation).toEqual({ run_id: 30, step: 0 });

  state.rollout.next_step = 1;
  state.rollout.approved_by = null;
  state.flag.rollout_percentage = 10;
  await expect(details.locator('#dialog-value')).toContainText('10%');
  await expect(details.getByRole('button', { name: 'Подтвердить этап' })).toBeVisible();
});

test('владелец создаёт группу и выдаёт право на конкретный флаг', async ({ page }) => {
  const state = await mockOnlineConf(page);
  await page.goto('/admin/onlineconf/');
  await page.getByRole('button', { name: 'Группы и права' }).click();
  const dialog = page.getByRole('dialog', { name: 'Группы и права' });
  await dialog.getByLabel('Название').fill('Релизная команда');
  await dialog.getByLabel('ID участников').fill('3, 5');
  await dialog.getByRole('button', { name: 'Сохранить группу' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Группа сохранена.');
  expect(state.groups[0].member_ids).toEqual([3, 5]);
  await dialog.getByLabel('ID участников').fill('5');
  await dialog.getByRole('button', { name: 'Сохранить группу' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Группа сохранена.');
  expect(state.lastGroupUpdate).toEqual({ name: 'Релизная команда', member_ids: [5], revision: 1 });
  await dialog.getByRole('button', { name: 'Права', exact: true }).click();
  await dialog.getByLabel('Кому').selectOption('group');
  await dialog.getByRole('combobox', { name: 'Группа', exact: true }).selectOption('40');
  await dialog.getByLabel('На что').selectOption('key');
  await dialog.getByRole('combobox', { name: 'Ключ', exact: true }).selectOption('20');
  await dialog.getByLabel('Действие').selectOption('approve');
  await dialog.getByRole('button', { name: 'Выдать право' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Право выдано.');
  await expect(dialog.locator('#grant-list')).toContainText('Релизная команда');
  expect(state.lastGrant).toEqual({ group_id: 40, key_id: 20, action: 'approve' });
});

test('ограниченные права управляют действиями и доступными типами в форме', async ({ page }) => {
  const state = await mockOnlineConf(page, 'member');
  await page.goto('/admin/onlineconf/');
  await page.getByRole('button', { name: 'creation_enabled' }).click();
  const details = page.getByRole('dialog', { name: 'vacancy.creation_enabled' });
  await expect(details.getByRole('button', { name: 'Редактировать' })).toBeHidden();
  await expect(details.getByRole('button', { name: 'Удалить' })).toBeHidden();
  await expect(details.getByRole('button', { name: 'Запустить' })).toBeHidden();
  await details.getByRole('button', { name: 'Закрыть' }).click();
  await expect(page.getByRole('button', { name: 'Группы и права' })).toBeHidden();
  await page.getByRole('button', { name: 'Создать ключ' }).click();
  const editor = page.getByRole('dialog', { name: 'Создать ключ' });
  await expect(editor.getByLabel('Тип')).toHaveValue('flag');
  await expect(editor.getByLabel('Scope')).toHaveValue('vacancy');
  await expect(editor.getByLabel('Тип').locator('option[value="config"]')).toBeDisabled();
  await expect(editor.getByLabel('Принудительно включить')).toBeHidden();
  await expect(editor.getByLabel('Принудительно исключить')).toBeHidden();
  await editor.getByLabel('Название').fill('delegated_flag');
  await editor.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.locator('#save-feedback')).toHaveText('Ключ сохранён. Для просмотра требуется отдельное право.');
  expect(state.lastFlagCreate?.rollout_percentage).toBe(0);
});

test('ответ предыдущего опроса не откатывает подтверждение этапа', async ({ page }) => {
  const state = await mockOnlineConf(page);
  state.rollout = {
    key_id: 20, run_id: 30, policy_name: 'Проверка', steps: [{ percentage: 10, wait_seconds: 0 }],
    status: 'running', next_step: 0, approved_by: null, due_at: new Date().toISOString(),
  };
  await page.goto('/admin/onlineconf/');
  await page.getByRole('button', { name: 'creation_enabled' }).click();
  const details = page.getByRole('dialog', { name: 'vacancy.creation_enabled' });
  const approve = details.getByRole('button', { name: 'Подтвердить этап' });
  await expect(approve).toBeVisible();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const delivered = Promise.withResolvers();
  state.pausedRead = { entered: entered.resolve, release: release.promise, delivered: delivered.resolve };
  try {
    await entered.promise;
    await approve.click();
    await expect(details.locator('#flag-rollout-status')).toContainText('Подтвердил пользователь #1');
  } finally {
    release.resolve();
  }
  await delivered.promise;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(approve).toBeHidden({ timeout: 500 });
});
