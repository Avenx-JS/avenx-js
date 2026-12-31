/**
 * A plain custom element, as a design system would ship it: it takes an array through a
 * setter, renders it, and reports a choice with a CustomEvent.
 */
class DataList extends HTMLElement {
  #rows = [];
  #writes = 0;

  /** @param {Array<{id: number, label: string}>} rows - The rows. */
  set rows(rows) {
    this.#rows = rows ?? [];
    this.#writes++;
    this.setAttribute('role', 'group');
    this.replaceChildren(
      ...this.#rows.map((row) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = row.label;
        button.addEventListener('click', () => {
          this.dispatchEvent(new CustomEvent('row-select', { detail: row, bubbles: true }));
        });
        return button;
      }),
    );
    this.dataset.writes = this.#writes;
  }

  /** @returns {Array<{id: number, label: string}>} The rows. */
  get rows() {
    return this.#rows;
  }
}

customElements.define('data-list', DataList);

/** Defines `<late-list>`, which the page has rendered already. */
export function defineLateList() {
  if (!customElements.get('late-list')) customElements.define('late-list', class extends DataList {});
}
