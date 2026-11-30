import './styles.scss';

import { ApiError } from '../api';
import { enableAccessManagement } from './access';
import type { Permission } from './advanced-api';
import { prepareFlagCheck } from './flag-check';
import { prepareRollout } from './flag-rollout';
import { enableHistory } from './history';
import { bindKeyEditor } from './key-editor';
import renderKeyRows from './key-rows.hbs';
import { sameKey, type OnlineConfFlag, type OnlineConfKey } from './keys';
import { enableManagement } from './management';
import { enablePolicies } from './policies';
import {
  deleteOnlineConfKey, getOnlineConfCatalog, getOnlineConfOverrides, saveOnlineConfKey, saveOnlineConfOverrides,
  type OnlineConfCatalog, type OnlineConfScope,
} from './onlineconf-api';

type KindFilter = 'all' | OnlineConfKey['kind'];

const catalog = document.querySelector<HTMLElement>('#catalog')!;
const search = document.querySelector<HTMLInputElement>('#key-search')!;
const scope = document.querySelector<HTMLSelectElement>('#key-scope')!;
const table = document.querySelector<HTMLTableElement>('#key-table')!;
const rows = document.querySelector<HTMLTableSectionElement>('#key-rows')!;
const empty = document.querySelector<HTMLElement>('#empty-state')!;
const emptyTitle = document.querySelector<HTMLElement>('#empty-title')!;
const reset = document.querySelector<HTMLButtonElement>('#reset-filters')!;
const results = document.querySelector<HTMLElement>('#results')!;
const saveFeedback = document.querySelector<HTMLElement>('#save-feedback')!;
const kindButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-kind]'));
const loadState = document.querySelector<HTMLElement>('#load-state')!;
const loadMessage = document.querySelector<HTMLElement>('#load-message')!;
const retry = document.querySelector<HTMLButtonElement>('#retry')!;
const signIn = document.querySelector<HTMLAnchorElement>('#login-link')!;
const dialog = document.querySelector<HTMLDialogElement>('#key-dialog')!;
const createButton = document.querySelector<HTMLButtonElement>('#create-key')!;
const editButton = document.querySelector<HTMLButtonElement>('#edit-key')!;
const deleteButton = document.querySelector<HTMLButtonElement>('#delete-key')!;
const deleteError = document.querySelector<HTMLElement>('#delete-key-error')!;
const overrideStatus = document.querySelector<HTMLElement>('#override-status')!;
const overrideRetry = document.querySelector<HTMLButtonElement>('#override-retry')!;
const overridePanel = document.querySelector<HTMLElement>('#dialog-overrides')!;

let keys: OnlineConfKey[] = [];
let visibleKeys: OnlineConfKey[] = [];
let kind: KindFilter = 'all';
let selectedKey: OnlineConfKey | undefined;
let loadedCatalog: OnlineConfCatalog | undefined;
let detailRequest = 0;
let deletingKeyId: number | undefined;

const openEditor = bindKeyEditor(persistKey, showSavedKey);

/**
 * Проверяет доступное в интерфейсе действие по полученным от сервера правам.
 * @param action Действие пользователя.
 * @param key Ключ или область и тип будущего ключа.
 * @returns Доступно ли действие.
 */
function allows(action: Permission, key: Pick<OnlineConfKey, 'id' | 'scopeId' | 'kind'>): boolean {
  const access = loadedCatalog?.access;
  if (access?.full) { return true; }
  const type = key.kind === 'flag' ? 'feature_flag' : 'config';
  return access?.grants.some((grant) => grant.action === action && (
    grant.key_id !== undefined ? grant.key_id === key.id : grant.scope_id === key.scopeId && grant.key_type === type
  )) ?? false;
}

/**
 * Фильтрует области по праву создания ключа.
 * @param kind Тип будущего ключа.
 * @returns Названия доступных областей.
 */
function creatableScopes(kind: OnlineConfKey['kind']): string[] {
  return loadedCatalog?.scopes.filter((entry) => allows('create', { kind, scopeId: entry.id }))
    .map((entry) => entry.name).sort() ?? [];
}

/**
 * Возвращает области, задействованные в каталоге.
 * @returns Уникальные названия областей.
 */
function scopes(): string[] {
  return loadedCatalog?.scopes.map((entry) => entry.name).sort() ?? [];
}

