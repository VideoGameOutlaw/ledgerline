/**
 * Dependency graph. Edges to single cells live in a hash map; edges to areas go through
 * shared range nodes held in one R-tree per sheet, so SUM over 100k cells is one edge.
 * Heights are topological labels: every cell is strictly higher than what it reads.
 */
import { cellKey, MAX_COLS, type Rect } from '../core/address.ts';
import type { Node, RefPart } from '../core/ast.ts';
import type { Area } from '../core/value.ts';
import type { Code } from './compile.ts';
import type { RangeCache } from './context.ts';
import { RTree } from './rtree.ts';
import type { Cell, Sheet } from './sheet.ts';
import type { Kernel } from './wasm.ts';

/** One formula shared by every cell whose R1C1 text is the same. */
export interface Formula {
  readonly key: string;
  readonly ast: Node;
  readonly code: Code;
  readonly deps: Dep[];
  readonly names: ReadonlySet<string>;
  readonly volatile: boolean;
  readonly positional: boolean;
  readonly subtotal: boolean;
  /** undefined: not tried; null: not expressible. */
  kernel: Kernel | null | undefined;
  users: number;
}

export type Dep = { k: 'area'; sheet: number | null; a: RefPart; b: RefPart } | { k: 'abs'; area: Area } | { k: 'row'; table: Extract<Node, { t: 'table' }> };

export class RangeNode implements Rect, RangeCache {
  readonly sheet: number;
  readonly r1: number;
  readonly c1: number;
  readonly r2: number;
  readonly c2: number;
  readonly id: string;
  users = new Set<Cell>();
  height = 0;
  /** Recalculation in which every user is already queued. */
  stamp = 0;
  exact: Map<string | number, number> | null = null;
  matrix: RangeCache['matrix'] = null;
  sum = 0;
  count = 0;
  hasSum = false;
  constructor(a: Area, id: string) { this.sheet = a.sheet; this.r1 = a.r1; this.c1 = a.c1; this.r2 = a.r2; this.c2 = a.c2; this.id = id; }
  invalidate(): void { this.exact = null; this.matrix = null; this.hasSum = false; }
}

type Users = Cell | Set<Cell>;

export class SheetGraph {
  cells = new Map<number, Users>();
  tree = new RTree<RangeNode>();
  byId = new Map<string, RangeNode>();
  spills = new RTree<SpillRect>();

  addCell(key: number, user: Cell): void {
    const u = this.cells.get(key);
    if (!u) this.cells.set(key, user);
    else if (u instanceof Set) u.add(user);
    else if (u !== user) this.cells.set(key, new Set([u, user]));
  }
  removeCell(key: number, user: Cell): void {
    const u = this.cells.get(key);
    if (u instanceof Set) { u.delete(user); if (u.size === 0) this.cells.delete(key); }
    else if (u === user) this.cells.delete(key);
  }
  eachUser(key: number, f: (c: Cell) => void): void {
    const u = this.cells.get(key);
    if (u instanceof Set) for (const c of u) f(c);
    else if (u) f(u);
  }
}

export interface SpillRect extends Rect { anchor: Cell }

const rangeId = (a: Area): string => `${a.r1}:${a.c1}:${a.r2}:${a.c2}`;
/** Areas this small become direct cell edges. */
const SMALL = 4;

export class Graph {
  readonly sheets = new Map<number, SheetGraph>();
  private readonly store: (id: number) => Sheet | undefined;
  constructor(store: (id: number) => Sheet | undefined) { this.store = store; }

  of(sheet: number): SheetGraph {
    let g = this.sheets.get(sheet);
    if (!g) { g = new SheetGraph(); this.sheets.set(sheet, g); }
    return g;
  }

  clear(): void { this.sheets.clear(); }

  rangeNode(a: Area): RangeNode | null { return this.sheets.get(a.sheet)?.byId.get(rangeId(a)) ?? null; }

  /** Adds an edge from an area to a user; returns the range node when one is used. */
  link(a: Area, user: Cell): RangeNode | null {
    const g = this.of(a.sheet);
    if (a.rows * a.cols <= SMALL) {
      for (let r = a.r1; r <= a.r2; r++) for (let c = a.c1; c <= a.c2; c++) { g.addCell(cellKey(r, c), user); user.precs.push(a.sheet, cellKey(r, c)); }
      return null;
    }
    const n = this.ensureRange(a, g);
    n.users.add(user);
    return n;
  }

