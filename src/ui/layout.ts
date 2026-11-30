/** Row and column geometry over a million rows: default sizes plus sparse exceptions with prefix sums. */
import { MAX_COLS, MAX_ROWS } from '../core/address.ts';

const ROW_H = 22;
const COL_W = 84;
export const HEAD_W = 52;
export const HEAD_H = 24;

export class Axis {
  readonly count: number;
  private readonly base: number;
  private keys: number[] = [];
  private sizes: number[] = [];
  private sums: number[] = [];
  constructor(count: number, base: number) { this.count = count; this.base = base; }

  set(sizes: Record<number, number>, hidden: ReadonlySet<number> | null): void {
    const m = new Map<number, number>(Object.entries(sizes).map(([k, v]) => [Number(k), v]));
    if (hidden) for (const h of hidden) m.set(h, 0);
    this.keys = [...m.keys()].sort((a, b) => a - b);
    this.sizes = this.keys.map(k => m.get(k) as number);
    this.sums = [0];
    this.sizes.forEach((s, i) => this.sums.push(this.sums[i] + s - this.base));
  }
  private lower(i: number): number { let lo = 0, hi = this.keys.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.keys[m] < i) lo = m + 1; else hi = m; } return lo; }
  size(i: number): number { const k = this.lower(i); return this.keys[k] === i ? this.sizes[k] : this.base; }
  offset(i: number): number { return i * this.base + (this.sums[this.lower(i)] ?? 0); }
  get total(): number { return this.offset(this.count); }
  /** Index whose span contains pixel p. */
  at(p: number): number {
    let lo = 0, hi = this.count - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.offset(m) <= p) lo = m; else hi = m - 1; }
    while (lo < this.count - 1 && this.size(lo) === 0) lo++;
    return lo;
  }
}

export const newAxes = (): { rows: Axis; cols: Axis } => ({ rows: new Axis(MAX_ROWS, ROW_H), cols: new Axis(MAX_COLS, COL_W) });
