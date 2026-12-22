/** @param form Форма резюме с общим для импорта и черновика полем навыков. */
export function mountSkillEditor(form: HTMLFormElement): void {
  const field = form.elements.namedItem('skills') as HTMLInputElement;
  const input = form.querySelector<HTMLInputElement>('#resume-skill')!;
  const tags = form.querySelector<HTMLElement>('.skill-editor__tags')!;
  const add = form.querySelector<HTMLButtonElement>('[data-add-skill]')!;
  let names: string[] = [];

  const render = (): void => {
    tags.replaceChildren();
    for (const name of names) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip';
      button.textContent = name + ' ×';
      button.setAttribute('aria-label', 'Удалить навык «' + name + '»');
      button.addEventListener('click', () => {
        names = names.filter((item) => item !== name);
        save();
        input.focus();
      });
      tags.append(button);
    }
  };
  const save = (): void => {
    field.value = names.join(', ');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const restore = (): void => {
    names = field.value.split(',').map((name) => name.trim()).filter(Boolean);
    render();
  };
  const commit = (): void => {
    if (!input.value) { return; }
    for (const item of input.value.split(',')) {
      const name = item.trim();
      if (name && !names.some((existing) => existing.toLowerCase() === name.toLowerCase())) { names.push(name); }
    }
    input.value = '';
    save();
  };
  field.addEventListener('input', restore);
  input.addEventListener('keydown', (event) => {
    if (!event.isComposing && (event.key === 'Enter' || event.key === ',')) {
      event.preventDefault();
      commit();
    }
  });
  input.addEventListener('blur', commit);
  add.addEventListener('click', () => { commit(); input.focus(); });
  restore();
}
