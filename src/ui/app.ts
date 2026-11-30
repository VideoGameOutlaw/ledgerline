/** The application shell: grid input, editing, menus and panels around one workbook. */
import { a1, colName, MAX_COLS, MAX_ROWS, parseRect, quoteSheet, rectA1, type Rect } from '../core/address.ts';
import { CellError } from '../core/value.ts';
import { generalCell } from '../core/decimal.ts';
import type { Style } from '../engine/style.ts';
import { openSample, SAMPLES } from '../books/index.ts';
import { Workbook } from '../engine/workbook.ts';
import { fillRange } from '../tools/fill.ts';
import { listChoices, validate, validationAt } from '../tools/rules.ts';
import { drawChart } from './chart.ts';
import { paste, toClip, type Clip } from './clipboard.ts';
import { button, closeMenu, h, menu, type MenuItem } from './dom.ts';
import { describeCell, Editor, paintFormula } from './editor.ts';
import { openFile, saveFile } from './files.ts';
import { Grid, type Arrow } from './grid.ts';
import { HEAD_H, HEAD_W } from './layout.ts';
import { Panels } from './panels.ts';

type Drag = { k: 'select' | 'point' | 'fill' | 'rows' | 'cols'; r: number; c: number } | { k: 'colw'; c: number; x: number; w: number } | { k: 'rowh'; r: number; y: number; h: number } | { k: 'vbar' | 'hbar'; off: number } | { k: 'pan'; x: number; y: number; px: number; py: number; moved: boolean; vx: number; vy: number; t: number };

export class App {
  book: Workbook;
  sheet = 1;
  readonly grid: Grid;
  readonly editor: Editor;
  readonly panels: Panels;
  private readonly keys: HTMLTextAreaElement;
  private readonly box: HTMLElement;
  private readonly name: HTMLInputElement;
  private readonly tabs: HTMLElement;
  private readonly status: HTMLElement;
  private readonly a11y: HTMLElement;
  private readonly live: HTMLElement;
  private readonly cellWrap: HTMLElement;
  private readonly pick: HTMLSelectElement;
  private readonly charts = new Map<number, HTMLElement>();
  private clip: Clip | null = null;
  private drag: Drag | null = null;
  private editCell: { sheet: number; r: number; c: number } | null = null;
  private point: { r: number; c: number; r0: number; c0: number } | null = null;
  private wave = 0;
  showDeps = false;
  watchWave = false;

  constructor(root: HTMLElement) {
    this.book = openSample('loan').book;
    const fwrap = h('div', { class: 'fwrap' });
    this.cellWrap = h('div', { class: 'cellwrap', hidden: true });
    this.name = h('input', { class: 'namebox', 'aria-label': 'Name box: current cell or selection', spellcheck: 'false' });
    this.keys = h('textarea', { class: 'keys', 'aria-label': 'Sheet', autocapitalize: 'off', autocomplete: 'off', inputmode: 'none', spellcheck: 'false' });
    this.a11y = h('div', { class: 'sr', role: 'grid', id: 'a11ygrid', 'aria-label': 'Spreadsheet' });
    this.live = h('div', { class: 'sr', 'aria-live': 'polite' });
    this.box = h('div', { class: 'gridbox' }, this.keys, this.a11y, this.live, this.cellWrap);
    this.tabs = h('div', { class: 'tabs', role: 'tablist' });
    this.status = h('div', { class: 'status' });
    this.pick = h('select', { 'aria-label': 'Sample workbook', change: () => this.open(this.pick.value) }, ...SAMPLES.map(s => h('option', { value: s.id }, s.name)), h('option', { value: 'blank' }, 'Blank book'), h('option', { value: 'file', hidden: true }, 'Opened file'));
    const side = h('aside', { class: 'side', hidden: true });
    this.grid = new Grid(this.box, this.book);
    this.editor = new Editor(fwrap, this.cellWrap, this.book, () => this.editCell?.sheet ?? this.sheet);
    this.panels = new Panels(this, side);
    const at = (e: Event): DOMRect => (e.currentTarget as HTMLElement).getBoundingClientRect();
    const drop = (label: string, title: string, items: () => MenuItem[]): HTMLButtonElement => h('button', { type: 'button', title, 'aria-haspopup': 'menu', click: e => { const b = at(e); menu(b.left, b.bottom + 2, items(), this.keys); } }, label);
    root.append(
      h('header', { class: 'top' }, h('span', { class: 'mark' }, 'Ledgerline'), this.pick, h('span', { class: 'sep' }),
        button('Undo', 'Undo (Ctrl+Z)', () => this.undo()), button('Redo', 'Redo (Ctrl+Y)', () => this.redo()), h('span', { class: 'sep' }),
        this.toggle('B', 'Bold (Ctrl+B)', 'bold'), this.toggle('I', 'Italic (Ctrl+I)', 'italic'),
        drop('Format', 'Number format, alignment and fill', () => this.formatMenu()), drop('Insert', 'Rows, columns, charts and tables', () => this.insertMenu()), drop('Data', 'Sort, filter, solve and validate', () => this.dataMenu()), drop('View', 'Frozen panes and grid', () => this.viewMenu()), drop('File', 'Open and save', () => this.fileMenu()),
        h('span', { class: 'grow' }), button('Recalculation', 'Show the dirty wave', () => this.panels.show('recalc')), button('Dependencies', 'Precedents and dependents', () => this.panels.show('deps')), button('Functions', 'List every function', () => this.panels.show('functions'))),
      h('div', { class: 'bar' }, this.name, h('span', { class: 'fx', 'aria-hidden': 'true' }, 'fx'), fwrap),
      h('div', { class: 'main' }, this.box, side),
      h('footer', { class: 'foot' }, this.tabs, button('+', 'Add a sheet', () => this.addSheet()), this.status));
    this.wire();
    this.attach();
    this.editor.onChange = marks => { this.grid.marks = this.editor.active ? marks : []; this.placeEditor(); this.grid.paint(); };
    this.editor.onCommit = m => this.commit(m);
    this.editor.onCancel = () => this.cancel();
    this.editor.onStart = () => { if (!this.editCell) { this.editCell = { sheet: this.sheet, ...this.grid.active }; this.grid.editing = true; this.editor.set(this.editor.text); } };
    this.editor.onPoint = (key, shift) => this.pointKey(key, shift);
    this.grid.onDraw = () => { this.placeEditor(); this.placeCharts(); };
    this.select({ r1: 5, c1: 4, r2: 5, c2: 4 });
  }

