import { Matrix, CellError, type Scalar } from '../src/core/value.ts';
import { Workbook } from '../src/engine/workbook.ts';

export class Rng {
  private s: number;
  constructor(seed: number) { this.s = seed | 0; }
  next(): number { this.s = (this.s + 0x6d2b79f5) | 0; let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  int(n: number): number { return Math.floor(this.next() * n); }
  pick<T>(xs: readonly T[]): T { return xs[this.int(xs.length)]; }
}

export type Dump = Map<string, string>;

export const show = (v: Scalar): string => (v instanceof CellError ? v.code : JSON.stringify(v));

/** Every visible value of a workbook. */
export function dump(w: Workbook): Dump {
  const out: Dump = new Map();
  for (const id of w.order) w.engine.sheets.get(id)?.eachCell(c => { if (c.v !== null) out.set(`${id}!${c.r},${c.c}`, show(c.v)); });
  return out;
}

/** A second workbook typed in from the text of the first, in a shuffled order. */
export function retype(w: Workbook, rng: Rng, mode: 'auto' | 'closures' | 'interpreter' = 'auto'): Workbook {
  const v = new Workbook(null);
  v.engine.mode = mode;
  for (const id of w.order) { v.engine.addSheet(w.engine.sheetName(id), id); v.meta(id); }
  for (const t of w.engine.tables.values()) v.engine.tables.set(t.name.toLowerCase(), structuredClone(t));
  for (const n of w.engine.names.values()) v.defineName(n.name, '=' + w.engine.print(n.node, 0, 0));
  const cells: [number, number, number, string][] = [];
  for (const id of w.order) w.engine.sheets.get(id)?.eachCell(c => { if (c.hasContent) cells.push([id, c.r, c.c, w.input(id, c.r, c.c)]); });
  for (let i = cells.length - 1; i > 0; i--) { const j = rng.int(i + 1); [cells[i], cells[j]] = [cells[j], cells[i]]; }
  v.edit('load', () => { for (const [id, r, c, t] of cells) v.set(id, r, c, t); });
  return v;
}

export function diff(a: Dump, b: Dump): string[] {
  const out: string[] = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) out.push(`${k}: ${a.get(k)} vs ${b.get(k)}`);
  return out;
}

/** Value of a formula typed into an otherwise empty sheet, optionally with data placed at A1. */
export function calc(formula: string, data: (string | number | boolean | null)[][] = [], mode: 'auto' | 'interpreter' = 'auto'): Scalar | Scalar[][] {
  const w = new Workbook();
  w.engine.mode = mode;
  w.engine.clock = () => Date.UTC(2024, 1, 29, 12);
  w.edit('data', () => data.forEach((row, r) => row.forEach((v, c) => w.setValue(1, r, c, v))));
  w.set(1, 0, 100, formula);
  const cell = w.engine.sheets.get(1)?.get(0, 100);
  if (cell?.spill instanceof Matrix) return cell.spill.toRows();
  return cell?.v ?? null;
}
