/** Dirty cells bucketed by height, lowest first. */
import type { Cell } from './sheet.ts';

export class HeightQueue {
  private heap: number[] = [];
  private buckets = new Map<number, Cell[]>();

  push(c: Cell): void {
    const b = this.buckets.get(c.height);
    if (b) { b.push(c); return; }
    this.buckets.set(c.height, [c]);
    const h = this.heap;
    let i = h.length;
    h.push(c.height);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p] <= h[i]) break;
      const t = h[p]; h[p] = h[i]; h[i] = t;
      i = p;
    }
  }

  /** Removes and returns the whole lowest bucket. */
  pop(): { height: number; cells: Cell[] } | null {
    const h = this.heap;
    if (h.length === 0) return null;
    const height = h[0];
    const last = h.pop() as number;
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < h.length && h[l] < h[m]) m = l;
        if (r < h.length && h[r] < h[m]) m = r;
        if (m === i) break;
        const t = h[m]; h[m] = h[i]; h[i] = t;
        i = m;
      }
    }
    const cells = this.buckets.get(height) as Cell[];
    this.buckets.delete(height);
    return { height, cells };
  }
}
