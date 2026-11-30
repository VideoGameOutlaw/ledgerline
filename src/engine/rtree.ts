/** A small R-tree over rectangles: insert with quadratic split, delete, and visits by point or window. */
import type { Rect } from '../core/address.ts';

const MAX = 10;

interface TreeNode<T extends Rect> extends Rect { leaf: boolean; kids: TreeNode<T>[]; items: T[] }

const area = (r: Rect): number => (r.r2 - r.r1 + 1) * (r.c2 - r.c1 + 1);
const merged = (a: Rect, b: Rect): Rect => ({ r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1), r2: Math.max(a.r2, b.r2), c2: Math.max(a.c2, b.c2) });
const growth = (a: Rect, b: Rect): number => area(merged(a, b)) - area(a);
function extend(a: Rect, b: Rect): void {
  if (b.r1 < a.r1) a.r1 = b.r1;
  if (b.c1 < a.c1) a.c1 = b.c1;
  if (b.r2 > a.r2) a.r2 = b.r2;
  if (b.c2 > a.c2) a.c2 = b.c2;
}

export class RTree<T extends Rect> {
  private root: TreeNode<T> = RTree.node<T>(true);
  size = 0;
  /** Nodes touched by queries, for the complexity tests. */
  visits = 0;

  private static node<T extends Rect>(leaf: boolean): TreeNode<T> {
    return { r1: Infinity, c1: Infinity, r2: -Infinity, c2: -Infinity, leaf, kids: [], items: [] };
  }

  insert(item: T): void {
    this.size++;
    const split = this.add(this.root, item);
    if (split) {
      const old = this.root;
      this.root = RTree.node<T>(false);
      this.root.kids = [old, split];
      extend(this.root, old);
      extend(this.root, split);
    }
  }

  private add(n: TreeNode<T>, item: T): TreeNode<T> | null {
    extend(n, item);
    if (n.leaf) {
      n.items.push(item);
      if (n.items.length <= MAX) return null;
      const [x, y] = this.split(n.items);
      n.items = x;
      const other = RTree.node<T>(true);
      other.items = y;
      this.refit(n);
      this.refit(other);
      return other;
    }
    let best = n.kids[0], cost = Infinity, size = Infinity;
    for (const k of n.kids) {
      const g = growth(k, item), a = area(k);
      if (g < cost || (g === cost && a < size)) { best = k; cost = g; size = a; }
    }
    const extra = this.add(best, item);
    if (!extra) return null;
    n.kids.push(extra);
    if (n.kids.length <= MAX) return null;
    const [x, y] = this.split(n.kids);
    n.kids = x;
    const other = RTree.node<T>(false);
    other.kids = y;
    this.refit(n);
    this.refit(other);
    return other;
  }

  private refit(n: TreeNode<T>): void {
    n.r1 = n.c1 = Infinity;
    n.r2 = n.c2 = -Infinity;
    for (const k of n.leaf ? n.items : n.kids) extend(n, k);
  }

  private split<U extends Rect>(xs: U[]): [U[], U[]] {
    let s1 = 0, s2 = 1, worst = -Infinity;
    for (let i = 0; i < xs.length; i++) {
      for (let j = i + 1; j < xs.length; j++) {
        const waste = area(merged(xs[i], xs[j])) - area(xs[i]) - area(xs[j]);
        if (waste > worst) { worst = waste; s1 = i; s2 = j; }
      }
    }
    const a = [xs[s1]], b = [xs[s2]];
    const ra: Rect = merged(xs[s1], xs[s1]), rb: Rect = merged(xs[s2], xs[s2]);
    const min = Math.floor(xs.length * 0.4);
    let left = xs.length - 2;
    xs.forEach((x, i) => {
      if (i === s1 || i === s2) return;
      const toA = a.length + left <= min ? true : b.length + left <= min ? false : growth(ra, x) - growth(rb, x) < 0 || (growth(ra, x) === growth(rb, x) && a.length < b.length);
      if (toA) { a.push(x); extend(ra, x); } else { b.push(x); extend(rb, x); }
      left--;
    });
    return [a, b];
  }

  delete(item: T): boolean {
    const ok = this.remove(this.root, item);
    if (ok) {
      this.size--;
      while (!this.root.leaf && this.root.kids.length === 1) this.root = this.root.kids[0];
      if (!this.root.leaf && this.root.kids.length === 0) this.root = RTree.node<T>(true);
    }
    return ok;
  }

  private remove(n: TreeNode<T>, item: T): boolean {
    if (item.r1 < n.r1 || item.r2 > n.r2 || item.c1 < n.c1 || item.c2 > n.c2) return false;
    if (n.leaf) {
      const i = n.items.indexOf(item);
      if (i < 0) return false;
      n.items.splice(i, 1);
      this.refit(n);
      return true;
    }
    for (let i = 0; i < n.kids.length; i++) {
      const k = n.kids[i];
      if (this.remove(k, item)) {
        if ((k.leaf ? k.items : k.kids).length === 0) n.kids.splice(i, 1);
        this.refit(n);
        return true;
      }
    }
    return false;
  }

  search(r1: number, c1: number, r2: number, c2: number, f: (item: T) => void): void {
    const go = (n: TreeNode<T>): void => {
      this.visits++;
      if (n.leaf) {
        for (const it of n.items) if (it.r1 <= r2 && it.r2 >= r1 && it.c1 <= c2 && it.c2 >= c1) f(it);
        return;
      }
      for (const k of n.kids) if (k.r1 <= r2 && k.r2 >= r1 && k.c1 <= c2 && k.c2 >= c1) go(k);
    };
    if (this.size) go(this.root);
  }
}