/** Обновляет список областей и счётчики после изменения каталога. */
function refreshFilters(): void {
  const selectedScope = scope.value;
  const names = scopes();
  scope.replaceChildren(new Option('Все области', ''), ...names.map((name) => new Option(name, name)));
  if (names.includes(selectedScope)) { scope.value = selectedScope; }

  const configCount = keys.filter((key) => key.kind === 'config').length;
  document.querySelector('[data-count="all"]')!.textContent = String(keys.length);
  document.querySelector('[data-count="config"]')!.textContent = String(configCount);
  document.querySelector('[data-count="flag"]')!.textContent = String(keys.length - configCount);
}

/** Обновляет список по названию, области и типу. */
function renderCatalog(): void {
  const query = search.value.trim().toLowerCase();
  visibleKeys = keys.filter((key) => (kind === 'all' || key.kind === kind)
    && (!scope.value || key.scope === scope.value)
    && `${key.scope}.${key.name}`.toLowerCase().includes(query));

  for (const button of kindButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
  }

  rows.innerHTML = renderKeyRows({
    rows: visibleKeys.map((key, rowIndex) => ({
      ...key,
      rowIndex,
      isFlag: key.kind === 'flag',
      preview: key.kind === 'config' ? JSON.stringify(key.value) : '',
    })),
  });
  table.hidden = visibleKeys.length === 0;
  empty.hidden = visibleKeys.length > 0;
  emptyTitle.textContent = keys.length > 0 ? 'Ключи не найдены' : 'В каталоге пока нет ключей';
  reset.hidden = keys.length === 0;
  results.textContent = `Показано ${visibleKeys.length} из ${keys.length}`;
}

/**
 * Показывает списки включения и исключения в карточке флага.
 * @param flag Флаг с загруженными настройками.
 */
function renderOverrides(flag: OnlineConfFlag): void {
  dialog.querySelector('#dialog-included')!.textContent = flag.included_users?.join(', ') || '—';
  dialog.querySelector('#dialog-excluded')!.textContent = flag.excluded_users?.join(', ') || '—';
  overridePanel.hidden = false;
}

/**
 * Получает персональные настройки флага и показывает результат в актуальной карточке.
 * @param flag Флаг из каталога.
 * @param version Номер открытия карточки.
 */
async function loadOverrides(flag: OnlineConfFlag, version: number): Promise<void> {
  overrideStatus.textContent = 'Загружаем персональные настройки…';
  overrideStatus.hidden = false;
  overrideRetry.hidden = true;
  try {
    const updated = await getOnlineConfOverrides(flag);
    if (!dialog.open || version !== detailRequest) { return; }
    selectedKey = selectedKey?.kind === 'flag'
      ? { ...selectedKey, included_users: updated.included_users, excluded_users: updated.excluded_users } : updated;
    renderOverrides(updated);
    overrideStatus.hidden = true;
  } catch {
    if (!dialog.open || version !== detailRequest) { return; }
    overrideStatus.textContent = 'Не удалось загрузить персональные настройки.';
    overrideRetry.hidden = false;
  }
}

/**
 * Показывает полное значение ключа, а для флага — настройки раскатки.
 * @param key Ключ, открытый пользователем.
 */
function openKey(key: OnlineConfKey): void {
  const version = ++detailRequest;
  selectedKey = key.kind === 'flag' ? { ...key, included_users: undefined, excluded_users: undefined } : key;
  dialog.querySelector('#dialog-title')!.textContent = `${key.scope}.${key.name}`;
  const description = dialog.querySelector<HTMLElement>('#dialog-description')!;
  description.textContent = key.description ?? '';
  description.hidden = !key.description;

  const isFlag = key.kind === 'flag';
  dialog.querySelector('#dialog-type')!.textContent = isFlag ? 'Feature flag' : 'Конфиг';
  dialog.querySelector('#dialog-value-label')!.textContent = isFlag ? 'Раскатка' : 'Значение';
  dialog.querySelector('#dialog-value')!.textContent = isFlag
    ? `${key.enabled ? 'Включён' : 'Выключен'} · ${key.rollout}%`
    : JSON.stringify(key.value, null, 2);
  overridePanel.hidden = true;
  overrideStatus.hidden = true;
  overrideRetry.hidden = true;
  deleteError.hidden = true;
  deleteButton.hidden = key.id === undefined || !allows('delete', key);
  deleteButton.disabled = deletingKeyId !== undefined;
  editButton.hidden = !allows('update', key);
  editButton.disabled = keyIsDeleting(key);
  prepareFlagCheck(isFlag ? key.id : undefined);
  dialog.showModal();
  if (isFlag) {
    prepareRollout(key, {
      canUpdate: allows('update', key),
      canApprove: allows('approve', key),
      onFlag: (flag) => {
        if (!dialog.open || detailRequest !== version || selectedKey?.kind !== 'flag') { return; }
        selectedKey = { ...selectedKey, enabled: flag.enabled, rollout: flag.rollout };
        dialog.querySelector('#dialog-value')!.textContent = `${flag.enabled ? 'Включён' : 'Выключен'} · ${flag.rollout}%`;
        updateKey(flag);
        renderCatalog();
      },
    });
    void loadOverrides(key, version);
  }
}