  private ensureRange(a: Area, g: SheetGraph): RangeNode {
    const id = rangeId(a);
    let n = g.byId.get(id);
    if (!n) {
      n = new RangeNode(a, id);
      g.byId.set(id, n);
      g.tree.insert(n);
      let h = 0;
      this.store(a.sheet)?.each(a.r1, a.c1, a.r2, a.c2, c => { const t = c.anchor ?? c; if (t.height > h) h = t.height; });
      n.height = h;
    }
    return n;
  }

  unlinkRange(n: RangeNode, user: Cell): void {
    n.users.delete(user);
    if (n.users.size === 0) {
      const g = this.of(n.sheet);
      g.byId.delete(n.id);
      g.tree.delete(n);
    }
  }

  unlinkAll(user: Cell): void {
    for (let i = 0; i < user.precs.length; i += 2) this.of(user.precs[i]).removeCell(user.precs[i + 1], user);
    user.precs = [];
    for (const n of user.ranges) this.unlinkRange(n, user);
    user.ranges = [];
    this.unlinkDynamic(user);
  }

  unlinkDynamic(user: Cell): void {
    if (!user.dynamic) return;
    for (const n of user.dynamic) if (!user.ranges.includes(n)) this.unlinkRange(n, user);
    user.dynamic = null;
  }

  /** Links an area discovered during evaluation; always through a range node. */
  linkDynamic(a: Area, user: Cell): RangeNode {
    const n = this.ensureRange(a, this.of(a.sheet));
    n.users.add(user);
    // Its earlier users may all be queued already; this one is not.
    n.stamp = 0;
    (user.dynamic ??= []).push(n);
    return n;
  }

  /** Direct users and range nodes that see the cell at (r, c). */
  outOf(sheet: number, r: number, c: number, cell: (u: Cell) => void, range: (n: RangeNode) => void): void {
    const g = this.sheets.get(sheet);
    if (!g) return;
    g.eachUser(cellKey(r, c), cell);
    g.tree.search(r, c, r, c, range);
  }

  /** Out-edges of a formula cell including everything that reads its spilled result. */
  out(x: Cell, cell: (u: Cell) => void, range: (n: RangeNode) => void): void {
    if (!x.spill) { this.outOf(x.sheet, x.r, x.c, cell, range); return; }
    const g = this.sheets.get(x.sheet);
    if (!g) return;
    const r2 = x.r + x.spill.rows - 1, c2 = x.c + x.spill.cols - 1;
    for (let r = x.r; r <= r2; r++) for (let c = x.c; c <= c2; c++) g.eachUser(cellKey(r, c), cell);
    g.tree.search(x.r, x.c, r2, c2, range);
  }

  /** Lowest height this formula may have given what it reads now. */
  needed(x: Cell): number {
    let h = 0;
    for (let i = 0; i < x.precs.length; i += 2) {
      const key = x.precs[i + 1];
      const c = this.store(x.precs[i])?.get(Math.floor(key / MAX_COLS), key % MAX_COLS);
      const t = c?.anchor ?? c;
      if (t && t.height > h) h = t.height;
      if (t === x) return Infinity;
    }
    for (const n of x.ranges) if (n.height > h) h = n.height;
    if (x.dynamic) for (const n of x.dynamic) if (n.height > h) h = n.height;
    return h + 1;
  }

