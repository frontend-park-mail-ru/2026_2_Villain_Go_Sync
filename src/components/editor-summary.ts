/**
 * Обновляет вычисляемые поля сводки и список тегов.
 * @param form Форма документа.
 * @param values Подписи к полям сводки.
 * @param tags Теги бокового предпросмотра.
 */
export function updateEditorSummary(form: HTMLFormElement, values: Record<string, string>, tags: string[]): void {
  for (const element of form.querySelectorAll<HTMLElement>('[data-summary]')) {
    const value = values[element.dataset.summary!];
    const optional = element.hasAttribute('data-summary-optional');
    element.textContent = value || (optional ? '' : '—');
    if (optional) { element.hidden = !value; }
  }
  const list = form.querySelector<HTMLElement>('[data-summary-tags]')!;
  list.replaceChildren(...tags.map((tag) => {
    const item = document.createElement('li');
    item.className = 'chip';
    item.textContent = tag;
    return item;
  }));
  list.hidden = tags.length === 0;
}
