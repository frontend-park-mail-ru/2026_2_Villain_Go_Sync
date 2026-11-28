import {
  advancedError, deleteGroup, getGrants, getGroups, grantPermission, permissionLabels, revokePermission, saveGroup,
  type Grant, type Group, type Permission, type ResourceKind,
} from './advanced-api';
import type { OnlineConfKey } from './keys';
import type { OnlineConfScope } from './onlineconf-api';

const open = document.querySelector<HTMLButtonElement>('#open-access')!;
const dialog = document.querySelector<HTMLDialogElement>('#access-dialog')!;
const groupsTab = document.querySelector<HTMLButtonElement>('#access-show-groups')!;
const grantsTab = document.querySelector<HTMLButtonElement>('#access-show-grants')!;
const status = document.querySelector<HTMLElement>('#access-status')!;
const groupForm = document.querySelector<HTMLFormElement>('#group-form')!;
const groupFields = document.querySelector<HTMLFieldSetElement>('#group-fields')!;
const groupSelect = document.querySelector<HTMLSelectElement>('#group-select')!;
const name = document.querySelector<HTMLInputElement>('#group-name')!;
const members = document.querySelector<HTMLTextAreaElement>('#group-members')!;
const removeGroup = document.querySelector<HTMLButtonElement>('#group-delete')!;
const grantSection = document.querySelector<HTMLElement>('#grant-section')!;
const grantList = document.querySelector<HTMLUListElement>('#grant-list')!;
const grantForm = document.querySelector<HTMLFormElement>('#grant-form')!;
const grantFields = document.querySelector<HTMLFieldSetElement>('#grant-fields')!;
const subject = document.querySelector<HTMLSelectElement>('#grant-subject')!;
const user = document.querySelector<HTMLInputElement>('#grant-user')!;
const group = document.querySelector<HTMLSelectElement>('#grant-group')!;
const target = document.querySelector<HTMLSelectElement>('#grant-target')!;
const scope = document.querySelector<HTMLSelectElement>('#grant-scope')!;
const kind = document.querySelector<HTMLSelectElement>('#grant-kind')!;
const key = document.querySelector<HTMLSelectElement>('#grant-key')!;
const action = document.querySelector<HTMLSelectElement>('#grant-action')!;

let currentKeys: OnlineConfKey[] = [];
let currentScopes: OnlineConfScope[] = [];
let groups: Group[] = [];
let grants: Grant[] = [];
let busy = false;

/**
 * Обновляет поле выбора с сохранением существующего выбора.
 * @param select Поле выбора.
 * @param options Актуальные варианты.
 */
function replaceOptions(select: HTMLSelectElement, options: HTMLOptionElement[]): void {
  const previous = select.value;
  select.replaceChildren(...options);
  if (options.some((option) => option.value === previous)) { select.value = previous; }
}

/** Отображает форму выбранной группы. */
function selectGroup(): void {
  const selected = groups.find((entry) => entry.id === Number(groupSelect.value));
  name.value = selected?.name ?? '';
  members.value = selected?.member_ids.join(', ') ?? '';
  removeGroup.hidden = selected === undefined;
}

/** Переключает поля и действия для выбранного получателя и ресурса. */
function setGrantFields(): void {
  const byGroup = subject.value === 'group';
  const byKey = target.value === 'key';
  for (const [field, visible] of [[user, !byGroup], [group, byGroup], [scope, !byKey], [kind, !byKey], [key, byKey]] as const) {
    field.disabled = !visible;
    field.closest('label')!.hidden = !visible;
  }
  const isFlag = byKey
    ? currentKeys.some((entry) => entry.id === Number(key.value) && entry.kind === 'flag')
    : kind.value === 'feature_flag';
  const allowed: Permission[] = ['read', 'update', 'delete'];
  if (!byKey) { allowed.splice(1, 0, 'create'); }
  if (isFlag) { allowed.push('approve'); }
  replaceOptions(action, allowed.map((permission) => new Option(permissionLabels[permission], permission)));
}

