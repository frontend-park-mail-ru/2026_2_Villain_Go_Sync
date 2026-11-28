import { advancedError, approveRollout, cancelRollout, getPolicies, getRollout, startRollout, type Rollout } from './advanced-api';
import type { OnlineConfFlag } from './keys';
import { getOnlineConfFlag } from './onlineconf-api';

const panel = document.querySelector<HTMLElement>('#flag-rollout')!;
const status = document.querySelector<HTMLElement>('#flag-rollout-status')!;
const steps = document.querySelector<HTMLOListElement>('#flag-rollout-steps')!;
const starter = document.querySelector<HTMLElement>('#flag-rollout-start')!;
const policy = document.querySelector<HTMLSelectElement>('#flag-rollout-policy')!;
const launch = document.querySelector<HTMLButtonElement>('#flag-rollout-launch')!;
const approve = document.querySelector<HTMLButtonElement>('#flag-rollout-approve')!;
const cancel = document.querySelector<HTMLButtonElement>('#flag-rollout-cancel')!;
const errorMessage = document.querySelector<HTMLElement>('#flag-rollout-error')!;
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });

interface Actions {
  canUpdate: boolean;
  canApprove: boolean;
  onFlag: (flag: OnlineConfFlag) => void;
}

interface PanelState {
  id: number;
  flag: OnlineConfFlag;
  actions: Actions;
  rollout: Rollout | null;
  timer?: number;
  busy: boolean;
  read?: AbortController;
  readError?: string;
  commandError?: string;
  loaded: boolean;
}

let current: PanelState | undefined;

/**
 * Отменяет чтение, относящееся к старому состоянию карточки.
 * @param state Состояние карточки.
 */
function cancelRead(state: PanelState): void {
  state.read?.abort();
  state.read = undefined;
}

/**
 * Показывает ошибку команды или текущего опроса.
 * @param state Состояние открытой карточки.
 */
function renderError(state: PanelState): void {
  const message = state.commandError ?? state.readError;
  errorMessage.hidden = message === undefined;
  errorMessage.textContent = message ?? '';
}

/**
 * Показывает статус и переходы, которыми может управлять пользователь.
 * @param state Состояние открытой карточки.
 */
function render(state: PanelState): void {
  const { rollout, actions, flag } = state;
  renderError(state);
  const running = rollout?.status === 'running';
  starter.hidden = running || !actions.canUpdate || !flag.enabled || flag.rollout >= 100;
  launch.disabled = state.busy || !state.loaded || !policy.value;
  approve.hidden = !running || rollout.approved_by !== null || !actions.canApprove;
  cancel.hidden = !running || !actions.canUpdate;
  approve.disabled = cancel.disabled = state.busy;
  steps.replaceChildren(...(rollout?.steps ?? []).map((step, index) => {
    const item = document.createElement('li');
    const description = index < rollout!.next_step ? ' · пройден'
      : index === rollout!.next_step && running ? ' · следующий' : '';
    item.textContent = `${step.percentage}% · задержка ${step.wait_seconds} сек${description}`;
    return item;
  }));

  if (running && rollout.due_at) {
    const due = dateFormat.format(new Date(rollout.due_at));
    const approval = rollout.approved_by === null ? 'Нужно подтверждение.' : `Подтвердил пользователь #${rollout.approved_by}.`;
    status.textContent = `${rollout.policy_name} · следующий этап не раньше ${due}. ${approval}`;
  } else if (rollout?.status === 'completed') {
    status.textContent = `${rollout.policy_name} · раскатка завершена.`;
  } else if (rollout?.status === 'canceled') {
    status.textContent = `${rollout.policy_name} · раскатка остановлена.`;
  } else {
    status.textContent = flag.enabled ? 'Раскатка ещё не запущена.' : 'Включите флаг, чтобы запустить раскатку.';
  }
}

/**
 * Обновляет процент и статус с Backend, пока карточка открыта.
 * @param state Состояние открытой карточки.
 */
async function refresh(state: PanelState): Promise<void> {
  if (state.read || state.busy || current !== state) { return; }
  const read = new AbortController();
  state.read = read;
  const signal = AbortSignal.any([read.signal, AbortSignal.timeout(10_000)]);
  try {
    const [flag, rollout] = await Promise.all([getOnlineConfFlag(state.id, signal), getRollout(state.id, signal)]);
    if (current !== state || state.read !== read) { return; }
    state.flag = flag;
    state.rollout = rollout;
    state.loaded = true;
    state.readError = undefined;
    state.actions.onFlag(flag);
    render(state);
  } catch (error) {
    if (current !== state || state.read !== read) { return; }
    state.readError = advancedError(error, 'Не удалось обновить состояние раскатки.');
    renderError(state);
  } finally {
    if (state.read === read) { cancelRead(state); }
  }
}

/**
 * Открывает состояние раскатки для текущей карточки и подписывается на обновления.
 * @param flag Флаг из каталога. Отсутствие означает закрытие карточки.
 * @param actions Права и обработчик обновления флага.
 */
export function prepareRollout(flag?: OnlineConfFlag, actions?: Actions): void {
  if (current) {
    window.clearInterval(current.timer);
    cancelRead(current);
  }
  current = undefined;
  panel.hidden = flag?.id === undefined || actions === undefined;
  if (flag?.id === undefined || actions === undefined) { return; }

  const state: PanelState = {
    id: flag.id, flag, actions, rollout: null, loaded: false, busy: false,
  };
  current = state;
  status.textContent = 'Загружаем этапы…';
  steps.replaceChildren();
  errorMessage.hidden = starter.hidden = approve.hidden = cancel.hidden = true;
  policy.replaceChildren(new Option('Выберите регламент', ''));
  state.timer = window.setInterval(() => { void refresh(state); }, 2500);
  void refresh(state);
  if (actions.canUpdate) {
    void getPolicies().then((policies) => {
      if (current !== state) { return; }
      policy.replaceChildren(new Option(policies.length ? 'Выберите регламент' : 'Нет регламентов', ''),
        ...policies.map((entry) => new Option(entry.name, String(entry.id))));
      if (state.loaded) { render(state); }
    }).catch((error: unknown) => {
      if (current !== state) { return; }
      state.commandError = advancedError(error, 'Не удалось загрузить регламенты.');
      renderError(state);
    });
  }
}

/**
 * Обновляет карточку после команды изменения раскатки.
 * @param state Состояние открытой карточки.
 * @param operation Команда для Backend.
 */
async function change(state: PanelState, operation: () => Promise<Rollout>): Promise<void> {
  if (state.busy) { return; }
  state.busy = true;
  cancelRead(state);
  state.commandError = undefined;
  state.readError = undefined;
  render(state);
  try {
    state.rollout = await operation();
  } catch (error) {
    if (current !== state) { return; }
    state.commandError = advancedError(error, 'Не удалось изменить раскатку.');
  } finally {
    state.busy = false;
    if (current === state) {
      render(state);
      void refresh(state);
    }
  }
}

policy.addEventListener('change', () => { if (current) { render(current); } });
launch.addEventListener('click', () => {
  const state = current;
  const policyId = Number(policy.value);
  if (state && policyId) { void change(state, () => startRollout(state.id, policyId)); }
});
approve.addEventListener('click', () => {
  const state = current;
  const rollout = state?.rollout;
  if (state && rollout) { void change(state, () => approveRollout(rollout)); }
});
cancel.addEventListener('click', () => {
  const state = current;
  const rollout = state?.rollout;
  if (state && rollout && window.confirm('Остановить переходы? Текущий процент сохранится.')) {
    void change(state, () => cancelRollout(rollout));
  }
});
