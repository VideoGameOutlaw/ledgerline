/** The editing surface: transactions, undo, structural edits, names, tables, sorting and filtering. */
import { a1, cellKey, MAX_COLS, MAX_ROWS, type Rect } from '../core/address.ts';
import { FormulaSyntaxError } from '../core/parser.ts';
import { literal } from '../core/printer.ts';
import { formatValue, type Formatted } from '../core/format.ts';
import { parseInput } from '../core/input.ts';
import { Area, CellError, compareScalars, Matrix, toText, type Scalar } from '../core/value.ts';
import { Engine, type Table } from './engine.ts';
import type { Formula } from './graph.ts';
import { newMeta, type SheetMeta } from './meta.ts';
import { mapCell, mapRect, rewrite, type StructOp } from './structure.ts';
import { internStyle, type Style } from './style.ts';
import '../functions/index.ts';
import { testCriterion } from '../functions/criteria.ts';

interface CellState { raw: Scalar; f: Formula | null; style: Style | null }
interface Logged extends CellState { sheet: number; r: number; c: number }
interface MetaState { order: { id: number; name: string }[]; metas: [number, SheetMeta][]; names: { name: string; text: string }[]; tables: Table[]; hidden: [number, number[]][] }
interface Snapshot { meta: MetaState; cells: Logged[] }
interface Entry { label: string; before: Map<string, Logged>; after: Logged[]; meta: [MetaState, MetaState] | null; snap: [Snapshot, Snapshot] | null }