/** Показывает выданные правила и актуальные варианты формы. */
function render(): void {
  replaceOptions(groupSelect, [new Option('Новая группа', ''), ...groups.map((entry) => new Option(entry.name, String(entry.id)))]);
  replaceOptions(group, [new Option('Выберите группу', ''), ...groups.map((entry) => new Option(entry.name, String(entry.id)))]);
  replaceOptions(scope, [new Option('Выберите область', ''), ...currentScopes.map((entry) => new Option(entry.name, String(entry.id)))]);
  replaceOptions(key, [new Option('Выберите ключ', ''), ...currentKeys.map((entry) => new Option(`${entry.scope}.${entry.name}`, String(entry.id)))]);
  selectGroup();
  setGrantFields();

  grantList.replaceChildren(...grants.map((grant) => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    const grantee = grant.group_id === undefined
      ? `Пользователь #${grant.user_id}`
      : `Группа «${groups.find((entry) => entry.id === grant.group_id)?.name ?? grant.group_id}»`;
    const resource = currentKeys.find((entry) => entry.id === grant.key_id);
    const scopeName = currentScopes.find((entry) => entry.id === grant.scope_id)?.name;
    const keyName = resource ? `${resource.scope}.${resource.name}` : `Ключ #${grant.key_id}`;
    const targetName = grant.key_id === undefined
      ? `${scopeName ?? `Область #${grant.scope_id}`} · ${grant.key_type === 'config' ? 'конфиги' : 'флаги'}` : keyName;
    label.textContent = `${grantee} · ${permissionLabels[grant.action]} · ${targetName}`;
    const button = document.createElement('button');
    button.className = 'secondary-button danger-button';
    button.type = 'button';
    button.textContent = 'Отозвать';
    button.setAttribute('aria-label', `Отозвать: ${label.textContent}`);
    button.addEventListener('click', () => {
      void perform(async () => {
        await revokePermission(grant.id);
        grants = grants.filter((entry) => entry.id !== grant.id);
        render();
      }, 'Право отозвано.');
    });
    item.append(label, button);
    return item;
  }));
  if (grants.length === 0) {
    const empty = document.createElement('li');
    empty.textContent = 'Дополнительные права ещё не назначены.';
    grantList.append(empty);
  }
}

/**
 * Выполняет операцию и сообщает её результат.
 * @param operation Действие с данными.
 * @param success Сообщение после успешной записи.
 */
async function perform(operation: () => Promise<void>, success = ''): Promise<void> {
  if (busy) { return; }
  busy = groupFields.disabled = grantFields.disabled = true;
  status.textContent = 'Подождите…';
  try {
    await operation();
    status.textContent = success;
  } catch (error) {
    status.textContent = advancedError(error, 'Не удалось выполнить действие. Повторите попытку.');
  } finally {
    busy = groupFields.disabled = grantFields.disabled = false;
  }
}

/**
 * Переключает вкладки групп и разрешений.
 * @param visible Открывает вкладку разрешений.
 */
function showGrants(visible: boolean): void {
  grantSection.hidden = !visible;
  groupForm.hidden = visible;
  groupsTab.setAttribute('aria-pressed', String(!visible));
  grantsTab.setAttribute('aria-pressed', String(visible));
}

/**
 * Открывает владельцу настройки групп и прав.
 * @param data Возвращает актуальный каталог.
 */
export function enableAccessManagement(data: () => { scopes: OnlineConfScope[]; keys: OnlineConfKey[] }): void {
  open.hidden = false;
  open.addEventListener('click', () => {
    ({ scopes: currentScopes, keys: currentKeys } = data());
    showGrants(false);
    dialog.showModal();
    void perform(async () => {
      [groups, grants] = await Promise.all([getGroups(), getGrants()]);
      render();
    });
  });
}

groupsTab.addEventListener('click', () => showGrants(false));
grantsTab.addEventListener('click', () => showGrants(true));
groupSelect.addEventListener('change', selectGroup);
for (const input of [subject, target, kind, key]) { input.addEventListener('change', setGrantFields); }

groupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const memberIds = members.value.split(/[\s,]+/).filter(Boolean).map(Number);
  if (memberIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    status.textContent = 'Укажите положительные целые ID участников.';
    return;
  }
  void perform(async () => {
    const previous = groups.find((entry) => entry.id === Number(groupSelect.value));
    const saved = await saveGroup({ name: name.value.trim(), member_ids: [...new Set(memberIds)] }, previous);
    groups = [...groups.filter((entry) => entry.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name));
    render();
    groupSelect.value = String(saved.id);
    selectGroup();
  }, 'Группа сохранена.');
});

removeGroup.addEventListener('click', () => {
  const id = Number(groupSelect.value);
  if (!id || !window.confirm(`Удалить группу «${name.value}» и выданные ей права?`)) { return; }
  void perform(async () => {
    await deleteGroup(id);
    groups = groups.filter((entry) => entry.id !== id);
    grants = grants.filter((entry) => entry.group_id !== id);
    render();
  }, 'Группа удалена.');
});

grantForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void perform(async () => {
    const grantee = subject.value === 'group' ? { group_id: Number(group.value) } : { user_id: user.valueAsNumber };
    const resource = target.value === 'key'
      ? { key_id: Number(key.value) } : { scope_id: Number(scope.value), key_type: kind.value as ResourceKind };
    const saved = await grantPermission({ ...grantee, ...resource, action: action.value as Permission });
    grants.push(saved);
    render();
  }, 'Право выдано.');
});
