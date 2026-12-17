import { countCharacters } from '@hirenoon/validation';
import { setFavoriteNote } from '../api';
import { setFieldError, updateTextFields } from './form';
import template from './FavoriteNote.hbs';

const NOTE_LIMIT = 1000;

/** @returns Есть ли несохранённый текст в открытом редакторе заметки. */
export function hasUnsavedNote(): boolean {
  const field = document.querySelector<HTMLTextAreaElement>('.favorite-dialog_note[open] textarea');
  return Boolean(field && field.value !== field.defaultValue);
}

/**
 * @param vacancy Сохранённая вакансия и исходный текст заметки.
 * @param vacancy.id Идентификатор вакансии.
 * @param vacancy.title Название вакансии.
 * @param vacancy.company_name Название компании.
 * @param vacancy.note Сохранённая заметка.
 * @param vacancy.justSaved Предложить заметку сразу после добавления в избранное.
 * @param signal Сигнал ухода со страницы.
 * @param onSave Обновление карточки после подтверждения записи сервером.
 */
export function openFavoriteNote(
  vacancy: { id: number; title: string; company_name?: string; note?: string | null; justSaved?: boolean },
  signal: AbortSignal, onSave: (text: string | null) => void,
): void {
  const wrapper = document.createElement('div');
  const name = [vacancy.title, vacancy.company_name].filter(Boolean).join(' · ');
  wrapper.innerHTML = template({ name, id: vacancy.id, note: vacancy.note, justSaved: vacancy.justSaved });
  const dialog = wrapper.querySelector('dialog')!;
  const note = dialog.querySelector('textarea')!;
  const submit = dialog.querySelector<HTMLButtonElement>('[type="submit"]')!;
  note.defaultValue = vacancy.note ?? '';

  const update = (): void => {
    const error = countCharacters(note.value) > NOTE_LIMIT ? `Сократите заметку до ${NOTE_LIMIT} символов` : '';
    updateTextFields(note.form!, { note: NOTE_LIMIT }, () => error, note);
    if (vacancy.justSaved && !note.value) {
      dialog.querySelector('.field__counter')!.textContent = `До ${NOTE_LIMIT} символов`;
    }
    const empty = !note.value.trim();
    submit.textContent = empty && note.defaultValue ? 'Удалить заметку' : 'Сохранить';
    submit.disabled = Boolean(error) || (empty ? !note.defaultValue : note.value === note.defaultValue);
  };
  note.addEventListener('input', update);
  dialog.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) { return; }
    const text = note.value.trim() ? note.value : null;
    note.readOnly = true;
    submit.disabled = true;
    submit.textContent = text ? 'Сохранение…' : 'Удаление…';
    try {
      await setFavoriteNote(vacancy.id, text, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    } catch {
      if (signal.aborted) { return; }
      update();
      const action = text ? 'сохранить' : 'удалить';
      setFieldError(note, `Не удалось ${action} заметку. Попробуйте ещё раз`);
      return;
    } finally {
      note.readOnly = false;
    }
    if (signal.aborted) { return; }
    dialog.close();
    onSave(text);
  });
  dialog.addEventListener('cancel', (event) => {
    if (note.readOnly) { event.preventDefault(); }
  });
  dialog.addEventListener('click', (event) => {
    if (!note.readOnly && (event.target === dialog || (event.target as Element).closest('button[type="button"]'))) {
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  update();
  document.body.append(dialog);
  dialog.showModal();
}
