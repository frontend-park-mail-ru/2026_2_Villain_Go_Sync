import { countCharacters } from '@hirenoon/validation';
import { getFavoriteVacancies, setFavoriteNote, type FavoriteVacancy } from '../api';
import { bindFavoriteButtons } from '../components/FavoriteButton';
import { setFieldError, updateTextFields } from '../components/form';
import { mountCardImages } from '../components/profile-images';
import type { Page } from '../router';
import { vacancyCard } from './vacancy-card';
import template from './FavoritesPage.hbs';
import results from './FavoritesResults.hbs';
import catalogResults from './VacanciesResults.hbs';

const NOTE_LIMIT = 1000;

/** Избранные вакансии соискателя. */
export default class FavoritesPage implements Page {
  #lifetime = new AbortController();
  #request?: AbortController;
  #vacancies: FavoriteVacancy[] = [];
  #dialog!: HTMLDialogElement;
  #note!: HTMLTextAreaElement;
  #submit!: HTMLButtonElement;
  #editingId?: number;
  #query!: HTMLInputElement;
  #results!: HTMLElement;
  #syncFavorites!: () => void;

  /**
   * @param container Контейнер страницы.
   */
  render(container: HTMLElement): void {
    container.innerHTML = template();
    this.#query = container.querySelector('input')!;
    this.#results = container.querySelector('.vacancies__results')!;
    this.#bindNoteEditor(container.querySelector('dialog')!);
    const { signal } = this.#lifetime;
    this.#syncFavorites = bindFavoriteButtons(this.#results, signal, (id, saved) => {
      if (saved || this.#request) { void this.#load(); return; }
      this.#vacancies = this.#vacancies.filter((item) => item.id !== id);
      this.#renderList();
    });
    this.#query.addEventListener('input', () => this.#renderList());
    this.#results.addEventListener('click', (event) => {
      const target = event.target as Element;
      const edit = target.closest<HTMLButtonElement>('[data-edit-note]');
      if (edit) {
        const vacancy = this.#vacancies.find((item) => item.id === Number(edit.dataset.editNote));
        if (!vacancy) { return; }
        this.#editingId = vacancy.id;
        const name = [vacancy.title, vacancy.company_name].filter(Boolean).join(' · ');
        this.#dialog.querySelector('.favorite-dialog__name')!.textContent = name;
        this.#note.defaultValue = vacancy.note ?? '';
        this.#note.value = this.#note.defaultValue;
        this.#updateNote();
        this.#dialog.showModal();
        return;
      }
      if (target.closest('[data-action="retry"]')) { void this.#load(); }
      if (target.closest('[data-reset]')) {
        this.#query.value = '';
        this.#renderList();
        this.#query.focus();
      }
    });
    void this.#load();
  }

  /** @returns Есть ли несохранённый текст в открытом редакторе. */
  hasUnsavedChanges(): boolean {
    return this.#dialog.open && this.#note.value !== this.#note.defaultValue;
  }

  /** @param dialog Окно редактора, общее для всех карточек избранного. */
  #bindNoteEditor(dialog: HTMLDialogElement): void {
    this.#dialog = dialog;
    this.#note = dialog.querySelector('textarea')!;
    this.#submit = dialog.querySelector('button[type="submit"]')!;
    this.#note.addEventListener('input', () => this.#updateNote());
    dialog.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.#saveNote();
    });
    dialog.addEventListener('cancel', (event) => {
      if (this.#note.readOnly) { event.preventDefault(); }
    });
    dialog.addEventListener('click', (event) => {
      const target = event.target as Element;
      if (!this.#note.readOnly && (target === dialog || target.closest('button[type="button"]'))) {
        dialog.close();
      }
    });
  }

  /** Обновляет подсказку, счётчик и действие для пустой или заполненной заметки. */
  #updateNote(): void {
    const note = this.#note;
    const error = countCharacters(note.value) > NOTE_LIMIT ? `Сократите заметку до ${NOTE_LIMIT} символов` : '';
    updateTextFields(note.form!, { note: NOTE_LIMIT }, () => error, note);
    const empty = !note.value.trim();
    this.#submit.textContent = empty && note.defaultValue ? 'Удалить заметку' : 'Сохранить';
    this.#submit.disabled = Boolean(error) || (empty ? !note.defaultValue : note.value === note.defaultValue);
  }

  /** Обновляет карточку только после подтверждения записи или удаления сервером. */
  async #saveNote(): Promise<void> {
    const id = this.#editingId;
    if (!id || this.#submit.disabled) { return; }
    const { signal } = this.#lifetime;
    const text = this.#note.value.trim() ? this.#note.value : null;
    this.#note.readOnly = true;
    this.#submit.disabled = true;
    this.#submit.textContent = text ? 'Сохранение…' : 'Удаление…';
    try {
      await setFavoriteNote(id, text, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    } catch {
      if (signal.aborted) { return; }
      this.#updateNote();
      const action = text ? 'сохранить' : 'удалить';
      setFieldError(this.#note, `Не удалось ${action} заметку. Попробуйте ещё раз`);
      return;
    } finally {
      this.#note.readOnly = false;
    }
    if (signal.aborted) { return; }
    this.#dialog.close();
    const vacancy = this.#vacancies.find((item) => item.id === id);
    if (vacancy) { vacancy.note = text; }
    if (this.#request) { void this.#load(); return; }
    const preview = this.#results.querySelector(`[data-edit-note="${id}"] + .vacancy-note__text`);
    if (preview) { preview.textContent = text; }
  }

  /** Отменяет запросы и подписки страницы. */
  destroy(): void {
    this.#lifetime.abort();
    this.#request?.abort();
  }

  /** Загружает избранное соискателя вместе с данными вакансий. */
  async #load(): Promise<void> {
    this.#request?.abort();
    this.#request = new AbortController();
    const { signal } = this.#request;
    this.#query.hidden = true;
    try {
      this.#results.innerHTML = catalogResults({ isLoading: true, skeletons: Array.from({ length: 6 }) });
      this.#vacancies = await getFavoriteVacancies(signal);
      if (signal.aborted) { return; }
      this.#renderList();
    } catch {
      if (signal.aborted) { return; }
      this.#results.innerHTML = catalogResults({ error: 'Не удалось загрузить избранное. Попробуйте ещё раз.' });
    } finally {
      if (!signal.aborted) { this.#request = undefined; }
    }
  }

  /** Фильтрует сохранённые вакансии по названию и компании. */
  #renderList(): void {
    this.#query.hidden = !this.#vacancies.length;
    if (this.#query.hidden) { this.#query.value = ''; }
    const query = this.#query.value.trim().toLowerCase();
    const vacancies = this.#vacancies.filter((item) =>
      [item.title, item.company_name].some((text) => text?.toLowerCase().includes(query)),
    ).map((item) => ({ ...vacancyCard(item), isFavorite: true, isSavedCard: true, note: item.note }));
    this.#results.innerHTML = results({ vacancies, hasQuery: Boolean(query) });
    this.#syncFavorites();
    mountCardImages(this.#results);
  }
}
