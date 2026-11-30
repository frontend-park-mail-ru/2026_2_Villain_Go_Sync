import type { DetailRecord, Seeker } from '../api';
import { getRequiredProfile } from '../profile-required';
import { experienceRecords } from './career-view';
import { mountEditorDetails, readEditorDetails } from './editor-details';
import { showToast } from './toast';
import template from './ResumeProfilePicker.hbs';

type Option = { title: string; caption?: string; text?: string; record: DetailRecord };
type Group = { name: keyof Pick<Seeker, 'experience_items' | 'education_items' | 'skills' | 'projects'>; title: string; options: Option[] };

/**
 * @param profile Сохранённые данные соискателя.
 * @param career Открыт выбор опыта и образования.
 * @returns Группы с доступными для копирования записями.
 */
function profileGroups(profile: Seeker, career: boolean): Group[] {
  const groups: Group[] = career ? [
    { name: 'experience_items', title: 'Опыт работы', options: (profile.experience_items ?? []).flatMap((record) => {
      const display = experienceRecords([record])[0];
      return display?.title ? [{ ...display, record }] : [];
    }) },
    { name: 'education_items', title: 'Образование', options: (profile.education_items ?? []).map((record) => {
      const [institution, specialization, type, year] = [record.institution, record.specialization, record.record_type, record.completion_year]
        .map((value) => String(value ?? '').trim());
      const title = institution || specialization || type || (year ? 'Образование' : '');
      const caption = [specialization, type, year].filter((value) => value && value !== title).join(' · ');
      return { title, caption, record };
    }) },
  ] : [
    { name: 'skills', title: 'Навыки', options: (profile.skills ?? []).map(({ name }) => ({ title: name, record: { name } })) },
    { name: 'projects', title: 'Проекты', options: (profile.projects ?? []).map((record) => {
      const [name, url, description] = [record.title, record.url, record.description].map((value) => String(value ?? '').trim());
      const title = name || url || description;
      return { title, caption: description === title ? '' : description, record };
    }) },
  ];
  return groups.map((group) => ({ ...group, options: group.options.filter(({ title }) => title.trim()) }))
    .filter(({ options }) => options.length);
}

/**
 * Подключает выбор записей профиля без отправки формы и без изменения профиля.
 * @param form Форма создания или редактирования резюме.
 * @param writers Добавление записей в существующие группы редактора.
 * @param signal Сигнал ухода со страницы.
 * @returns Закрытие выбора при переходе между шагами формы.
 */
export function mountResumeProfileImport(
  form: HTMLFormElement, writers: ReturnType<typeof mountEditorDetails>, signal: AbortSignal,
): () => void {
  const picker = form.querySelector<HTMLElement>('[data-resume-picker]')!;
  const importActions = form.querySelector<HTMLElement>('[data-profile-actions]')!;
  const normalActions = form.querySelector<HTMLElement>('[data-resume-actions]')!;
  const apply = importActions.querySelector<HTMLButtonElement>('[data-profile-apply]')!;
  let opener: HTMLButtonElement | null = null;
  let groups: Group[] = [];
  let pending: AbortController | null = null;

  const close = (restore: boolean): void => {
    pending?.abort();
    pending = null;
    if (restore && opener) {
      opener.closest<HTMLElement>('[data-panel]')!.hidden = false;
      opener.focus({ preventScroll: true });
    }
    opener = null;
    picker.hidden = importActions.hidden = true;
    normalActions.hidden = false;
    groups = [];
  };

  const open = async (button: HTMLButtonElement): Promise<void> => {
    pending?.abort();
    const request = new AbortController();
    pending = request;
    const requestSignal = AbortSignal.any([signal, request.signal]);
    opener = button;
    const career = button.dataset.profileSection === 'career';
    const title = career ? 'Выберите опыт и образование' : 'Выберите навыки и проекты';
    button.closest<HTMLElement>('[data-panel]')!.hidden = true;
    picker.hidden = importActions.hidden = false;
    normalActions.hidden = apply.disabled = true;
    groups = [];
    picker.innerHTML = template({ title, message: 'Загружаем профиль…' });
    picker.querySelector<HTMLElement>('h2')!.focus({ preventScroll: true });
    try {
      const profile = await getRequiredProfile('seeker', requestSignal);
      if (requestSignal.aborted) { return; }
      groups = profile && 'first_name' in profile ? profileGroups(profile, career) : [];
      picker.innerHTML = template({ title, groups, message: 'В профиле нет записей для этого раздела.' });
    } catch {
      if (requestSignal.aborted) { return; }
      picker.innerHTML = template({ title, message: 'Не удалось загрузить профиль.', retry: true });
    } finally {
      if (pending === request) { pending = null; }
    }
    picker.querySelector<HTMLElement>('h2')!.focus({ preventScroll: true });
  };

  picker.addEventListener('change', () => {
    apply.disabled = !picker.querySelector('input:checked');
    for (const fieldset of picker.querySelectorAll('fieldset')) {
      const count = fieldset.querySelectorAll('input:checked').length;
      fieldset.querySelector('[data-profile-count]')!.textContent = `Выбрано ${count} из ${fieldset.querySelectorAll('input').length}`;
    }
  });
  form.addEventListener('submit', (event) => {
    if (opener) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, { capture: true });
  form.addEventListener('click', (event) => {
    const target = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!target) { return; }
    if (target.hasAttribute('data-profile-section')) { void open(target); return; }
    if (target.hasAttribute('data-profile-retry') && opener) { void open(opener); return; }
    if (target.hasAttribute('data-profile-back')) { close(true); return; }
    if (target !== apply || apply.disabled || !opener) { return; }

    let added = 0;
    let limited = false;
    for (const { name, options } of groups) {
      const selected = [...picker.querySelectorAll<HTMLInputElement>(`[data-profile-group="${name}"]:checked`)]
        .map((input) => options[Number(input.value)].record);
      if (!selected.length) { continue; }
      if (name === 'skills') {
        const field = form.elements.namedItem('skills') as HTMLInputElement;
        const existing = readEditorDetails(form).skills as { name: string }[];
        const names = new Map(existing.map(({ name }) => [name.toLowerCase(), name]));
        for (const record of selected) {
          const skill = String(record.name).trim();
          const key = skill.toLowerCase();
          if (!names.has(key)) { names.set(key, skill); added++; }
        }
        field.value = [...names.values()].join(', ');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        const result = writers.get(name)!(selected);
        added += result.added;
        limited ||= result.limited;
      }
    }
    close(true);
    if (limited) {
      showToast(added ? 'Часть записей не поместилась. В резюме достигнут лимит.' : 'В резюме достигнут лимит записей.', 'error');
    } else {
      showToast(added ? 'Выбранные записи добавлены в резюме' : 'Выбранные записи уже есть в резюме');
    }
  });

  return () => close(false);
}