  /**
   * Re-establishes heights after formulas changed. Works on the forward cone of the
   * given cells: Kahn's algorithm assigns labels, and whatever it cannot reach sits on
   * or behind a cycle, which Tarjan's algorithm then isolates. Returns the cells whose
   * membership in a cycle changed.
   */
  relabel(seeds: Iterable<Cell>, force = false): Cell[] {
    const cone = new Map<Cell | RangeNode, number>();
    const stack: (Cell | RangeNode)[] = [];
    const wasCyclic = new Set<Cell>();
    const enter = (n: Cell | RangeNode): void => { if (!cone.has(n)) { cone.set(n, 0); stack.push(n); } };
    for (const s of seeds) {
      if (!s.f) continue;
      if (force || s.scc || s.height < this.needed(s)) enter(s);
    }
    if (cone.size === 0) return [];
    const out = (n: Cell | RangeNode, f: (m: Cell | RangeNode) => void): void => {
      if (n instanceof RangeNode) for (const u of n.users) f(u);
      else this.out(n, f, f);
    };
    for (let n = stack.pop(); n; n = stack.pop()) {
      if (!(n instanceof RangeNode) && n.scc) { wasCyclic.add(n); n.scc = null; }
      out(n, enter);
    }
    for (const n of cone.keys()) out(n, m => { cone.set(m, (cone.get(m) ?? 0) + 1); });
    for (const n of cone.keys()) {
      if (n instanceof RangeNode) continue;
      const h = this.needed(n);
      n.height = Math.max(n.height, h === Infinity ? 1 : h);
    }
    const ready: (Cell | RangeNode)[] = [];
    for (const [n, d] of cone) if (d === 0) ready.push(n);
    for (let n = ready.pop(); n; n = ready.pop()) {
      const from = n;
      cone.delete(n);
      out(n, m => {
        const h = m instanceof RangeNode ? from.height : from.height + 1;
        if (m.height < h) m.height = h;
        const d = (cone.get(m) ?? 1) - 1;
        cone.set(m, d);
        if (d === 0) ready.push(m);
      });
    }
    const changed: Cell[] = [];
    if (cone.size) this.cycles(cone, out, wasCyclic, changed);
    for (const c of wasCyclic) if (!c.scc) changed.push(c);
    return changed;
  }

  private cycles(left: Map<Cell | RangeNode, number>, out: (n: Cell | RangeNode, f: (m: Cell | RangeNode) => void) => void, was: Set<Cell>, changed: Cell[]): void {
    const index = new Map<Cell | RangeNode, number>(), low = new Map<Cell | RangeNode, number>();
    const on = new Set<Cell | RangeNode>(), path: (Cell | RangeNode)[] = [], groups: (Cell | RangeNode)[][] = [];
    let next = 0;
    for (const root of left.keys()) {
      if (index.has(root)) continue;
      const work: { n: Cell | RangeNode; kids: (Cell | RangeNode)[]; i: number }[] = [];
      const open = (n: Cell | RangeNode): void => {
        index.set(n, next); low.set(n, next); next++;
        path.push(n); on.add(n);
        const kids: (Cell | RangeNode)[] = [];
        out(n, m => { if (left.has(m)) kids.push(m); });
        work.push({ n, kids, i: 0 });
      };
      open(root);
      while (work.length) {
        const w = work[work.length - 1];
        if (w.i < w.kids.length) {
          const m = w.kids[w.i++];
          if (!index.has(m)) open(m);
          else if (on.has(m)) low.set(w.n, Math.min(low.get(w.n) as number, index.get(m) as number));
          continue;
        }
        work.pop();
        const parent = work.at(-1);
        if (parent) low.set(parent.n, Math.min(low.get(parent.n) as number, low.get(w.n) as number));
        if (low.get(w.n) === index.get(w.n)) {
          const g: (Cell | RangeNode)[] = [];
          for (;;) { const m = path.pop() as Cell | RangeNode; on.delete(m); g.push(m); if (m === w.n) break; }
          groups.push(g);
        }
      }
    }
    for (const g of groups.reverse()) {
      const members = new Set(g);
      let h = 0, self = false;
      for (const n of g) { h = Math.max(h, n.height); out(n, m => { if (m === n) self = true; }); }
      const cells = g.filter((n): n is Cell => !(n instanceof RangeNode));
      const cyclic = g.length > 1 || self;
      for (const n of g) n.height = h;
      if (cyclic) {
        cells.sort((a, b) => a.sheet - b.sheet || a.r - b.r || a.c - b.c);
        for (const c of cells) { c.scc = cells; if (!was.has(c)) changed.push(c); }
      }
      for (const n of g) out(n, m => { if (!members.has(m)) m.height = Math.max(m.height, m instanceof RangeNode ? h : h + 1); });
    }
  }
}
