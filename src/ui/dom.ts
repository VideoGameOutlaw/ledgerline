/** Small DOM helpers. */
type Attrs = Record<string, string | boolean | ((e: Event) => void)>;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === 'function') e.addEventListener(k, v);
    else if (typeof v === 'boolean') { if (v) e.setAttribute(k, ''); } else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
}
export const button = (label: string, title: string, f: () => void): HTMLButtonElement => h('button', { type: 'button', title, click: f }, label);

export type MenuItem = { label: string; run: () => void } | null;
let open: HTMLElement | null = null;
export function closeMenu(): void { open?.remove(); open = null; }
/** A menu that the arrow keys walk and Escape closes. */
export function menu(x: number, y: number, items: MenuItem[], back?: HTMLElement): void {
  closeMenu();
  const m = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) m.append(it ? h('button', { role: 'menuitem', type: 'button', click: () => { closeMenu(); it.run(); } }, it.label) : h('hr'));
  m.addEventListener('keydown', e => {
    const bs = [...m.querySelectorAll('button')], i = bs.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { bs[(i + 1) % bs.length].focus(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { bs[(i - 1 + bs.length) % bs.length].focus(); e.preventDefault(); }
    if (e.key === 'Escape') { closeMenu(); back?.focus(); e.preventDefault(); }
  });
  document.body.append(m);
  m.style.left = `${Math.max(4, Math.min(x, window.innerWidth - m.offsetWidth - 4))}px`;
  m.style.top = `${Math.max(4, Math.min(y, window.innerHeight - m.offsetHeight - 4))}px`;
  open = m;
  m.querySelector('button')?.focus();
}
document.addEventListener('pointerdown', e => { if (open && !open.contains(e.target as Node)) closeMenu(); }, true);