export class Workbook {
  readonly engine: Engine = new Engine();
  readonly metas = new Map<number, SheetMeta>();
  private tx: { before: Map<string, Logged>; meta: MetaState | null; snap: Snapshot | null } | null = null;
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];
  private listeners = new Set<() => void>();
  /** Bumped after every change, so views know when to repaint. */
  version = 0;

  constructor(first: string | null = 'Sheet1') {
    this.engine.onAsync = () => this.emit();
    if (first !== null) this.addSheetRaw(first);
  }

  onChange(f: () => void): () => void { this.listeners.add(f); return () => this.listeners.delete(f); }
  private emit(): void { this.version++; for (const f of this.listeners) f(); }

  get order(): number[] { return this.engine.order; }
  meta(sheet: number): SheetMeta {
    let m = this.metas.get(sheet);
    if (!m) { m = newMeta(); this.metas.set(sheet, m); }
    return m;
  }

  // ---- Reading ----------------------------------------------------------

  value(sheet: number, r: number, c: number): Scalar { return this.engine.cell(sheet, r, c); }
  style(sheet: number, r: number, c: number): Style | null { return this.engine.sheets.get(sheet)?.get(r, c)?.style ?? null; }
  display(sheet: number, r: number, c: number): Formatted { return formatValue(this.value(sheet, r, c), this.style(sheet, r, c)?.fmt ?? 'General'); }
  formula(sheet: number, r: number, c: number): string | null { return this.engine.formulaText(sheet, r, c); }
  /** Text that re-creates the cell when typed. */
  input(sheet: number, r: number, c: number): string {
    const cell = this.engine.sheets.get(sheet)?.get(r, c);
    if (!cell) return '';
    if (cell.f) return '=' + this.engine.print(cell.f.ast, r, c);
    const v = cell.raw;
    if (v === null) return '';
    if (typeof v === 'string') {
      const p = parseInput(v);
      return typeof p.value === 'string' && p.value === v && !v.startsWith('=') ? v : "'" + v;
    }
    if (typeof v === 'number' && cell.style?.fmt) {
      const t = formatValue(v, cell.style.fmt).text;
      const p = parseInput(t);
      if (p.value === v && /[yhmsd%]/.test(cell.style.fmt)) return t;
    }
    return typeof v === 'number' ? literal(v) : v instanceof CellError ? v.code : toText(v);
  }

  // ---- Transactions -----------------------------------------------------

  edit(label: string, f: () => void): void {
    if (this.tx) { f(); return; }
    this.tx = { before: new Map(), meta: null, snap: null };
    try {
      f();
    } catch (e) {
      const tx = this.tx;
      this.tx = null;
      this.restore(tx.snap, tx.meta, [...tx.before.values()]);
      this.engine.recalc();
      throw e;
    }
    const tx = this.tx;
    this.tx = null;
    this.engine.recalc();
    const after = [...tx.before.values()].map(b => this.state(b.sheet, b.r, b.c));
    this.undoStack.push({ label, before: tx.before, after, meta: tx.meta ? [tx.meta, this.metaState()] : null, snap: tx.snap ? [tx.snap, this.snapshot()] : null });
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    this.emit();
  }

  undo(): string | null { return this.step(this.undoStack, this.redoStack, 0); }
  redo(): string | null { return this.step(this.redoStack, this.undoStack, 1); }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  clearHistory(): void { this.undoStack = []; this.redoStack = []; }

  private step(from: Entry[], to: Entry[], side: 0 | 1): string | null {
    const e = from.pop();
    if (!e) return null;
    this.restore(e.snap?.[side] ?? null, e.meta?.[side] ?? null, e.snap ? [] : side === 0 ? [...e.before.values()] : e.after);
    this.engine.recalc();
    to.push(e);
    this.emit();
    return e.label;
  }

  private restore(snap: Snapshot | null, meta: MetaState | null, cells: Logged[]): void {
    if (snap) { this.load(snap); return; }
    if (meta) this.applyMeta(meta);
    for (const s of cells) this.put(s);
  }

  private state(sheet: number, r: number, c: number): Logged {
    const cell = this.engine.sheets.get(sheet)?.get(r, c);
    return { sheet, r, c, raw: cell?.raw ?? null, f: cell?.f ?? null, style: cell?.style ?? null };
  }
  private log(sheet: number, r: number, c: number): void {
    const tx = this.tx;
    if (!tx) return;
    const k = `${sheet}:${cellKey(r, c)}`;
    if (!tx.before.has(k)) tx.before.set(k, this.state(sheet, r, c));
  }
  private put(s: Logged): void {
    // A formula may have been dropped from the pool since it was logged.
    this.engine.setContent(s.sheet, s.r, s.c, s.raw, s.f ? this.engine.intern(s.f.ast) : null);
    this.putStyle(s.sheet, s.r, s.c, s.style);
  }
  private putStyle(sheet: number, r: number, c: number, style: Style | null): void {
    const sh = this.engine.sheets.get(sheet);
    const cell = sh?.get(r, c) ?? (style ? sh?.ensure(r, c) : undefined);
    if (!cell) return;
    cell.style = style;
    if (!style && !cell.hasContent && !cell.anchor && cell.v === null) sh?.drop(r, c);
  }

  private metaState(): MetaState {
    return {
      order: this.order.map(id => ({ id, name: this.engine.sheetName(id) })),
      metas: this.order.map(id => [id, structuredClone(this.meta(id))]),
      names: [...this.engine.names.values()].map(n => ({ name: n.name, text: '=' + this.engine.print(n.node, 0, 0) })),
      tables: [...this.engine.tables.values()].map(t => structuredClone(t)),
      hidden: [...this.engine.hidden].map(([id, s]) => [id, [...s]]),
    };
  }
  private applyMeta(m: MetaState): void {
    const e = this.engine;
    this.metas.clear();
    for (const [id, s] of m.metas) this.metas.set(id, structuredClone(s));
    for (const o of m.order) { const s = e.sheets.get(o.id); if (s) s.name = o.name; }
    e.order = m.order.map(o => o.id);
    const touched = new Set<string>([...e.names.keys(), ...[...e.tables.keys()].map(k => 'table:' + k)]);
    e.names.clear();
    e.tables.clear();
    for (const t of m.tables) { e.tables.set(t.name.toLowerCase(), structuredClone(t)); touched.add('table:' + t.name.toLowerCase()); }
    for (const n of m.names) touched.add(n.name.toLowerCase());
    for (const n of m.names) e.names.set(n.name.toLowerCase(), { name: n.name, text: n.text, node: e.parse(n.text.slice(1), this.order[0], 0, 0) });
    e.hidden.clear();
    for (const [id, rows] of m.hidden) e.hidden.set(id, new Set(rows));
    e.rebind(touched);
    e.touchSubtotals();
  }

  private snapshot(): Snapshot {
    const cells: Logged[] = [];
    for (const s of this.engine.sheets.values()) s.eachCell(c => { if (c.hasContent || c.style) cells.push({ sheet: c.sheet, r: c.r, c: c.c, raw: c.raw, f: c.f, style: c.style }); });
    return { meta: this.metaState(), cells };
  }
  private load(s: Snapshot): void {
    const e = this.engine;
    e.sheets.clear();
    e.order = [];
    e.formulas.clear();
    for (const o of s.meta.order) e.addSheet(o.name, o.id);
    e.rebuild(() => false);
    this.applyMeta(s.meta);
    for (const c of s.cells) this.put(c);
  }

  private touchMeta(): void { if (this.tx && !this.tx.meta) this.tx.meta = this.metaState(); }

  // ---- Content ----------------------------------------------------------

  private addSheetRaw(name: string): number { const s = this.engine.addSheet(name); this.metas.set(s.id, newMeta()); return s.id; }

  /** Types text into a cell. Throws FormulaSyntaxError for a bad formula. */
  set(sheet: number, r: number, c: number, text: string): void {
    if (r < 0 || c < 0 || r >= MAX_ROWS || c >= MAX_COLS) return;
    this.edit(`Enter ${a1(r, c)}`, () => {
      this.log(sheet, r, c);
      if (text.startsWith('=') && text.length > 1) {
        const f = this.engine.intern(this.engine.parse(text.slice(1), sheet, r, c));
        this.engine.setContent(sheet, r, c, null, f);
        return;
      }
      const p = parseInput(text);
      this.engine.setContent(sheet, r, c, p.value, null);
      if (p.format && !this.style(sheet, r, c)?.fmt) this.putStyle(sheet, r, c, internStyle({ ...this.style(sheet, r, c), fmt: p.format }));
    });
  }
  setValue(sheet: number, r: number, c: number, v: Scalar): void {
    this.edit(`Enter ${a1(r, c)}`, () => { this.log(sheet, r, c); this.engine.setContent(sheet, r, c, v, null); });
  }
  setFormula(sheet: number, r: number, c: number, f: Formula): void {
    this.edit(`Enter ${a1(r, c)}`, () => { this.log(sheet, r, c); this.engine.setContent(sheet, r, c, null, f); });
  }
  /** Copies a cell; relative references keep their offsets. */
  copyCell(from: { sheet: number; r: number; c: number }, sheet: number, r: number, c: number, withStyle = true): void {
    const s = this.state(from.sheet, from.r, from.c);
    const v = this.engine.sheets.get(from.sheet)?.get(from.r, from.c);
    this.edit('Copy', () => {
      this.log(sheet, r, c);
      this.engine.setContent(sheet, r, c, s.f || !v?.anchor ? s.raw : v.v, s.f);
      if (withStyle) this.putStyle(sheet, r, c, s.style);
    });
  }
  clear(sheet: number, a: Rect): void {
    this.edit('Clear', () => {
      const hits: [number, number][] = [];
      this.engine.sheets.get(sheet)?.each(a.r1, a.c1, a.r2, a.c2, c => { if (c.hasContent) hits.push([c.r, c.c]); });
      for (const [r, c] of hits) { this.log(sheet, r, c); this.engine.setContent(sheet, r, c, null, null); }
    });
  }
  setStyle(sheet: number, a: Rect, patch: Partial<Style>): void {
    this.edit('Format', () => {
      const sh = this.engine.sheets.get(sheet);
      if (!sh) return;
      // Whole rows and columns are styled a little past the used part of the sheet.
      const big = (a.r2 - a.r1 + 1) * (a.c2 - a.c1 + 1) > 200_000;
      const r2 = big ? Math.min(a.r2, sh.usedRows + 200) : a.r2, c2 = big ? Math.min(a.c2, sh.usedCols + 20) : a.c2;
      for (let r = a.r1; r <= r2; r++) for (let c = a.c1; c <= c2; c++) { this.log(sheet, r, c); this.putStyle(sheet, r, c, internStyle({ ...this.style(sheet, r, c), ...patch })); }
    });
  }
  updateMeta(sheet: number, label: string, f: (m: SheetMeta) => void): void { this.edit(label, () => { this.touchMeta(); f(this.meta(sheet)); }); }

  // ---- Sheets, names, tables --------------------------------------------

  addSheet(name: string): number {
    if (this.engine.sheetByName(name) !== null) throw new Error('A sheet with that name exists');
    let id = 0;
    this.edit('Add sheet', () => { if (this.tx) this.tx.snap = this.snapshot(); id = this.addSheetRaw(name); });
    return id;
  }
  renameSheet(id: number, name: string): void {
    const other = this.engine.sheetByName(name);
    if (other !== null && other !== id) throw new Error('A sheet with that name exists');
    this.edit('Rename sheet', () => { this.touchMeta(); const s = this.engine.sheets.get(id); if (s) s.name = name; });
  }
  removeSheet(id: number): void { if (this.order.length > 1) this.structural('Delete sheet', { k: 'dropSheet', sheet: id }); }

  defineName(name: string, text: string | null): void {
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) || /^([A-Za-z]{1,3}\d+|[rRcC])$/.test(name)) throw new Error('Not a valid name');
    this.edit('Define name', () => {
      this.touchMeta();
      const low = name.toLowerCase();
      if (text === null) this.engine.names.delete(low);
      else this.engine.names.set(low, { name, text, node: this.engine.parse(text.replace(/^=/, ''), this.order[0], 0, 0) });
      this.engine.rebind(new Set([low]));
    });
  }

  /** Makes a table from a block whose first row holds the column names. */
  addTable(name: string, sheet: number, a: Rect, totals = false): void {
    this.edit('Create table', () => {
      this.touchMeta();
      const columns: string[] = [];
      for (let c = a.c1; c <= a.c2; c++) {
        let h = toText(this.value(sheet, a.r1, c)) || `Column${c - a.c1 + 1}`;
        while (columns.some(x => x.toLowerCase() === h.toLowerCase())) h += '2';
        columns.push(h);
      }
      this.engine.tables.set(name.toLowerCase(), { name, sheet, r1: a.r1, c1: a.c1, r2: a.r2, c2: a.c2, columns, totals });
      this.engine.rebind(new Set(['table:' + name.toLowerCase()]));
    });
  }

  // ---- Structure --------------------------------------------------------

  insertRows(sheet: number, at: number, n = 1): void { this.structural('Insert rows', { k: 'insertRows', sheet, at, n, c1: 0, c2: MAX_COLS - 1 }); }
  deleteRows(sheet: number, at: number, n = 1): void { this.structural('Delete rows', { k: 'deleteRows', sheet, at, n, c1: 0, c2: MAX_COLS - 1 }); }
  insertCols(sheet: number, at: number, n = 1): void { this.structural('Insert columns', { k: 'insertCols', sheet, at, n, r1: 0, r2: MAX_ROWS - 1 }); }
  deleteCols(sheet: number, at: number, n = 1): void { this.structural('Delete columns', { k: 'deleteCols', sheet, at, n, r1: 0, r2: MAX_ROWS - 1 }); }
  insertCells(sheet: number, a: Rect, dir: 'down' | 'right'): void {
    this.structural('Insert cells', dir === 'down' ? { k: 'insertRows', sheet, at: a.r1, n: a.r2 - a.r1 + 1, c1: a.c1, c2: a.c2 } : { k: 'insertCols', sheet, at: a.c1, n: a.c2 - a.c1 + 1, r1: a.r1, r2: a.r2 });
  }
  deleteCells(sheet: number, a: Rect, dir: 'up' | 'left'): void {
    this.structural('Delete cells', dir === 'up' ? { k: 'deleteRows', sheet, at: a.r1, n: a.r2 - a.r1 + 1, c1: a.c1, c2: a.c2 } : { k: 'deleteCols', sheet, at: a.c1, n: a.c2 - a.c1 + 1, r1: a.r1, r2: a.r2 });
  }
  moveRange(sheet: number, src: Rect, toSheet: number, r: number, c: number): void {
    if (r < 0 || c < 0 || r + src.r2 - src.r1 >= MAX_ROWS || c + src.c2 - src.c1 >= MAX_COLS || (sheet === toSheet && r === src.r1 && c === src.c1)) return;
    this.structural('Move cells', { k: 'move', sheet, src, toSheet, r, c });
  }
  /** Moves whole rows so that they end up before row `to`. */
  moveRows(sheet: number, from: number, n: number, to: number): void {
    if (to >= from && to <= from + n) return;
    this.edit('Move rows', () => {
      this.insertRows(sheet, to, n);
      const f = to < from ? from + n : from;
      this.moveRange(sheet, { r1: f, c1: 0, r2: f + n - 1, c2: MAX_COLS - 1 }, sheet, to, 0);
      this.deleteRows(sheet, f, n);
    });
  }
  moveCols(sheet: number, from: number, n: number, to: number): void {
    if (to >= from && to <= from + n) return;
    this.edit('Move columns', () => {
      this.insertCols(sheet, to, n);
      const f = to < from ? from + n : from;
      this.moveRange(sheet, { r1: 0, c1: f, r2: MAX_ROWS - 1, c2: f + n - 1 }, sheet, 0, to);
      this.deleteCols(sheet, f, n);
    });
  }

  private structural(label: string, op: StructOp): void {
    this.edit(label, () => {
      if (this.tx && !this.tx.snap) this.tx.snap = this.snapshot();
      this.applyStruct(op);
    });
  }

  private applyStruct(op: StructOp): void {
    const e = this.engine;
    // Relinking empties the queue, so earlier edits of the same transaction are settled first.
    e.recalc();
    const placed: (Logged & { v: Scalar; dirty: boolean })[] = [];
    const ghosts: { sheet: number; r: number; c: number }[] = [];
    const partial = op.k === 'move' || ('c1' in op && (op.c1 > 0 || op.c2 < MAX_COLS - 1)) || ('r1' in op && (op.r1 > 0 || op.r2 < MAX_ROWS - 1));
    const asts: { f: Formula; to: { sheet: number; r: number; c: number }; ast: Formula['ast']; at: number }[] = [];
    for (const s of e.sheets.values()) {
      s.eachCell(cell => {
        const from = { sheet: cell.sheet, r: cell.r, c: cell.c };
        const to = mapCell(op, from);
        if (!to) return;
        if (cell.anchor && cell.v !== null) ghosts.push(to);
        if (!cell.hasContent && !cell.style) return;
        if (cell.f) asts.push({ f: cell.f, to, ast: rewrite(cell.f.ast, op, from, to), at: placed.length });
        const spills = cell.spill !== null || cell.blocked !== null;
        placed.push({ ...to, raw: cell.raw, f: null, style: cell.style, v: cell.v, dirty: partial || spills });
      });
    }
    for (const n of e.names.values()) n.node = rewrite(n.node, op, { sheet: this.order[0], r: 0, c: 0 }, { sheet: this.order[0], r: 0, c: 0 });
    for (const [k, t] of [...e.tables]) {
      const m = mapRect(op, t.sheet, t);
      if (!m) { e.tables.delete(k); continue; }
      const width = m.rect.c2 - m.rect.c1 - (t.c2 - t.c1);
      if (width > 0 && 'at' in op) t.columns.splice(op.at - t.c1, 0, ...Array.from({ length: width }, (_, i) => `Column${t.columns.length + i + 1}`));
      else if (width < 0 && 'at' in op) t.columns.splice(Math.max(0, op.at - t.c1), -width);
      Object.assign(t, m.rect, { sheet: m.sheet });
    }
    this.mapMeta(op);
    for (const s of e.sheets.values()) s.clear();
    if (op.k === 'dropSheet') { e.sheets.delete(op.sheet); e.order = e.order.filter(x => x !== op.sheet); this.metas.delete(op.sheet); e.hidden.delete(op.sheet); }
    e.formulas.clear();
    for (const a of asts) {
      const f = e.intern(a.ast);
      placed[a.at].f = f;
      if (f.key !== a.f.key || f.positional || f.volatile || f.names.size > 0) placed[a.at].dirty = true;
    }
    const dirty = new Set<object>();
    for (const p of placed) {
      const cell = e.sheets.get(p.sheet)?.ensure(p.r, p.c);
      if (!cell) continue;
      cell.raw = p.raw;
      cell.f = p.f;
      cell.style = p.style;
      cell.v = p.v;
      if (p.f) p.f.users++;
      if (p.dirty) dirty.add(cell);
    }
    e.rebuild(c => dirty.has(c));
    for (const g of ghosts) e.touch(g.sheet, g.r, g.c);
    if (partial) e.touchSubtotals();
  }

  private mapMeta(op: StructOp): void {
    const e = this.engine;
    for (const [id, m] of this.metas) {
      const rects = <T extends { area: Rect }>(xs: T[]): T[] => xs.flatMap(x => { const r = mapRect(op, id, x.area); return r && r.sheet === id ? [{ ...x, area: r.rect }] : []; });
      m.cf = rects(m.cf);
      m.dv = rects(m.dv);
      m.charts = rects(m.charts);
      if (m.filter) m.filter = rects([m.filter])[0] ?? null;
      if (op.k === 'move' || op.k === 'dropSheet' || op.sheet !== id) continue;
      const rows = op.k === 'insertRows' || op.k === 'deleteRows';
      if ('c1' in op ? op.c1 > 0 || op.c2 < MAX_COLS - 1 : op.r1 > 0 || op.r2 < MAX_ROWS - 1) continue;
      const shift = (i: number): number | null => {
        const p = mapCell(op, rows ? { sheet: id, r: i, c: 0 } : { sheet: id, r: 0, c: i });
        return p ? (rows ? p.r : p.c) : null;
      };
      const sizes = rows ? m.rowH : m.colW;
      const next: Record<number, number> = {};
      for (const [k, v] of Object.entries(sizes)) { const q = shift(Number(k)); if (q !== null) next[q] = v; }
      if (rows) m.rowH = next; else m.colW = next;
      const hid = e.hidden.get(id);
      if (rows && hid) e.hidden.set(id, new Set([...hid].map(shift).filter((x): x is number => x !== null)));
    }
  }

  // ---- Sorting and filtering --------------------------------------------

  sort(sheet: number, a: Rect, keys: { col: number; desc?: boolean }[], header = false): void {
    const top = a.r1 + (header ? 1 : 0);
    const rank = (v: Scalar): number => (v === null ? 3 : v instanceof CellError ? 2 : 1);
    const rows = Array.from({ length: a.r2 - top + 1 }, (_, i) => top + i);
    const order = rows.slice().sort((x, y) => {
      for (const k of keys) {
        const p = this.value(sheet, x, k.col), q = this.value(sheet, y, k.col);
        const d = rank(p) - rank(q);
        if (d) return d;
        if (rank(p) > 1) continue;
        const cmp = compareScalars(p, q);
        if (cmp) return k.desc ? -cmp : cmp;
      }
      return x - y;
    });
    this.edit('Sort', () => {
      const states = order.map(r => { const line: Logged[] = []; for (let c = a.c1; c <= a.c2; c++) line.push(this.state(sheet, r, c)); return line; });
      states.forEach((line, i) => line.forEach(s => {
        const t = { ...s, r: top + i };
        if (s.r === t.r) return;
        this.log(sheet, t.r, t.c);
        this.put(t);
      }));
    });
  }

  setFilter(sheet: number, area: Rect | null, cols: SheetMeta['filter'] extends infer F ? (F extends { cols: infer C } ? C : never) : never = {}): void {
    this.edit('Filter', () => {
      this.touchMeta();
      this.meta(sheet).filter = area ? { area, cols } : null;
      const hide = new Set<number>();
      if (area) {
        for (let r = area.r1 + 1; r <= area.r2; r++) {
          for (const [c, f] of Object.entries(cols)) {
            const shown = this.display(sheet, r, Number(c)).text;
            if (f.values && !f.values.includes(shown)) hide.add(r);
            if (f.op && f.op !== 'between' && !testCriterion(this.value(sheet, r, Number(c)), f.op + (f.a ?? ''))) hide.add(r);
          }
        }
      }
      this.engine.hidden.set(sheet, hide);
      this.engine.touchSubtotals();
    });
  }

  /** Values of a rectangle, for charts and exports. */
  matrix(sheet: number, a: Rect): Matrix {
    const m = new Matrix(a.r2 - a.r1 + 1, a.c2 - a.c1 + 1);
    this.engine.each(new Area(sheet, a.r1, a.c1, a.r2, a.c2), (v, r, c) => m.set(r - a.r1, c - a.c1, v));
    return m;
  }
}

export { FormulaSyntaxError };
