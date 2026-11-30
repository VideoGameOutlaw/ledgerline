/** Cell storage: each column is a sparse list of 512-row chunks, so ranges skip empty space. */
import { MAX_ROWS } from '../core/address.ts';
import type { Area, Matrix, Scalar } from '../core/value.ts';
import type { Formula, RangeNode, SpillRect } from './graph.ts';
import type { Style } from './style.ts';

export class Cell {
  readonly sheet: number;
  readonly r: number;
  readonly c: number;
  /** Typed literal; null when the cell holds a formula, a spilled value or nothing. */
  raw: Scalar = null;
  /** Current value. */
  v: Scalar = null;
  f: Formula | null = null;
  style: Style | null = null;
  height = 0;
  /** Formula cell this value spilled from. */
  anchor: Cell | null = null;
  /** For a spilling formula: the whole result. */
  spill: Matrix | null = null;
  /** The rectangle a formula would spill into but cannot: occupied, or circular. */
  blocked: Area | null = null;
  spillRect: SpillRect | null = null;
  scc: Cell[] | null = null;
  queued = false;
  evals = 0;
  evalRun = 0;
  /** Recalculation in which a spill put this cell on a cycle. */
  cycleRun = 0;
  ranges: RangeNode[] = [];
  precs: number[] = [];
  dynamic: RangeNode[] | null = null;
  constructor(sheet: number, r: number, c: number) { this.sheet = sheet; this.r = r; this.c = c; }
  /** True when the user put something here. */
  get hasContent(): boolean { return this.f !== null || this.raw !== null; }
}

const CHUNK = 512;

class Column {
  chunks: (Array<Cell | undefined> | undefined)[] = [];
  get(r: number): Cell | undefined { return this.chunks[(r / CHUNK) | 0]?.[r % CHUNK]; }
  set(r: number, cell: Cell | undefined): void {
    const i = (r / CHUNK) | 0;
    let ch = this.chunks[i];
    if (!ch) {
      if (!cell) return;
      while (this.chunks.length < i) this.chunks.push(undefined);
      ch = this.chunks[i] = new Array<Cell | undefined>(CHUNK).fill(undefined);
    }
    ch[r % CHUNK] = cell;
  }
}

export class Sheet {
  readonly id: number;
  name: string;
  private cols: (Column | undefined)[] = [];
  /** One past the last row and column that ever held a cell. */
  usedRows = 0;
  usedCols = 0;
  count = 0;
  constructor(id: number, name: string) { this.id = id; this.name = name; }

  get(r: number, c: number): Cell | undefined { return this.cols[c]?.get(r); }

  ensure(r: number, c: number): Cell {
    let col = this.cols[c];
    if (!col) {
      while (this.cols.length < c) this.cols.push(undefined);
      col = this.cols[c] = new Column();
    }
    let cell = col.get(r);
    if (!cell) {
      cell = new Cell(this.id, r, c);
      col.set(r, cell);
      this.count++;
      if (r >= this.usedRows) this.usedRows = r + 1;
      if (c >= this.usedCols) this.usedCols = c + 1;
    }
    return cell;
  }

  drop(r: number, c: number): void {
    if (this.cols[c]?.get(r)) { this.cols[c]?.set(r, undefined); this.count--; }
  }

  clear(): void { this.cols = []; this.count = 0; this.usedRows = this.usedCols = 0; }

  each(r1: number, c1: number, r2: number, c2: number, f: (cell: Cell) => void): void {
    const lastC = Math.min(c2, this.cols.length - 1);
    for (let c = c1; c <= lastC; c++) {
      const col = this.cols[c];
      if (!col) continue;
      const i1 = (r1 / CHUNK) | 0, i2 = Math.min((r2 / CHUNK) | 0, col.chunks.length - 1);
      for (let i = i1; i <= i2; i++) {
        const ch = col.chunks[i];
        if (!ch) continue;
        const lo = i === i1 ? r1 % CHUNK : 0, hi = i === ((r2 / CHUNK) | 0) ? r2 % CHUNK : CHUNK - 1;
        for (let k = lo; k <= hi; k++) { const cell = ch[k]; if (cell) f(cell); }
      }
    }
  }

  eachCell(f: (cell: Cell) => void): void { this.each(0, 0, MAX_ROWS - 1, this.cols.length, f); }

  /** Next row holding content from `r` in a direction, for Ctrl+Arrow. */
  nextContent(r: number, c: number, dr: number, dc: number, maxR: number, maxC: number): number {
    const has = (a: number, b: number): boolean => { const v = this.get(a, b)?.v; return v !== null && v !== undefined; };
    const limit = dr > 0 ? Math.min(maxR, this.usedRows) : dr < 0 ? 0 : dc > 0 ? Math.min(maxC, this.usedCols) : 0;
    let p = dr ? r : c;
    const step = dr || dc;
    const at = (q: number): boolean => (dr ? has(q, c) : has(r, q));
    const hard = dr > 0 ? maxR : dc > 0 ? maxC : 0;
    if (at(p) && at(p + step)) { while (p !== limit && at(p + step)) p += step; return p; }
    p += step;
    while (step > 0 ? p <= limit : p >= limit) { if (at(p)) return p; p += step; }
    return hard;
  }
}