/**
 * Проверяет, есть ли незавершённое удаление для ключа.
 * @param key Ключ карточки.
 * @returns Удаляется ли этот ключ.
 */
function keyIsDeleting(key: OnlineConfKey): boolean {
  return key.id !== undefined && key.id === deletingKeyId;
}

/** Подтверждает удаление открытого ресурса и обновляет каталог. */
async function removeKey(): Promise<void> {
  const key = selectedKey;
  if (key?.id === undefined || !allows('delete', key) || deletingKeyId !== undefined
    || !window.confirm(`Удалить ключ «${key.scope}.${key.name}»?`)) { return; }
  const version = detailRequest;
  deletingKeyId = key.id;
  deleteButton.disabled = true;
  editButton.disabled = true;
  deleteError.hidden = true;
  try {
    await deleteOnlineConfKey(key);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) {
      if (detailRequest === version && dialog.open) {
        deleteError.textContent = error instanceof ApiError && error.status === 403
          ? 'У вас нет прав на удаление ключа.'
          : 'Не удалось удалить ключ. Обновите каталог и повторите попытку.';
        deleteError.hidden = false;
      }
      return;
    }
  } finally {
    deletingKeyId = undefined;
    deleteButton.disabled = false;
    if (selectedKey?.id === key.id) {
      editButton.disabled = false;
    }
  }
  if (detailRequest === version) { dialog.close(); }
  keys = keys.filter((entry) => entry.id !== key.id);
  refreshFilters();
  renderCatalog();
  saveFeedback.textContent = 'Ключ удалён.';
}

/**
 * Применяет изменения областей к списку и к фильтру по идентификатору.
 * @param next Актуальные области из API.
 */
function updateScopes(next: OnlineConfScope[]): void {
  if (!loadedCatalog) { return; }
  const selected = loadedCatalog.scopes.find((entry) => entry.name === scope.value)?.id;
  const names = new Map(next.map((entry) => [entry.id, entry.name]));
  loadedCatalog.scopes = next;
  createButton.hidden = creatableScopes('config').length + creatableScopes('flag').length === 0;
  keys = keys.flatMap((key) => {
    const name = key.scopeId === undefined ? key.scope : names.get(key.scopeId);
    return name === undefined ? [] : [{ ...key, scope: name }];
  });
  refreshFilters();
  if (selected !== undefined) { scope.value = names.get(selected) ?? ''; }
  renderCatalog();
}

/**
 * Открывает форму с учётом текущих фильтров.
 * @param key Ключ для редактирования или `undefined` при создании.
 */
function editKey(key?: OnlineConfKey): void {
  saveFeedback.textContent = '';
  openEditor({
    key, scope: scope.value, kind: kind === 'flag' ? 'flag' : 'config',
    scopes: { config: creatableScopes('config'), flag: creatableScopes('flag') },
    canSetOverridesInScope: (name) => {
      const scopeId = loadedCatalog?.scopes.find((entry) => entry.name === name)?.id;
      if (scopeId === undefined) { return false; }
      const flag = { scopeId, kind: 'flag' } as const;
      return allows('read', flag) && allows('update', flag);
    },
  });
}

/**
 * Заменяет сохранённый ключ в памяти каталога.
 * @param key Ключ из ответа сервера.
 */
function updateKey(key: OnlineConfKey): void {
  if (!allows('read', key)) { return; }
  const index = keys.findIndex((entry) => sameKey(entry, key));
  if (index < 0) { keys.push(key); } else { keys[index] = key; }
}

/**
 * Сохраняет ключ через API OnlineConf.
 * @param key Данные из формы.
 * @param original Сохранённая версия при редактировании.
 * @param pending ID с незавершёнными изменениями.
 * @returns Сохранённый ключ.
 */