  // ---- Books and sheets -------------------------------------------------

  private attach(): void {
    this.grid.book = this.book;
    this.editor.book = this.book;
    this.book.onChange(() => this.changed());
    this.grid.sheet = this.sheet;
    for (const e of this.charts.values()) e.remove();
    this.charts.clear();
    this.refresh();
  }
  open(id: string): void {
    this.cancel();
    const s = id === 'blank' ? null : openSample(id);
    this.use(s ? s.book : new Workbook(), s ? s.sample.start : [0, 0]);
    this.pick.value = id;
  }
  use(book: Workbook, at: [number, number] = [0, 0]): void {
    this.book = book;
    this.sheet = book.order[0];
    this.clip = null; this.grid.dash = null; this.grid.glows = []; this.grid.arrows = [];
    this.pick.value = 'file';
    this.grid.x = this.grid.y = 0;
    this.attach();
    this.select({ r1: at[0], c1: at[1], r2: at[0], c2: at[1] });
    this.panels.refresh();
  }
  goSheet(id: number): void {
    this.sheet = id;
    this.grid.sheet = id;
    this.grid.x = this.grid.y = 0;
    for (const e of this.charts.values()) e.remove();
    this.charts.clear();
    this.refresh();
    if (!this.editor.active) this.select({ r1: 0, c1: 0, r2: 0, c2: 0 });
  }
  private addSheet(): void { let k = this.book.order.length + 1; while (this.book.engine.sheetByName(`Sheet${k}`) !== null) k++; this.goSheet(this.book.addSheet(`Sheet${k}`)); }
  say(text: string): void { this.live.textContent = text; this.status.textContent = text; }
  /** Runs an action and reports its error instead of losing it. */
  attempt(f: () => void): void { try { f(); } catch (e) { this.say(e instanceof Error ? e.message : String(e)); } }
  undo(): void { this.cancel(); const l = this.book.undo(); this.say(l ? `Undid: ${l}` : 'Nothing to undo'); }
  redo(): void { const l = this.book.redo(); this.say(l ? `Redid: ${l}` : 'Nothing to redo'); }

