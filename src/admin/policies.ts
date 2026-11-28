import { advancedError, deletePolicy, getPolicies, savePolicy, type Policy, type Step } from './advanced-api';

const open = document.querySelector<HTMLButtonElement>('#open-policies')!;
const dialog = document.querySelector<HTMLDialogElement>('#policy-dialog')!;
const form = document.querySelector<HTMLFormElement>('#policy-form')!;
const fields = document.querySelector<HTMLFieldSetElement>('#policy-fields')!;
const select = document.querySelector<HTMLSelectElement>('#policy-select')!;
const name = document.querySelector<HTMLInputElement>('#policy-name')!;
const rows = document.querySelector<HTMLElement>('#policy-steps')!;
const add = document.querySelector<HTMLButtonElement>('#policy-add-step')!;
const remove = document.querySelector<HTMLButtonElement>('#policy-delete')!;
const status = document.querySelector<HTMLElement>('#policy-status')!;
const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;

let policies: Policy[] = [];
let busy = false;

/**
 * Считывает поля этапов с сохранением порядка.
 * @returns Этапы из формы.
 */
function readSteps(): Step[] {
  return [...rows.querySelectorAll('.policy-step')].map((row) => ({
    percentage: row.querySelector<HTMLInputElement>('[data-percentage]')!.valueAsNumber,
    wait_seconds: row.querySelector<HTMLInputElement>('[data-wait]')!.valueAsNumber,
  }));
}

/**
 * Формирует поля и кнопку удаления для каждого этапа.
 * @param steps Этапы для отображения.
 */
function renderSteps(steps: Step[]): void {
  rows.replaceChildren(...steps.map((step, index) => {
    const row = document.createElement('div');
    row.className = 'policy-step';
    const percentLabel = document.createElement('label');
    percentLabel.className = 'editor-field';
    percentLabel.append(`Этап ${index + 1}, %`);
    const percentage = document.createElement('input');
    percentage.type = 'number';
    percentage.min = '1';
    percentage.max = '100';
    percentage.required = true;
    percentage.dataset.percentage = '';
    percentage.value = Number.isFinite(step.percentage) ? String(step.percentage) : '';
    percentLabel.append(percentage);

    const waitLabel = document.createElement('label');
    waitLabel.className = 'editor-field';
    waitLabel.append('Задержка, сек');
    const wait = document.createElement('input');
    wait.type = 'number';
    wait.min = index === 0 ? '0' : '1';
    wait.max = '2147483647';
    wait.required = true;
    wait.dataset.wait = '';
    wait.value = Number.isFinite(step.wait_seconds) ? String(step.wait_seconds) : '';
    waitLabel.append(wait);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary-button';
    button.textContent = 'Убрать';
    button.disabled = steps.length <= 2;
    button.setAttribute('aria-label', `Убрать этап ${index + 1}`);
    button.addEventListener('click', () => renderSteps(readSteps().filter((_, position) => position !== index)));
    row.append(percentLabel, waitLabel, button);
    return row;
  }));
}

/** Заполняет редактор выбранным регламентом. */
function renderPolicy(): void {
  const policy = policies.find((entry) => entry.id === Number(select.value));
  name.value = policy?.name ?? '';
  renderSteps(policy?.steps ?? [{ percentage: 10, wait_seconds: 0 }, { percentage: 100, wait_seconds: 60 }]);
  remove.hidden = policy === undefined;
}

/**
 * Обновляет список регламентов и выбранную запись.
 * @param id Идентификатор выбранного регламента.
 */
function renderPolicies(id?: number): void {
  select.replaceChildren(new Option('Новый регламент', ''), ...policies.map((entry) => new Option(entry.name, String(entry.id))));
  select.value = id === undefined ? '' : String(id);
  renderPolicy();
}

/**
 * Блокирует форму на время запроса и показывает результат.
 * @param operation Действие с регламентом.
 * @param success Сообщение после успешного сохранения.
 */
async function perform(operation: () => Promise<void>, success = ''): Promise<void> {
  if (busy) { return; }
  busy = fields.disabled = submit.disabled = remove.disabled = true;
  status.textContent = 'Подождите…';
  try {
    await operation();
    status.textContent = success;
  } catch (error) {
    status.textContent = advancedError(error, 'Не удалось выполнить действие. Повторите попытку.');
  } finally {
    busy = fields.disabled = submit.disabled = remove.disabled = false;
  }
}

/** Показывает управление регламентами пользователю с глобальными правами. */
export function enablePolicies(): void {
  open.hidden = false;
  open.addEventListener('click', () => {
    dialog.showModal();
    void perform(async () => {
      policies = await getPolicies();
      renderPolicies();
    });
  });
}

select.addEventListener('change', renderPolicy);
add.addEventListener('click', () => {
  const steps = readSteps();
  const position = steps.length - 1;
  const lower = steps[position - 1]?.percentage ?? 0;
  const upper = steps[position]?.percentage ?? 100;
  steps.splice(position, 0, { percentage: Math.floor((lower + upper) / 2), wait_seconds: 60 });
  renderSteps(steps);
  rows.querySelectorAll<HTMLInputElement>('[data-percentage]')[position]?.focus();
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const steps = readSteps();
  if (steps.at(-1)?.percentage !== 100 || steps.some((step, i) => i > 0 && step.percentage <= steps[i - 1].percentage)) {
    status.textContent = 'Проценты должны идти по возрастанию, последний этап — 100%.';
    return;
  }
  void perform(async () => {
    const saved = await savePolicy({ name: name.value.trim(), steps }, Number(select.value) || undefined);
    policies = [...policies.filter((entry) => entry.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name));
    renderPolicies(saved.id);
  }, 'Регламент сохранён.');
});

remove.addEventListener('click', () => {
  const id = Number(select.value);
  if (!id || !window.confirm(`Удалить регламент «${name.value}»? Запущенные раскатки продолжатся по сохранённым этапам.`)) { return; }
  void perform(async () => {
    await deletePolicy(id);
    policies = policies.filter((entry) => entry.id !== id);
    renderPolicies();
  }, 'Регламент удалён.');
});
