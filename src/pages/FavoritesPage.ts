import { getFavoriteVacancies, type FavoriteVacancy } from '../api';
import { bindFavoriteButtons } from '../components/FavoriteButton';
import { hasUnsavedNote, openFavoriteNote } from '../components/FavoriteNote';
import { mountCardImages } from '../components/profile-images';
import type { Page } from '../router';
import { vacancyCard } from './vacancy-card';
import template from './FavoritesPage.hbs';
import results from './FavoritesResults.hbs';
import catalogResults from './VacanciesResults.hbs';

/** Избранные вакансии соискателя. */
export default class FavoritesPage implements Page {
  #lifetime = new AbortController();
  #request?: AbortController;
  #vacancies: FavoriteVacancy[] = [];
  hasUnsavedChanges = hasUnsavedNote;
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
        openFavoriteNote(vacancy, signal, (text) => {
          if (this.#request) { void this.#load(); return; }
          const current = this.#vacancies.find((item) => item.id === vacancy.id);
          if (!current) { return; }
          current.note = text;
          const preview = this.#results.querySelector(`[data-edit-note="${current.id}"] + .vacancy-note__text`);
          if (preview) { preview.textContent = text; }
        });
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