  private changed(): void {
    if (!this.book.order.includes(this.sheet)) this.goSheet(this.book.order[0]);
    if (this.watchWave) this.playWave();
    this.refresh();
  }
  refresh(): void {
    this.tabs.replaceChildren(...this.book.order.map(id => {
      const b = h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === this.sheet), click: () => this.goSheet(id) }, this.book.engine.sheetName(id));
      const ask = (e: Event): void => { e.preventDefault(); const r = b.getBoundingClientRect(); menu(r.left, r.top - 80, [{ label: 'Rename', run: () => this.renameSheet(id) }, { label: 'Delete sheet', run: () => this.book.removeSheet(id) }]); };
      b.addEventListener('contextmenu', ask);
      b.addEventListener('dblclick', ask);
      return b;
    }));
    this.syncBar();
    this.arrows();
    this.panels.refresh();
    this.grid.paint();
  }
  private renameSheet(id: number): void { const n = window.prompt('Sheet name', this.book.engine.sheetName(id)); if (n) this.attempt(() => this.book.renameSheet(id, n.trim())); }

  playWave(): void {
    const t = this.book.engine.trace ?? [];
    this.book.engine.trace = [];
    const mine = t.filter(x => x.sheet === this.sheet).slice(0, 8000), run = ++this.wave;
    this.panels.wave = { steps: t.slice(0, 8000), at: 0 };
    if (!mine.length) { this.grid.glows = []; return; }
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches, span = calm ? 0 : Math.min(2600, 500 + mine.length * 4), t0 = performance.now();
    const heights = [...new Set(mine.map(x => x.height))].sort((a, b) => a - b), rank = new Map(heights.map((v, i) => [v, i / Math.max(1, heights.length - 1)]));
    const frame = (now: number): void => {
      if (run !== this.wave) return;
      const p = span ? (now - t0) / span : 2;
      this.grid.glows = mine.flatMap(x => { const age = p - (rank.get(x.height) as number); if (age < 0) return []; const level = calm ? 0.35 : Math.max(0.14, 0.95 - age * 2.2); return [{ r: x.r, c: x.c, level, changed: x.changed }]; });
      this.panels.drawWave(Math.min(1, p));
      this.grid.paint();
      if (p < 1.5) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ---- Selection --------------------------------------------------------

  select(rect: Rect, active?: { r: number; c: number }, reveal = true): void {
    this.grid.sel = rect;
    this.grid.active = active ?? { r: rect.r1, c: rect.c1 };
    if (reveal) this.grid.reveal(this.grid.active.r, this.grid.active.c);
    this.syncBar();
    this.arrows();
    this.panels.refresh();
    this.grid.paint();
  }
  private syncBar(): void {
    const { r, c } = this.grid.active, s = this.grid.sel;
    if (!this.editor.active) {
      this.name.value = s.r1 === s.r2 && s.c1 === s.c2 ? a1(r, c) : `${rectA1(s)}`;
      const cell = this.book.engine.sheets.get(this.sheet)?.get(r, c), text = this.book.input(this.sheet, r, c);
      this.editor.set(cell?.anchor && !text ? this.book.input(cell.anchor.sheet, cell.anchor.r, cell.anchor.c) : text);
      // A selected formula shows what it reads, in the same colours as its text.
      this.grid.marks = cell?.f ? paintFormula(text, this.book, this.sheet).marks.filter(m => m.sheet === this.sheet) : [];
      if (cell?.spill) this.grid.marks.push({ sheet: this.sheet, rect: { r1: r, c1: c, r2: r + cell.spill.rows - 1, c2: c + cell.spill.cols - 1 }, color: '#7d9a82' });
      if (cell?.blocked) this.grid.marks.push({ sheet: this.sheet, rect: cell.blocked, color: '#a02626' });
    }
    this.statusLine();
    this.mirror();
  }
  private statusLine(): void {
    const s = this.grid.sel, e = this.book.engine;
    let n = 0, sum = 0, all = 0;
    const sh = e.sheets.get(this.sheet);
    if (sh && (s.r1 !== s.r2 || s.c1 !== s.c2)) sh.each(s.r1, s.c1, s.r2, s.c2, c => { if (c.v !== null) all++; if (typeof c.v === 'number') { n++; sum += c.v; } });
    const st = e.stats;
    this.status.replaceChildren(all ? `Sum ${generalCell(sum)}   Mean ${n ? generalCell(sum / n, 9) : '–'}   Count ${all}   ` : '', h('span', { class: 'long' }, `${st.evaluated.toLocaleString('en')} evaluated, ${st.cutoffs.toLocaleString('en')} unchanged, ${st.ms.toFixed(1)} ms`));
  }
  /** Keeps a small DOM grid around the active cell for assistive technology. */
  private mirror(): void {
    const { r, c } = this.grid.active, rows: HTMLElement[] = [];
    for (let i = Math.max(0, r - 1); i <= Math.min(MAX_ROWS - 1, r + 1); i++) {
      const row = h('div', { role: 'row', 'aria-rowindex': String(i + 1) });
      for (let j = Math.max(0, c - 1); j <= Math.min(MAX_COLS - 1, c + 1); j++) {
        const on = i === r && j === c, f = this.book.formula(this.sheet, i, j);
        row.append(h('div', { role: 'gridcell', 'aria-colindex': String(j + 1), ...(on ? { id: 'activecell', 'aria-selected': 'true' } : {}) }, describeCell(i, j, this.book.display(this.sheet, i, j).text) + (f && on ? `, formula ${f}` : '')));
      }
      rows.push(row);
    }
    this.a11y.setAttribute('aria-rowcount', String(MAX_ROWS));
    this.a11y.setAttribute('aria-colcount', String(MAX_COLS));
    this.a11y.replaceChildren(...rows);
    this.keys.setAttribute('aria-activedescendant', 'activecell');
    if (document.activeElement === this.keys) this.live.textContent = document.getElementById('activecell')?.textContent ?? '';
  }
  private arrows(): void {
    const out: Arrow[] = [];
    if (this.showDeps) {
      const { r, c } = this.grid.active, e = this.book.engine, cell = e.sheets.get(this.sheet)?.get(r, c);
      if (cell) for (const a of e.precedents(cell)) if (a.sheet === this.sheet) out.push({ from: { r: a.r1, c: a.c1 }, to: { r, c }, color: '#1d3f78' });
      for (const d of e.dependents(this.sheet, r, c).slice(0, 60)) if (d.sheet === this.sheet) out.push({ from: { r, c }, to: { r: d.r, c: d.c }, color: '#a02626' });
    }
    this.grid.arrows = out;
  }
  private move(dr: number, dc: number, extend: boolean, jump: boolean): void {
    const s = this.grid.sel, a = this.grid.active, sh = this.book.engine.sheets.get(this.sheet);
    const from = extend ? { r: s.r1 === a.r ? s.r2 : s.r1, c: s.c1 === a.c ? s.c2 : s.c1 } : a;
    let r = from.r, c = from.c;
    if (jump && sh) { const p = sh.nextContent(r, c, dr, dc, MAX_ROWS - 1, MAX_COLS - 1); if (dr) r = p; else c = p; }
    else { r += dr; c += dc; while (this.grid.rows.size(r) === 0 && r > 0 && r < MAX_ROWS - 1 && dr) r += Math.sign(dr); }
    r = Math.max(0, Math.min(MAX_ROWS - 1, r)); c = Math.max(0, Math.min(MAX_COLS - 1, c));
    if (!extend) { this.select({ r1: r, c1: c, r2: r, c2: c }); return; }
    this.select({ r1: Math.min(a.r, r), c1: Math.min(a.c, c), r2: Math.max(a.r, r), c2: Math.max(a.c, c) }, a, false);
    this.grid.reveal(r, c);
  }

  // ---- Editing ----------------------------------------------------------

  private startEdit(text: string, where: 'cell' | 'bar' = 'cell'): void {
    const { r, c } = this.grid.active;
    this.editCell = { sheet: this.sheet, r, c };
    this.grid.editing = true;
    this.cellWrap.hidden = false;
    this.editor.begin(where, text);
    this.placeEditor();
  }
  private placeEditor(): void {
    const e = this.editCell;
    if (!e || !this.editor.active || e.sheet !== this.sheet) { this.cellWrap.hidden = true; return; }
    const b = this.grid.cellBox(e.r, e.c);
    this.cellWrap.hidden = false;
    this.cellWrap.style.left = `${b.x}px`; this.cellWrap.style.top = `${b.y}px`;
    this.cellWrap.style.width = `${Math.min(Math.max(b.w, this.editor.text.length * 8.6 + 24), Math.max(120, this.grid.w - b.x - 6))}px`;
    this.cellWrap.style.minHeight = `${b.h}px`;
  }
  cancel(): void { this.endEdit(); this.refresh(); }
  private endEdit(): void { this.editor.end(); this.editCell = null; this.point = null; this.grid.editing = false; this.cellWrap.hidden = true; }
  private commit(how: 'down' | 'up' | 'right' | 'left' | 'stay' | 'fill'): void {
    const at = this.editCell;
    if (!at) return;
    let text = this.editor.text;
    if (text.startsWith('=')) { const need = (text.match(/\(/g) ?? []).length - (text.match(/\)/g) ?? []).length; if (need > 0 && !text.includes('"')) text += ')'.repeat(need); }
    const bad = validate(this.book, at.sheet, at.r, at.c, text);
    if (bad) { this.say(bad); return; }
    const s = this.grid.sel;
    try {
      if (how === 'fill') {
        this.book.edit('Fill selection', () => { this.book.set(at.sheet, at.r, at.c, text); for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) if (r !== at.r || c !== at.c) this.book.copyCell(at, at.sheet, r, c, false); });
      } else if (text !== this.book.input(at.sheet, at.r, at.c)) this.book.set(at.sheet, at.r, at.c, text);
    } catch (e) { this.say(e instanceof Error ? e.message : 'Bad formula'); return; }
    this.endEdit();
    if (at.sheet !== this.sheet) this.goSheet(at.sheet);
    this.keys.focus();
    const d = { down: [1, 0], up: [-1, 0], right: [0, 1], left: [0, -1], stay: [0, 0], fill: [0, 0] }[how];
    if (how === 'fill') { this.refresh(); return; }
    this.grid.active = { r: at.r, c: at.c };
    this.move(d[0], d[1], false, false);
    this.refresh();
  }
  private refPrefix(): string { return this.editCell && this.editCell.sheet !== this.sheet ? quoteSheet(this.book.engine.sheetName(this.sheet)) + '!' : ''; }
  private pointKey(key: string, extend: boolean): void {
    const p = this.point ?? { r: this.grid.active.r, c: this.grid.active.c, r0: this.grid.active.r, c0: this.grid.active.c };
    const r = Math.max(0, p.r + (key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0)), c = Math.max(0, p.c + (key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0));
    this.point = extend ? { ...p, r, c } : { r, c, r0: r, c0: c };
    this.pointTo(this.point);
    this.grid.reveal(r, c);
  }
  private pointTo(p: { r: number; c: number; r0: number; c0: number }): void { this.editor.insertRef({ r1: Math.min(p.r, p.r0), c1: Math.min(p.c, p.c0), r2: Math.max(p.r, p.r0), c2: Math.max(p.c, p.c0) }, this.refPrefix()); }

  // ---- Input ------------------------------------------------------------

  private wire(): void {
    new ResizeObserver(() => this.grid.resize(this.box.clientWidth, this.box.clientHeight)).observe(this.box);
    this.box.addEventListener('wheel', e => { e.preventDefault(); const k = e.deltaMode === 1 ? 22 : 1; this.grid.scrollTo(this.grid.x + (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k, this.grid.y + (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * k); }, { passive: false });
    this.grid.canvas.addEventListener('pointerdown', e => this.down(e));
    this.grid.canvas.addEventListener('pointermove', e => this.moveTo(e));
    for (const t of ['pointerup', 'pointercancel'] as const) this.grid.canvas.addEventListener(t, e => this.up(e));
    this.grid.canvas.addEventListener('dblclick', e => this.double(e));
    this.grid.canvas.addEventListener('contextmenu', e => { e.preventDefault(); menu(e.clientX, e.clientY, this.cellMenu(), this.keys); });
    this.keys.addEventListener('keydown', e => this.key(e));
    this.keys.addEventListener('input', () => { const t = this.keys.value; this.keys.value = ''; if (t) this.startEdit(t); });
    for (const t of ['copy', 'cut'] as const) this.keys.addEventListener(t, e => { e.preventDefault(); const { clip, html } = toClip(this.book, this.sheet, this.grid.sel, t === 'cut'); this.clip = clip; e.clipboardData?.setData('text/plain', clip.tsv); e.clipboardData?.setData('text/html', html); this.grid.dash = clip.rect; this.grid.paint(); });
    this.keys.addEventListener('paste', e => { e.preventDefault(); this.paste(e.clipboardData?.getData('text/plain') ?? '', e.clipboardData?.getData('text/html') ?? ''); });
    this.name.addEventListener('keydown', e => {
      if (e.key === 'Escape') { this.keys.focus(); this.syncBar(); }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const t = this.name.value.trim(), rect = parseRect(t), def = this.book.engine.names.get(t.toLowerCase());
      if (rect) this.select(rect);
      else if (def && def.node.t === 'ref') this.select({ r1: def.node.p.r, c1: def.node.p.c, r2: def.node.p.r, c2: def.node.p.c });
      else this.attempt(() => { this.book.defineName(t, `=${quoteSheet(this.book.engine.sheetName(this.sheet))}!${rectA1(this.grid.sel).replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}`); this.say(`Defined ${t}`); });
      this.keys.focus();
    });
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) this.load(f); });
  }
  load(f: File): void { openFile(f).then(b => this.use(b), e => this.say(`Could not open ${f.name}: ${e instanceof Error ? e.message : e}`)); }
  private paste(text: string, html: string): void {
    this.attempt(() => { const r = paste(this.book, this.sheet, this.grid.sel, this.clip, text, html); if (this.clip?.cut) this.clip = null; this.grid.dash = null; this.select(r); });
  }
  private hit(e: PointerEvent | MouseEvent): { x: number; y: number; r: number; c: number } { const b = this.grid.canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; return { x, y, r: this.grid.rowAt(y), c: this.grid.colAt(x) }; }

  private down(e: PointerEvent): void {
    if (e.button !== 0) return;
    closeMenu();
    const { x, y, r, c } = this.hit(e), g = this.grid, s = g.sel;
    g.canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
    if (this.editor.pointing && x > HEAD_W && y > HEAD_H) { this.point = { r, c, r0: r, c0: c }; this.pointTo(this.point); this.drag = { k: 'point', r, c }; return; }
    if (this.editor.active) { this.commit('stay'); if (this.editor.active) return; }
    this.keys.focus({ preventScroll: true });
    const t = g.thumbs();
    if (e.pointerType !== 'touch') {
      if (x > g.w - 12 && y > HEAD_H) { this.drag = { k: 'vbar', off: y >= t.v.y && y <= t.v.y + t.v.h ? y - t.v.y : t.v.h / 2 }; this.moveTo(e); return; }
      if (y > g.h - 12 && x > HEAD_W) { this.drag = { k: 'hbar', off: x >= t.h.x && x <= t.h.x + t.h.w ? x - t.h.x : t.h.w / 2 }; this.moveTo(e); return; }
    }
    if (y < HEAD_H && x > HEAD_W) {
      const edge = this.edgeCol(x, c);
      if (edge !== null) { this.drag = { k: 'colw', c: edge, x, w: g.cols.size(edge) }; return; }
      this.drag = { k: 'cols', r, c };
      this.select({ r1: 0, c1: c, r2: MAX_ROWS - 1, c2: c }, { r: 0, c }, false);
      return;
    }
    if (x < HEAD_W && y > HEAD_H) {
      const edge = Math.abs(g.rowY(r) + g.rows.size(r) - y) < 4 ? r : Math.abs(g.rowY(r) - y) < 4 && r > 0 ? r - 1 : null;
      if (edge !== null) { this.drag = { k: 'rowh', r: edge, y, h: g.rows.size(edge) }; return; }
      this.drag = { k: 'rows', r, c };
      this.select({ r1: r, c1: 0, r2: r, c2: MAX_COLS - 1 }, { r, c: 0 }, false);
      return;
    }
    if (x < HEAD_W) { this.select({ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }, undefined, false); return; }
    const b = g.cellBox(s.r2, s.c2);
    if (Math.abs(x - b.x - b.w) < 8 && Math.abs(y - b.y - b.h) < 8) { this.drag = { k: 'fill', r, c }; return; }
    if (e.pointerType === 'touch') { this.drag = { k: 'pan', x, y, px: g.x, py: g.y, moved: false, vx: 0, vy: 0, t: performance.now() }; return; }
    if (e.shiftKey) { const a = g.active; this.select({ r1: Math.min(a.r, r), c1: Math.min(a.c, c), r2: Math.max(a.r, r), c2: Math.max(a.c, c) }, a, false); } else this.select({ r1: r, c1: c, r2: r, c2: c });
    this.drag = { k: 'select', r: g.active.r, c: g.active.c };
  }
  private edgeCol(x: number, c: number): number | null { const g = this.grid; return Math.abs(g.colX(c) + g.cols.size(c) - x) < 5 ? c : Math.abs(g.colX(c) - x) < 5 && c > 0 ? c - 1 : null; }

  private moveTo(e: PointerEvent): void {
    const { x, y, r, c } = this.hit(e), g = this.grid, d = this.drag;
    if (!d) {
      const b = g.cellBox(g.sel.r2, g.sel.c2);
      g.canvas.style.cursor = y < HEAD_H && x > HEAD_W ? (this.edgeCol(x, c) !== null ? 'col-resize' : 'default') : x < HEAD_W ? 'default' : Math.abs(x - b.x - b.w) < 6 && Math.abs(y - b.y - b.h) < 6 ? 'crosshair' : 'cell';
      return;
    }
    switch (d.k) {
      case 'select': this.select({ r1: Math.min(d.r, r), c1: Math.min(d.c, c), r2: Math.max(d.r, r), c2: Math.max(d.c, c) }, { r: d.r, c: d.c }, false); this.autoScroll(x, y, r, c); break;
      case 'cols': this.select({ r1: 0, c1: Math.min(d.c, c), r2: MAX_ROWS - 1, c2: Math.max(d.c, c) }, { r: 0, c: d.c }, false); break;
      case 'rows': this.select({ r1: Math.min(d.r, r), c1: 0, r2: Math.max(d.r, r), c2: MAX_COLS - 1 }, { r: d.r, c: 0 }, false); break;
      case 'point': this.point = { r, c, r0: d.r, c0: d.c }; this.pointTo(this.point); break;
      case 'fill': {
        const s = g.sel, dv = r > s.r2 ? r - s.r2 : r < s.r1 ? s.r1 - r : 0, dh = c > s.c2 ? c - s.c2 : c < s.c1 ? s.c1 - c : 0;
        g.fillTo = dv >= dh ? { ...s, r1: Math.min(s.r1, r), r2: Math.max(s.r2, r) } : { ...s, c1: Math.min(s.c1, c), c2: Math.max(s.c2, c) };
        this.autoScroll(x, y, r, c);
        g.paint();
        break;
      }
      case 'colw': { const m = this.book.meta(this.sheet); m.colW[d.c] = Math.max(8, Math.round(d.w + x - d.x)); g.paint(); break; }
      case 'rowh': { const m = this.book.meta(this.sheet); m.rowH[d.r] = Math.max(8, Math.round(d.h + y - d.y)); g.paint(); break; }
      case 'vbar': { const t = g.thumbs(); g.scrollTo(g.x, ((y - d.off - HEAD_H) / (g.h - HEAD_H - 12 - t.v.h)) * t.v.max); break; }
      case 'hbar': { const t = g.thumbs(); g.scrollTo(((x - d.off - HEAD_W) / (g.w - HEAD_W - 12 - t.h.w)) * t.h.max, g.y); break; }
      case 'pan': {
        if (Math.hypot(x - d.x, y - d.y) > 7) d.moved = true;
        if (!d.moved) break;
        const now = performance.now(), nx = d.px + d.x - x, ny = d.py + d.y - y, dt = Math.max(1, now - d.t);
        d.vx = (nx - g.x) / dt; d.vy = (ny - g.y) / dt; d.t = now;
        g.scrollTo(nx, ny);
      }
    }
  }
  private autoScroll(x: number, y: number, r: number, c: number): void { if (x > this.grid.w - 20 || y > this.grid.h - 20 || x < HEAD_W + this.grid.frozenW || y < HEAD_H + this.grid.frozenH) this.grid.reveal(r, c); }

  private up(e: PointerEvent): void {
    const d = this.drag, g = this.grid;
    this.drag = null;
    if (!d) return;
    if (d.k === 'fill' && g.fillTo) { const to = g.fillTo; g.fillTo = null; this.attempt(() => fillRange(this.book, this.sheet, g.sel, to)); this.select(to, g.active, false); }
    if (d.k === 'colw' || d.k === 'rowh') {
      const m = this.book.meta(this.sheet), now = d.k === 'colw' ? m.colW[d.c] : m.rowH[d.r];
      if (d.k === 'colw') m.colW[d.c] = d.w; else m.rowH[d.r] = d.h;
      if (now !== undefined) this.book.updateMeta(this.sheet, 'Resize', q => { if (d.k === 'colw') q.colW[d.c] = now; else q.rowH[d.r] = now; });
    }
    if (d.k === 'pan') {
      if (!d.moved) {
        const { r, c } = this.hit(e);
        if (g.active.r === r && g.active.c === c && e.type === 'pointerup') { this.startEdit(this.book.input(this.sheet, r, c)); return; }
        this.select({ r1: r, c1: c, r2: r, c2: c }, undefined, false);
        return;
      }
      let { vx, vy } = d, last = performance.now();
      const glide = (t: number): void => { const dt = t - last; last = t; if (this.drag || Math.hypot(vx, vy) < 0.02) return; g.scrollTo(g.x + vx * dt, g.y + vy * dt); const k = 0.996 ** dt; vx *= k; vy *= k; requestAnimationFrame(glide); };
      requestAnimationFrame(glide);
    }
  }
  private double(e: MouseEvent): void {
    const { x, y, r, c } = this.hit(e), g = this.grid, s = g.sel;
    if (y < HEAD_H && x > HEAD_W) { const k = this.edgeCol(x, c); if (k !== null) this.autoWidth(k); return; }
    if (x < HEAD_W) return;
    const b = g.cellBox(s.r2, s.c2);
    if (Math.abs(x - b.x - b.w) < 8 && Math.abs(y - b.y - b.h) < 8) {
      // Double-click on the handle fills down as far as the neighbouring column goes.
      const sh = this.book.engine.sheets.get(this.sheet), side = s.c1 > 0 ? s.c1 - 1 : s.c2 + 1;
      let end = s.r2;
      while (sh && (sh.get(end + 1, side)?.v ?? null) !== null) end++;
      if (end > s.r2) { const to = { ...s, r2: end }; fillRange(this.book, this.sheet, s, to); this.select(to, g.active, false); }
      return;
    }
    this.startEdit(this.book.input(this.sheet, r, c));
  }
  private autoWidth(c: number): void {
    let w = 30;
    const g = document.createElement('canvas').getContext('2d');
    if (!g) return;
    g.font = '14px Georgia, serif';
    this.book.engine.sheets.get(this.sheet)?.each(0, c, MAX_ROWS - 1, c, cell => { w = Math.max(w, g.measureText(this.book.display(this.sheet, cell.r, c).text).width + 14); });
    this.book.updateMeta(this.sheet, 'Resize', m => { m.colW[c] = Math.min(420, Math.ceil(w)); });
  }

  private key(e: KeyboardEvent): void {
    const mod = e.ctrlKey || e.metaKey, k = e.key, page = Math.max(1, Math.floor((this.grid.h - HEAD_H) / 22) - 2), { r, c } = this.grid.active, s = this.grid.sel, b = this.book;
    const done = (f: () => void): void => { e.preventDefault(); this.attempt(f); };
    const arrow: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] };
    if (arrow[k] && e.altKey && k === 'ArrowDown') { const v = validationAt(b, this.sheet, r, c); if (v?.kind === 'list') return done(() => this.choose(r, c)); }
    if (arrow[k]) return done(() => this.move(arrow[k][0], arrow[k][1], e.shiftKey, mod));
    if (k === 'PageDown' || k === 'PageUp') return done(() => (mod ? this.cycleSheet(k === 'PageDown' ? 1 : -1) : this.move(k === 'PageDown' ? page : -page, 0, e.shiftKey, false)));
    if (k === 'Home') return done(() => (e.shiftKey ? this.select({ r1: mod ? 0 : s.r1, c1: 0, r2: r, c2: c }, { r, c }) : this.select({ r1: mod ? 0 : r, c1: 0, r2: mod ? 0 : r, c2: 0 })));
    if (k === 'End' && mod) return done(() => { const R = Math.max(0, b.engine.usedRows(this.sheet) - 1), C = Math.max(0, b.engine.usedCols(this.sheet) - 1); this.select({ r1: R, c1: C, r2: R, c2: C }); });
    if (k === 'Enter') return done(() => this.move(e.shiftKey ? -1 : 1, 0, false, false));
    if (k === 'Tab') return done(() => this.move(0, e.shiftKey ? -1 : 1, false, false));
    if (k === 'F2') return done(() => this.startEdit(b.input(this.sheet, r, c)));
    if (k === 'F9') return done(() => { b.engine.recalc(); b.version++; this.changed(); });
    if (k === 'Delete') return done(() => b.clear(this.sheet, s));
    if (k === 'Backspace') return done(() => this.startEdit(''));
    if (k === 'Escape') return done(() => { this.clip = null; this.grid.dash = null; this.grid.glows = []; this.grid.paint(); });
    if (k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) return done(() => { const q = this.grid.cellBox(r, c), o = this.box.getBoundingClientRect(); menu(o.left + q.x + 10, o.top + q.y + q.h, this.cellMenu(), this.keys); });
    if (k === ' ' && mod) return done(() => this.select({ ...s, r1: 0, r2: MAX_ROWS - 1 }, { r, c }, false));
    if (k === ' ' && e.shiftKey) return done(() => this.select({ ...s, c1: 0, c2: MAX_COLS - 1 }, { r, c }, false));
    if (mod && !e.altKey) {
      switch (k.toLowerCase()) {
        case 'z': return done(() => (e.shiftKey ? this.redo() : this.undo()));
        case 'y': return done(() => this.redo());
        case 'b': return done(() => this.style({ bold: !b.style(this.sheet, r, c)?.bold }));
        case 'i': return done(() => this.style({ italic: !b.style(this.sheet, r, c)?.italic }));
        case 'a': return done(() => this.select(this.region(r, c), { r, c }, false));
        case 'd': return done(() => fillRange(b, this.sheet, { ...s, r2: s.r1 }, s));
        case 'r': return done(() => fillRange(b, this.sheet, { ...s, c2: s.c1 }, s));
        case 'f3': return done(() => this.panels.show('names'));
        case ';': return done(() => { const t = new Date(); this.startEdit(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`); });
        case '+': case '=': if (e.shiftKey || k === '+') return done(() => this.insertHere()); break;
        case '-': return done(() => this.deleteHere());
        default: break;
      }
      return;
    }
    if (k.length === 1 && !mod && !e.altKey && !e.isComposing) done(() => this.startEdit(k));
  }
  private cycleSheet(d: number): void { const o = this.book.order, i = o.indexOf(this.sheet); this.goSheet(o[(i + d + o.length) % o.length]); }
  /** The block of filled cells around a cell. */
  region(r: number, c: number): Rect {
    const sh = this.book.engine.sheets.get(this.sheet), full = (a: Rect): boolean => { let any = false; if (a.r1 >= 0 && a.c1 >= 0) sh?.each(a.r1, a.c1, a.r2, a.c2, x => { if (x.v !== null) any = true; }); return any; };
    const q = { r1: r, c1: c, r2: r, c2: c };
    for (let grew = true; grew;) {
      grew = false;
      const l = Math.max(0, q.c1 - 1), t = Math.max(0, q.r1 - 1);
      if (full({ r1: q.r2 + 1, r2: q.r2 + 1, c1: l, c2: q.c2 + 1 })) { q.r2++; grew = true; }
      if (full({ r1: t, r2: q.r2 + 1, c1: q.c2 + 1, c2: q.c2 + 1 })) { q.c2++; grew = true; }
      if (q.r1 > 0 && full({ r1: q.r1 - 1, r2: q.r1 - 1, c1: l, c2: q.c2 + 1 })) { q.r1--; grew = true; }
      if (q.c1 > 0 && full({ r1: t, r2: q.r2 + 1, c1: q.c1 - 1, c2: q.c1 - 1 })) { q.c1--; grew = true; }
    }
    return q;
  }
  private choose(r: number, c: number): void {
    const v = validationAt(this.book, this.sheet, r, c);
    if (!v) return;
    const q = this.grid.cellBox(r, c), o = this.box.getBoundingClientRect();
    menu(o.left + q.x, o.top + q.y + q.h, listChoices(this.book, this.sheet, v).map(t => ({ label: t, run: () => this.book.set(this.sheet, r, c, t) })), this.keys);
  }

  // ---- Commands ---------------------------------------------------------

  private toggle(label: string, title: string, key: 'bold' | 'italic'): HTMLButtonElement { const b = button(label, title, () => { const { r, c } = this.grid.active; this.style({ [key]: !this.book.style(this.sheet, r, c)?.[key] }); this.keys.focus(); }); b.style.fontWeight = key === 'bold' ? 'bold' : 'normal'; b.style.fontStyle = key === 'italic' ? 'italic' : 'normal'; return b; }
  private style(s: Partial<Style>): void { this.book.setStyle(this.sheet, this.grid.sel, s); }
  private formatMenu(): MenuItem[] {
    const f = (label: string, fmt: string): MenuItem => ({ label, run: () => this.style({ fmt }) });
    return [f('General', 'General'), f('1,234.50', '#,##0.00;[Red]-#,##0.00'), f('$1,234.50', '$#,##0.00;[Red]-$#,##0.00'), f('12.5%', '0.0%'), f('1.23E+04', '0.00E+00'), f('1 1/4', '# ?/?'), f('2025-01-31', 'yyyy-mm-dd'), f('31 Jan 2025', 'd mmm yyyy'), f('13:30:00', 'h:mm:ss'), { label: 'Custom code…', run: () => { const { r, c } = this.grid.active, t = window.prompt('Number format code', this.book.style(this.sheet, r, c)?.fmt ?? 'General'); if (t) this.style({ fmt: t }); } }, null,
      { label: 'Align left', run: () => this.style({ align: 'left' }) }, { label: 'Align centre', run: () => this.style({ align: 'center' }) }, { label: 'Align right', run: () => this.style({ align: 'right' }) }, null,
      { label: 'Rule above', run: () => this.style({ top: true }) }, { label: 'Rule below', run: () => this.style({ bottom: true }) }, { label: 'Green wash', run: () => this.style({ fill: '#eef3e2' }) }, { label: 'Red ink', run: () => this.style({ color: '#a02626' }) }, { label: 'Clear formatting', run: () => this.style({ fmt: undefined, bold: false, italic: false, color: undefined, fill: undefined, align: undefined, top: false, bottom: false }) }];
  }
  private full(): 'rows' | 'cols' | null { const s = this.grid.sel; return s.c1 === 0 && s.c2 === MAX_COLS - 1 ? 'rows' : s.r1 === 0 && s.r2 === MAX_ROWS - 1 ? 'cols' : null; }
  private insertHere(): void { const s = this.grid.sel, k = this.full(); if (k === 'cols') this.book.insertCols(this.sheet, s.c1, s.c2 - s.c1 + 1); else this.book.insertRows(this.sheet, s.r1, s.r2 - s.r1 + 1); }
  private deleteHere(): void { const s = this.grid.sel, k = this.full(); if (k === 'cols') this.book.deleteCols(this.sheet, s.c1, s.c2 - s.c1 + 1); else this.book.deleteRows(this.sheet, s.r1, s.r2 - s.r1 + 1); }
  private chart(kind: 'line' | 'column' | 'bar' | 'area' | 'scatter' | 'pie'): void {
    const s = this.grid.sel, a = s.r1 === s.r2 && s.c1 === s.c2 ? this.region(s.r1, s.c1) : s;
    this.book.updateMeta(this.sheet, 'Insert chart', m => {
      const id = 1 + Math.max(0, ...m.charts.map(c => c.id)), head = typeof this.book.value(this.sheet, a.r1, a.c2) === 'string', labels = a.c2 > a.c1;
      m.charts.push({ id, kind, title: head ? String(this.book.value(this.sheet, a.r1, a.c2)) : 'Chart', area: a, headers: head, labels, r: a.r1, c: a.c2 + 2, w: 420, h: 250 });
    });
  }
  private insertMenu(): MenuItem[] {
    const s = this.grid.sel, n = (k: number, u: string): string => `${k} ${u}${k > 1 ? 's' : ''}`, R = s.r2 - s.r1 + 1, C = s.c2 - s.c1 + 1, charts = (['column', 'bar', 'line', 'area', 'scatter', 'pie'] as const).map(k => ({ label: `Chart: ${k}`, run: () => this.chart(k) }));
    return [{ label: `Insert ${n(Math.min(R, 999), 'row')} above`, run: () => this.book.insertRows(this.sheet, s.r1, Math.min(R, 999)) }, { label: `Insert ${n(Math.min(C, 99), 'column')} left`, run: () => this.book.insertCols(this.sheet, s.c1, Math.min(C, 99)) }, { label: 'Insert cells, shift down', run: () => this.book.insertCells(this.sheet, s, 'down') }, { label: 'Insert cells, shift right', run: () => this.book.insertCells(this.sheet, s, 'right') }, null,
      { label: 'Delete rows', run: () => this.book.deleteRows(this.sheet, s.r1, R) }, { label: 'Delete columns', run: () => this.book.deleteCols(this.sheet, s.c1, C) }, { label: 'Delete cells, shift up', run: () => this.book.deleteCells(this.sheet, s, 'up') }, { label: 'Delete cells, shift left', run: () => this.book.deleteCells(this.sheet, s, 'left') }, null,
      { label: 'Move rows up', run: () => { if (s.r1 > 0) { this.book.moveRows(this.sheet, s.r1, R, s.r1 - 1); this.select({ ...s, r1: s.r1 - 1, r2: s.r2 - 1 }); } } }, { label: 'Move rows down', run: () => { this.book.moveRows(this.sheet, s.r1, R, s.r2 + 2); this.select({ ...s, r1: s.r1 + 1, r2: s.r2 + 1 }); } }, null,
      ...charts, { label: 'Pivot table…', run: () => this.panels.show('pivot') }, { label: 'Table from selection', run: () => this.attempt(() => { const a = s.r1 === s.r2 ? this.region(s.r1, s.c1) : s; let k = this.book.engine.tables.size + 1; while (this.book.engine.tables.has(`table${k}`)) k++; this.book.addTable(`Table${k}`, this.sheet, a); this.say(`Created Table${k} over ${rectA1(a)}`); }) }, { label: 'Names…', run: () => this.panels.show('names') }];
  }
  private dataMenu(): MenuItem[] {
    const { r, c } = this.grid.active, a = (): Rect => { const s = this.grid.sel; return s.r1 === s.r2 ? this.region(r, c) : s; }, head = (x: Rect): boolean => typeof this.book.value(this.sheet, x.r1, c) === 'string' && typeof this.book.value(this.sheet, x.r1 + 1, c) !== 'string';
    const sort = (desc: boolean) => () => { const x = a(); this.book.sort(this.sheet, x, [{ col: c, desc }], head(x)); };
    return [{ label: `Sort by ${colName(c)}, ascending`, run: sort(false) }, { label: `Sort by ${colName(c)}, descending`, run: sort(true) }, { label: 'Filter to this value', run: () => { const x = this.book.meta(this.sheet).filter, area = x?.area ?? this.region(r, c); this.book.setFilter(this.sheet, area, { ...x?.cols, [c]: { values: [this.book.display(this.sheet, r, c).text] } }); } }, { label: 'Filter…', run: () => this.panels.show('filter') }, { label: 'Clear filter', run: () => this.book.setFilter(this.sheet, null) }, null,
      { label: 'Conditional format…', run: () => this.panels.show('cond') }, { label: 'Validation…', run: () => this.panels.show('valid') }, null, { label: 'Goal seek…', run: () => this.panels.show('goal') }, { label: 'Solver…', run: () => this.panels.show('solver') }, { label: 'Calculation options…', run: () => this.panels.show('recalc') }];
  }
  private viewMenu(): MenuItem[] {
    const { r, c } = this.grid.active, m = this.book.meta(this.sheet);
    return [{ label: `Freeze above and left of ${a1(r, c)}`, run: () => { this.book.updateMeta(this.sheet, 'Freeze', q => { q.frozenRows = Math.min(r, 30); q.frozenCols = Math.min(c, 10); }); this.grid.scrollTo(0, 0); } }, { label: 'Unfreeze panes', run: () => this.book.updateMeta(this.sheet, 'Unfreeze', q => { q.frozenRows = q.frozenCols = 0; }) }, { label: m.gridlines ? 'Hide ruled lines' : 'Show ruled lines', run: () => this.book.updateMeta(this.sheet, 'Ruled lines', q => { q.gridlines = !q.gridlines; }) }, { label: this.showDeps ? 'Hide dependency arrows' : 'Show dependency arrows', run: () => { this.showDeps = !this.showDeps; this.refresh(); } }];
  }
  private fileMenu(): MenuItem[] {
    const base = this.pick.value === 'file' ? 'book' : this.pick.value, save = (k: 'xlsx' | 'csv' | 'tsv' | 'json') => ({ label: `Save as .${k}`, run: () => this.attempt(() => saveFile(this.book, this.sheet, k, base)) });
    return [{ label: 'Open file…', run: () => { const i = h('input', { type: 'file', accept: '.xlsx,.csv,.tsv,.txt,.json' }); i.addEventListener('change', () => { const f = i.files?.[0]; if (f) this.load(f); }); i.click(); } }, null, save('xlsx'), save('csv'), save('tsv'), save('json')];
  }
  private cellMenu(): MenuItem[] {
    const { r, c } = this.grid.active, v = validationAt(this.book, this.sheet, r, c);
    const copy = (cut: boolean) => () => { const { clip } = toClip(this.book, this.sheet, this.grid.sel, cut); this.clip = clip; this.grid.dash = clip.rect; navigator.clipboard?.writeText(clip.tsv).catch(() => undefined); this.grid.paint(); };
    return [...(v?.kind === 'list' ? [{ label: 'Pick from list…', run: () => this.choose(r, c) }] : []), { label: 'Cut', run: copy(true) }, { label: 'Copy', run: copy(false) }, { label: 'Paste', run: () => { if (this.clip) this.paste(this.clip.tsv, ''); } }, { label: 'Clear', run: () => this.book.clear(this.sheet, this.grid.sel) }, null, ...this.insertMenu().slice(0, 9), null, { label: 'Trace dependencies', run: () => this.panels.show('deps') }];
  }

  // ---- Charts -----------------------------------------------------------

  private placeCharts(): void {
    const m = this.book.meta(this.sheet), g = this.grid, ids = new Set(m.charts.map(c => c.id));
    for (const [id, e] of this.charts) if (!ids.has(id)) { e.remove(); this.charts.delete(id); }
    for (const s of m.charts) {
      let e = this.charts.get(s.id);
      if (!e) {
        const cv = h('canvas', { role: 'img', 'aria-label': `${s.kind} chart: ${s.title}` });
        const el = h('div', { class: 'chart', tabindex: '0' }, cv);
        let from: { x: number; y: number; size: boolean } | null = null;
        el.addEventListener('pointerdown', p => { el.setPointerCapture(p.pointerId); from = { x: p.clientX, y: p.clientY, size: p.offsetX > el.clientWidth - 16 && p.offsetY > el.clientHeight - 16 }; });
        el.addEventListener('pointerup', p => {
          if (!from) return;
          const dx = p.clientX - from.x, dy = p.clientY - from.y, size = from.size;
          from = null;
          if (Math.hypot(dx, dy) < 4) return;
          this.book.updateMeta(this.sheet, size ? 'Resize chart' : 'Move chart', q => { const x = q.charts.find(k => k.id === s.id); if (!x) return; if (size) { x.w = Math.max(180, x.w + dx); x.h = Math.max(120, x.h + dy); } else { x.r = g.rows.at(Math.max(0, g.rows.offset(x.r) + dy)); x.c = g.cols.at(Math.max(0, g.cols.offset(x.c) + dx)); } });
        });
        el.addEventListener('keydown', k => { if (k.key === 'Delete' || k.key === 'Backspace') { this.book.updateMeta(this.sheet, 'Delete chart', q => { q.charts = q.charts.filter(x => x.id !== s.id); }); this.keys.focus(); } });
        this.box.append(el);
        this.charts.set(s.id, el);
        e = el;
      }
      const x = g.colX(s.c), y = g.rowY(s.r), fx = HEAD_W + g.frozenW, fy = HEAD_H + g.frozenH, cl = Math.max(0, fx - x), ct = s.r < m.frozenRows ? 0 : Math.max(0, fy - y);
      e.style.transform = `translate(${x}px,${y}px)`;
      e.style.left = '0'; e.style.top = '0';
      e.style.width = `${s.w}px`; e.style.height = `${s.h}px`;
      e.style.clipPath = cl || ct ? `inset(${ct}px 0 0 ${cl}px)` : '';
      const key = `${this.book.version}|${s.w}|${s.h}`;
      if (e.dataset['key'] === key) continue;
      e.dataset['key'] = key;
      const cv = e.firstElementChild as HTMLCanvasElement, d = Math.min(3, window.devicePixelRatio || 1);
      cv.width = s.w * d; cv.height = s.h * d;
      const ctx = cv.getContext('2d');
      if (ctx) { ctx.setTransform(d, 0, 0, d, 0, 0); drawChart(ctx, this.book, this.sheet, s, s.w, s.h); }
    }
  }

  describe(r: number, c: number): string { const v = this.book.value(this.sheet, r, c); return v instanceof CellError ? v.code : this.book.display(this.sheet, r, c).text; }
  focusGrid(): void { this.keys.focus(); }
}