async function persistKey(key: OnlineConfKey, original?: OnlineConfKey, pending?: string[]): Promise<OnlineConfKey> {
  if (!loadedCatalog) { throw new Error('Каталог OnlineConf не загружен'); }
  let saved = await saveOnlineConfKey(loadedCatalog, key, original);
  if (!sameKey(key, saved) || key.kind !== saved.kind) { throw new TypeError('API вернул другой ключ OnlineConf'); }

  if (saved.kind === 'flag' && key.kind === 'flag' && key.included_users !== undefined && key.excluded_users !== undefined) {
    try {
      saved = await saveOnlineConfOverrides(saved, key, original?.kind === 'flag' ? original : undefined, pending);
    } catch (error) {
      updateKey(saved);
      refreshFilters();
      renderCatalog();
      throw error;
    }
  }
  updateKey(saved);
  return saved;
}

/**
 * Показывает результат сохранения и возвращает пользователю фокус.
 * @param key Ключ, который только что сохранили.
 */
function showSavedKey(key: OnlineConfKey): void {
  refreshFilters();
  renderCatalog();

  const index = visibleKeys.findIndex((entry) => sameKey(entry, key));
  if (!allows('read', key)) {
    saveFeedback.textContent = 'Ключ сохранён. Для просмотра требуется отдельное право.';
  } else {
    saveFeedback.textContent = index < 0 ? 'Ключ сохранён. Он скрыт текущими фильтрами.' : 'Ключ сохранён.';
  }
  const keyButton = rows.querySelector<HTMLButtonElement>(`[data-key-index="${index}"]`);
  if (keyButton) { keyButton.focus(); } else { createButton.focus({ preventScroll: true }); }
}

/** Загружает ключи и показывает состояние доступа к каталогу. */
async function loadCatalog(): Promise<void> {
  loadMessage.textContent = 'Загружаем ключи…';
  retry.hidden = true;
  signIn.hidden = true;

  try {
    loadedCatalog = await getOnlineConfCatalog();
    keys = loadedCatalog.keys;
  } catch (error) {
    const status = error instanceof ApiError ? error.status : undefined;
    if (status === 401) {
      loadMessage.textContent = 'Войдите, чтобы открыть OnlineConf';
      signIn.hidden = false;
    } else if (status === 403) {
      loadMessage.textContent = 'У вас нет доступа к OnlineConf';
    } else {
      loadMessage.textContent = 'Не удалось загрузить ключи OnlineConf';
      retry.hidden = false;
    }
    return;
  }

  refreshFilters();
  if (loadedCatalog.access.full) {
    enableHistory();
    enableManagement(loadedCatalog.ownerUserId, loadedCatalog.role, updateScopes);
    enablePolicies();
  }
  if (loadedCatalog.role === 'owner') {
    enableAccessManagement(() => ({ scopes: loadedCatalog?.scopes ?? [], keys }));
  }
  loadState.hidden = true;
  createButton.hidden = creatableScopes('config').length + creatableScopes('flag').length === 0;
  catalog.hidden = false;
  renderCatalog();
}

search.addEventListener('input', renderCatalog);
scope.addEventListener('change', renderCatalog);
for (const button of kindButtons) {
  button.addEventListener('click', () => {
    kind = button.dataset.kind as KindFilter;
    renderCatalog();
  });
}

rows.addEventListener('click', (event) => {
  if (!(event.target instanceof HTMLButtonElement)) { return; }
  const key = visibleKeys[Number(event.target.dataset.keyIndex)];
  if (key) { openKey(key); }
});

createButton.addEventListener('click', () => editKey());
deleteButton.addEventListener('click', () => { void removeKey(); });
overrideRetry.addEventListener('click', () => {
  if (selectedKey?.kind === 'flag') { void loadOverrides(selectedKey, detailRequest); }
});
editButton.addEventListener('click', () => {
  if (!selectedKey || !allows('update', selectedKey)) { return; }
  dialog.close();
  editKey(selectedKey);
});
dialog.addEventListener('close', () => { if (!dialog.open) { prepareRollout(); } });

reset.addEventListener('click', () => {
  search.value = '';
  scope.value = '';
  kind = 'all';
  renderCatalog();
  search.focus();
});

retry.addEventListener('click', () => { void loadCatalog(); });
void loadCatalog();
