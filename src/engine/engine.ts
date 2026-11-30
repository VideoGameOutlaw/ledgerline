/** Evaluation and incremental recalculation. */
import { cellKey, MAX_COLS, MAX_ROWS } from '../core/address.ts';
import { children, type Node } from '../core/ast.ts';
import { parseFormula, FormulaSyntaxError } from '../core/parser.ts';
import { printFormula } from '../core/printer.ts';
import { Area, CellError, ERR, Lambda, Matrix, sameScalar, type Scalar, type Value } from '../core/value.ts';
import { compileFormula } from './compile.ts';
import { EvalCtx, FUNCTIONS, type Host, type RangeCache } from './context.ts';
import { Graph, type Dep, type Formula, type RangeNode, type SpillRect } from './graph.ts';
import { areaOf, interpret, type Binder } from './interp.ts';
import { HeightQueue } from './queue.ts';
import { Cell, Sheet } from './sheet.ts';
import { BATCH, makeKernel } from './wasm.ts';

export interface Table { name: string; sheet: number; r1: number; c1: number; r2: number; c2: number; columns: string[]; totals: boolean }
export interface DefinedName { name: string; text: string; node: Node }
export interface Stats { evaluated: number; wasm: number; cutoffs: number; changed: number; ms: number }
export interface Wave { sheet: number; r: number; c: number; height: number; changed: boolean }
export type Mode = 'auto' | 'closures' | 'interpreter';
export type AsyncFn = (args: Scalar[]) => Promise<Scalar>;

const MAX_EVALS = 60;
const WASM_MIN = 48;

const isFunction = (n: string): boolean => n === 'LET' || n === 'LAMBDA' || FUNCTIONS.has(n);

export class Engine implements Host, Binder {
  readonly sheets = new Map<number, Sheet>();
  order: number[] = [];
  readonly graph: Graph = new Graph(id => this.sheets.get(id));
  readonly formulas = new Map<string, Formula>();
  readonly names = new Map<string, DefinedName>();
  readonly tables = new Map<string, Table>();
  readonly hidden = new Map<number, Set<number>>();
  readonly asyncFns = new Map<string, AsyncFn>();
  readonly ctx: EvalCtx = new EvalCtx(this);
  mode: Mode = 'auto';
  iterative = { on: false, max: 100, epsilon: 0.001 };
  stats: Stats = { evaluated: 0, wasm: 0, cutoffs: 0, changed: 0, ms: 0 };
  trace: Wave[] | null = null;
  clock: () => number = () => Date.now();
  now = 0;
  onAsync: (() => void) | null = null;
  private seed = 0x2f6e2b1;
  private run = 0;
  private queue = new HeightQueue();
  private volatiles = new Set<Cell>();
  private blocked = new Set<Cell>();
  private newFormulas = new Set<Cell>();
  private changed = new Set<Cell>();
  private asyncCache = new Map<string, Scalar>();
  private asyncUsers = new Map<string, Set<Cell>>();
  private nextSheet = 1;

  // ---- Host -------------------------------------------------------------

  random(): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  reseed(n: number): void { this.seed = n | 0; }
  cell(sheet: number, r: number, c: number): Scalar { return this.sheets.get(sheet)?.get(r, c)?.v ?? null; }
  each(a: Area, f: (v: Scalar, r: number, c: number) => void): void {
    this.sheets.get(a.sheet)?.each(a.r1, a.c1, a.r2, a.c2, c => { if (c.v !== null) f(c.v, c.r, c.c); });
  }
  usedRows(sheet: number): number { return this.sheets.get(sheet)?.usedRows ?? 0; }
  usedCols(sheet: number): number { return this.sheets.get(sheet)?.usedCols ?? 0; }
  spillArea(sheet: number, r: number, c: number): Area | null {
    const cell = this.sheets.get(sheet)?.get(r, c);
    return cell?.spill ? new Area(sheet, r, c, r + cell.spill.rows - 1, c + cell.spill.cols - 1) : null;
  }
  rangeCache(a: Area): RangeCache | null { return this.graph.rangeNode(a); }
  rowHidden(sheet: number, r: number): boolean { return this.hidden.get(sheet)?.has(r) ?? false; }
  sheetName(id: number): string { return this.sheets.get(id)?.name ?? '#REF'; }
  sheetByName(name: string): number | null {
    const low = name.toLowerCase();
    for (const id of this.order) if (this.sheets.get(id)?.name.toLowerCase() === low) return id;
    return null;
  }
  parseRef(text: string, x: EvalCtx, r1c1: boolean): Area {
    let node: Node;
    try { node = parseFormula(text, { row: x.row, col: x.col, r1c1, sheetId: n => this.sheetByName(n) }); } catch (e) { if (e instanceof FormulaSyntaxError) throw ERR.REF; throw e; }
    if (node.t !== 'ref' && node.t !== 'area' && node.t !== 'name' && node.t !== 'table') throw ERR.REF;
    const v = interpret(node, x, this);
    if (!(v instanceof Area)) throw v instanceof CellError ? v : ERR.REF;
    return v;
  }
  formulaText(sheet: number, r: number, c: number): string | null {
    const cell = this.sheets.get(sheet)?.get(r, c);
    return cell?.f ? '=' + this.print(cell.f.ast, r, c) : null;
  }
  isSubtotal(sheet: number, r: number, c: number): boolean { return this.sheets.get(sheet)?.get(r, c)?.f?.subtotal ?? false; }

  asyncCall(name: string, args: Scalar[], x: EvalCtx): Scalar {
    const key = name + JSON.stringify(args);
    const hit = this.asyncCache.get(key);
    if (hit !== undefined) return hit;
    const cell = this.sheets.get(x.sheet)?.get(x.row, x.col);
    let users = this.asyncUsers.get(key);
    if (!users) {
      users = new Set();
      this.asyncUsers.set(key, users);
      const f = this.asyncFns.get(name);
      if (!f) return ERR.NAME;
      const done = (v: Scalar): void => {
        if (this.asyncCache.size > 1000) this.asyncCache.clear();
        this.asyncCache.set(key, v);
        const waiting = this.asyncUsers.get(key);
        this.asyncUsers.delete(key);
        if (waiting) for (const c of waiting) if (c.f) this.enqueue(c);
        this.recalc(false);
        this.onAsync?.();
      };
      f(args).then(done, () => done(ERR.VALUE));
    }
    if (cell) users.add(cell);
    return ERR.BUSY;
  }

  // ---- Binder -----------------------------------------------------------

  nameNode(name: string): Node | null { return this.names.get(name.toLowerCase())?.node ?? null; }

  tableArea(n: Extract<Node, { t: 'table' }>, sheet: number, row: number): Area | CellError {
    const t = this.tables.get(n.table.toLowerCase());
    if (!t) return ERR.NAME;
    const find = (name: string): number => t.columns.findIndex(c => c.toLowerCase() === name.toLowerCase());
    let c1 = t.c1, c2 = t.c2;
    if (n.from !== null) {
      const i = find(n.from), j = n.to === null ? i : find(n.to);
      if (i < 0 || j < 0) return ERR.REF;
      c1 = t.c1 + Math.min(i, j);
      c2 = t.c1 + Math.max(i, j);
    }
    const top = t.r1 + 1, bottom = t.totals ? t.r2 - 1 : t.r2;
    switch (n.item) {
      case 'data': return new Area(t.sheet, top, c1, Math.max(top, bottom), c2);
      case 'headers': return new Area(t.sheet, t.r1, c1, t.r1, c2);
      case 'totals': return t.totals ? new Area(t.sheet, t.r2, c1, t.r2, c2) : ERR.REF;
      case 'all': return new Area(t.sheet, t.r1, c1, t.r2, c2);
      case 'row': return sheet === t.sheet && row >= top && row <= bottom ? new Area(t.sheet, row, c1, row, c2) : ERR.VALUE;
    }
  }

  hostTable(sheet: number, r: number, c: number): string | null {
    for (const t of this.tables.values()) if (t.sheet === sheet && r >= t.r1 && r <= t.r2 && c >= t.c1 && c <= t.c2) return t.name;
    return null;
  }

  // ---- Formulas ---------------------------------------------------------

  parse(text: string, sheet: number, r: number, c: number, r1c1 = false): Node {
    return parseFormula(text, { row: r, col: c, r1c1, sheetId: n => this.sheetByName(n), hostTable: () => this.hostTable(sheet, r, c), isFunction });
  }
  print(ast: Node, r: number, c: number, r1c1 = false): string {
    return printFormula(ast, { row: r, col: c, r1c1, sheetName: id => this.sheetName(id) });
  }

  intern(ast: Node): Formula {
    const key = JSON.stringify(ast);
    let f = this.formulas.get(key);
    if (f) return f;
    f = this.build(key, ast);
    this.formulas.set(key, f);
    return f;
  }

  private build(key: string, ast: Node): Formula {
    const deps: Dep[] = [], names = new Set<string>(), seen = new Set<string>();
    let volatile = false, positional = false, subtotal = false;
    const go = (n: Node): void => {
      switch (n.t) {
        case 'ref': push({ k: 'area', sheet: n.sheet, a: n.p, b: n.p }); return;
        case 'area': if (n.kind !== 'cells') positional = true; push({ k: 'area', sheet: n.sheet, a: n.a, b: n.b }); return;
        case 'table': {
          names.add('table:' + n.table.toLowerCase());
          if (n.item === 'row') { deps.push({ k: 'row', table: n }); return; }
          const a = this.tableArea(n, 0, 0);
          if (a instanceof Area) deps.push({ k: 'abs', area: a });
          return;
        }
        case 'name': named(n.name); return;
        case 'call': {
          const d = FUNCTIONS.get(n.name);
          if (d) {
            if (d.volatile) volatile = true;
            if (d.positional) positional = true;
            if (n.name === 'SUBTOTAL' || n.name === 'AGGREGATE') subtotal = true;
          } else if (n.name !== 'LET' && n.name !== 'LAMBDA') named(n.name);
          break;
        }
        case 'bin': if (n.op === ':') volatile = true; break;
        case 'un': if (n.op === '@') positional = true; break;
        default: break;
      }
      for (const k of children(n)) go(k);
    };
    const push = (d: Extract<Dep, { k: 'area' }>): void => {
      const id = JSON.stringify(d);
      if (!seen.has(id)) { seen.add(id); deps.push(d); }
    };
    const named = (name: string): void => {
      const low = name.toLowerCase();
      if (names.has(low)) return;
      names.add(low);
      const def = this.names.get(low);
      if (def) go(def.node);
    };
    go(ast);
    return { key, ast, code: compileFormula(ast, this), deps, names, volatile, positional, subtotal, kernel: undefined, users: 0 };
  }

  /** Rebuilds formulas that mention any of these names or tables ("table:x"). */
  rebind(changed: ReadonlySet<string>): void {
    const swap = new Map<Formula, Formula>();
    for (const [key, f] of [...this.formulas]) {
      for (const n of f.names) if (changed.has(n)) { const g = this.build(key, f.ast); swap.set(f, g); this.formulas.set(key, g); break; }
    }
    if (swap.size === 0) return;
    for (const s of this.sheets.values()) s.eachCell(c => { const g = c.f && swap.get(c.f); if (g) this.setContent(c.sheet, c.r, c.c, null, g); });
  }

  // ---- Content ----------------------------------------------------------

  addSheet(name: string, id?: number): Sheet {
    const s = new Sheet(id ?? this.nextSheet, name);
    this.nextSheet = Math.max(this.nextSheet, s.id) + 1;
    this.sheets.set(s.id, s);
    this.order.push(s.id);
    return s;
  }

  setContent(sheet: number, r: number, c: number, raw: Scalar, f: Formula | null): void {
    const s = this.sheets.get(sheet);
    if (!s) return;
    const cell = s.get(r, c) ?? (raw !== null || f ? s.ensure(r, c) : null);
    if (!cell) return;
    const had = cell.hasContent;
    this.detach(cell);
    if (cell.anchor && (raw !== null || f)) {
      const a = cell.anchor;
      cell.anchor = null;
      this.enqueue(a);
    }
    cell.raw = raw;
    if (f) {
      f = this.formulas.get(f.key) ?? this.intern(f.ast);
      cell.f = f;
      f.users++;
      if (f.volatile) this.volatiles.add(cell);
      this.linkDeps(cell, f);
      this.newFormulas.add(cell);
    } else if (!cell.anchor) {
      cell.height = 0;
      if (!sameScalar(cell.v, raw)) { cell.v = raw; this.changed.add(cell); }
    }
    if (had !== cell.hasContent) this.retryBlocked(sheet, r, c, r, c);
  }

  private linkDeps(cell: Cell, f: Formula): void {
    for (const d of f.deps) {
      const a = d.k === 'abs' ? d.area : d.k === 'row' ? this.tableArea(d.table, cell.sheet, cell.r) : areaOf(d.sheet ?? cell.sheet, d.a, d.b, cell.r, cell.c);
      if (a instanceof Area) { const n = this.graph.link(a, cell); if (n) cell.ranges.push(n); }
    }
  }

  /** Removes a formula and everything it owns, leaving the last value in place. */
  private detach(cell: Cell): void {
    if (!cell.f) return;
    const f = cell.f;
    if (cell.scc) for (const m of cell.scc) if (m !== cell && m.f) this.newFormulas.add(m);
    cell.scc = null;
    this.newFormulas.delete(cell);
    if (cell.spill) this.clearSpill(cell);
    this.graph.unlinkAll(cell);
    this.volatiles.delete(cell);
    this.blocked.delete(cell);
    cell.blocked = null;
    cell.f = null;
    if (--f.users === 0 && this.formulas.get(f.key) === f) this.formulas.delete(f.key);
  }

  /** Queues a formula for evaluation in the next recalculation. */
  enqueue(c: Cell): void {
    if (c.queued || !c.f) return;
    c.queued = true;
    this.queue.push(c);
  }

  touch(sheet: number, r: number, c: number): void { this.notify(sheet, r, c); }

  private notify(sheet: number, r: number, c: number): void {
    this.graph.outOf(sheet, r, c, u => this.enqueue(u), n => this.hitRange(n));
  }
  private hitRange(n: RangeNode): void {
    n.invalidate();
    if (n.stamp === this.run) return;
    n.stamp = this.run;
    for (const u of n.users) this.enqueue(u);
  }

  private retryBlocked(sheet: number, r1: number, c1: number, r2: number, c2: number): void {
    for (const b of this.blocked) {
      const a = b.blocked;
      if (a && a.sheet === sheet && a.r1 <= r2 && a.r2 >= r1 && a.c1 <= c2 && a.c2 >= c1) this.enqueue(b);
    }
  }

  // ---- Spills -----------------------------------------------------------

  private clearSpill(cell: Cell): void {
    const m = cell.spill;
    if (!m) return;
    const s = this.sheets.get(cell.sheet) as Sheet;
    cell.spill = null;
    if (cell.spillRect) { this.graph.of(cell.sheet).spills.delete(cell.spillRect); cell.spillRect = null; }
    for (let i = 0; i < m.rows; i++) {
      for (let j = 0; j < m.cols; j++) {
        const t = s.get(cell.r + i, cell.c + j);
        if (!t || t === cell || t.anchor !== cell) continue;
        t.anchor = null;
        if (t.v !== null) { t.v = null; this.notify(t.sheet, t.r, t.c); }
        if (!t.style) s.drop(t.r, t.c);
      }
    }
    this.notify(cell.sheet, cell.r, cell.c);
    this.retryBlocked(cell.sheet, cell.r, cell.c, cell.r + m.rows - 1, cell.c + m.cols - 1);
  }

  private setSpill(cell: Cell, m: Matrix): void {
    const s = this.sheets.get(cell.sheet) as Sheet;
    const want = new Area(cell.sheet, cell.r, cell.c, cell.r + m.rows - 1, cell.c + m.cols - 1);
    const g = this.graph.of(cell.sheet);
    let ok = want.r2 < MAX_ROWS && want.c2 < MAX_COLS && m.rows * m.cols <= 1_000_000;
    const evict: Cell[] = [];
    if (ok) {
      s.each(want.r1, want.c1, want.r2, want.c2, t => { if (t !== cell && t.hasContent) ok = false; });
      // Overlapping spills: the anchor that comes first in reading order wins.
      g.spills.search(want.r1, want.c1, want.r2, want.c2, o => {
        if (o.anchor === cell) return;
        if (o.anchor.r < cell.r || (o.anchor.r === cell.r && o.anchor.c < cell.c)) ok = false;
        else evict.push(o.anchor);
      });
    }
    if (!ok) {
      this.clearSpill(cell);
      cell.blocked = want;
      this.blocked.add(cell);
      this.setScalar(cell, ERR.SPILL);
      return;
    }
    for (const o of evict) {
      const sp = o.spill as Matrix;
      this.clearSpill(o);
      o.blocked = new Area(o.sheet, o.r, o.c, o.r + sp.rows - 1, o.c + sp.cols - 1);
      this.blocked.add(o);
      this.setScalar(o, ERR.SPILL);
    }
    this.blocked.delete(cell);
    cell.blocked = null;
    const old = cell.spill;
    const reshaped = !old || old.rows !== m.rows || old.cols !== m.cols;
    if (old && reshaped) {
      if (cell.spillRect) g.spills.delete(cell.spillRect);
      for (let i = 0; i < old.rows; i++) {
        for (let j = 0; j < old.cols; j++) {
          if (i < m.rows && j < m.cols) continue;
          const t = s.get(cell.r + i, cell.c + j);
          if (!t || t.anchor !== cell) continue;
          t.anchor = null;
          if (t.v !== null) { t.v = null; this.notify(t.sheet, t.r, t.c); }
          if (!t.style) s.drop(t.r, t.c);
        }
      }
    }
    cell.spill = m;
    if (reshaped) {
      const rect: SpillRect = { r1: want.r1, c1: want.c1, r2: want.r2, c2: want.c2, anchor: cell };
      g.spills.insert(rect);
      cell.spillRect = rect;
    }
    let any = false;
    for (let i = 0; i < m.rows; i++) {
      for (let j = 0; j < m.cols; j++) {
        const t = s.ensure(cell.r + i, cell.c + j);
        if (t !== cell) t.anchor = cell;
        const v = m.data[i * m.cols + j];
        if (sameScalar(t.v, v)) continue;
        t.v = v;
        any = true;
        this.notify(t.sheet, t.r, t.c);
      }
    }
    // A1# is linked to the anchor, so any change inside the spill also wakes the anchor's readers.
    if (any) { this.stats.changed++; this.notify(cell.sheet, cell.r, cell.c); } else this.stats.cutoffs++;
    if (old && reshaped) this.retryBlocked(cell.sheet, cell.r, cell.c, cell.r + old.rows - 1, cell.c + old.cols - 1);
    if (reshaped) {
      // The shape itself is an input of A1#, even when the corner value stays the same.
      this.notify(cell.sheet, cell.r, cell.c);
      // A formula parked on a spill cycle over this area may now simply be blocked by it.
      for (const b of this.blocked) if (b.scc && b.blocked && b.blocked.sheet === want.sheet && b.blocked.r1 <= want.r2 && b.blocked.r2 >= want.r1 && b.blocked.c1 <= want.c2 && b.blocked.c2 >= want.c1) this.enqueue(b);
      let low = false;
      this.graph.out(cell, u => { if (u.height <= cell.height) low = true; }, n => { if (n.height < cell.height) low = true; });
      if (low) for (const x of this.graph.relabel([cell], true)) this.enqueue(x);
      // A cycle closed by the spill itself may open again when the spill area changes.
      if (cell.scc) {
        for (const c of cell.scc) c.cycleRun = this.run;
        cell.blocked = want;
        this.blocked.add(cell);
      }
    }
  }

  private setScalar(cell: Cell, v: Scalar): void {
    if (sameScalar(cell.v, v)) { this.stats.cutoffs++; return; }
    cell.v = v;
    this.stats.changed++;
    this.notify(cell.sheet, cell.r, cell.c);
  }

  // ---- Evaluation -------------------------------------------------------

  /** Evaluates a node as if it stood in a cell, without storing anything. */
  evalAt(f: Formula, sheet: number, r: number, c: number): Scalar | Matrix {
    const x = this.ctx;
    x.sheet = sheet; x.row = r; x.col = c; x.frame = null; x.depth = 0; x.dynamic = [];
    try {
      const v: Value = this.mode === 'interpreter' ? interpret(f.ast, x, this) : f.code(x);
      if (v instanceof Lambda) return ERR.CALC;
      const d = x.deref(v);
      if (!(d instanceof Matrix)) return d === null ? 0 : typeof d === 'number' ? d + 0 : d;
      if (d.data.length === 0) return ERR.CALC;
      if (d.data.length === 1) return d.data[0] ?? 0;
      return new Matrix(d.rows, d.cols, d.data.map(s => (s === null ? 0 : s)));
    } catch (e) {
      if (e instanceof CellError) return e;
      if (e instanceof RangeError) return ERR.NUM;
      throw e;
    }
  }

  private evaluate(cell: Cell): void {
    const f = cell.f;
    if (!f) return;
    if (cell.scc) { this.evaluateCycle(cell.scc); return; }
    if (cell.evalRun !== this.run) { cell.evalRun = this.run; cell.evals = 0; }
    for (const n of cell.ranges) n.stamp = 0;
    if (cell.dynamic) for (const n of cell.dynamic) n.stamp = 0;
    if (++cell.evals > MAX_EVALS) { this.clearSpill(cell); this.setScalar(cell, ERR.CIRC); return; }
    this.stats.evaluated++;
    const v = this.evalAt(f, cell.sheet, cell.r, cell.c);
    if (this.ctx.dynamic.length || cell.dynamic) this.syncDynamic(cell, this.ctx.dynamic);
    if (cell.scc) { this.enqueue(cell); return; }
    const before = this.stats.changed;
    this.store(cell, v);
    this.trace?.push({ sheet: cell.sheet, r: cell.r, c: cell.c, height: cell.height, changed: this.stats.changed > before });
  }

  private store(cell: Cell, v: Scalar | Matrix): void {
    if (v instanceof Matrix) { this.setSpill(cell, v); return; }
    if (cell.spill) this.clearSpill(cell);
    if (cell.blocked) { cell.blocked = null; this.blocked.delete(cell); }
    this.setScalar(cell, v);
  }

  private syncDynamic(cell: Cell, areas: Area[]): void {
    const old = cell.dynamic;
    if (old && old.length === areas.length && areas.every((a, i) => old[i].sheet === a.sheet && old[i].r1 === a.r1 && old[i].c1 === a.c1 && old[i].r2 === a.r2 && old[i].c2 === a.c2)) return;
    const kept = areas.slice();
    this.graph.unlinkDynamic(cell);
    for (const a of kept) this.graph.linkDynamic(a, cell);
    for (const c of this.graph.relabel([cell])) this.enqueue(c);
  }

  private evaluateCycle(cells: Cell[]): void {
    if (cells.some(c => c.blocked) && cells[0].cycleRun !== this.run) {
      for (const c of cells) c.scc = null;
      for (const c of this.graph.relabel(cells, true)) this.enqueue(c);
      for (const c of cells) { c.cycleRun = this.run; this.enqueue(c); }
      return;
    }
    if (!this.iterative.on) {
      for (const c of cells) {
        c.queued = false;
        if (c.spill) {
          c.blocked = new Area(c.sheet, c.r, c.c, c.r + c.spill.rows - 1, c.c + c.spill.cols - 1);
          this.blocked.add(c);
          this.clearSpill(c);
        }
        c.cycleRun = this.run;
        this.setScalar(c, ERR.CIRC);
      }
      return;
    }
    const start = cells.map(c => c.v);
    for (const c of cells) if (c.v instanceof CellError) c.v = 0;
    for (let k = 0; k < this.iterative.max; k++) {
      let delta = 0;
      for (const c of cells) {
        if (!c.f) continue;
        for (const n of c.ranges) n.invalidate();
        this.stats.evaluated++;
        const raw = this.evalAt(c.f, c.sheet, c.r, c.c);
        const v = raw instanceof Matrix ? raw.data[0] : raw;
        delta = Math.max(delta, typeof v === 'number' && typeof c.v === 'number' ? Math.abs(v - c.v) : sameScalar(v, c.v) ? 0 : Infinity);
        c.v = v;
      }
      if (delta <= this.iterative.epsilon) break;
    }
    const members = new Set(cells);
    cells.forEach((c, i) => {
      c.queued = false;
      if (sameScalar(c.v, start[i])) return;
      this.stats.changed++;
      this.graph.outOf(c.sheet, c.r, c.c, u => { if (!members.has(u)) this.enqueue(u); }, n => { n.invalidate(); for (const u of n.users) if (!members.has(u)) this.enqueue(u); });
    });
  }

  /** Runs one same-height group of a shared formula through its WebAssembly kernel. */
  private runKernel(f: Formula, cells: Cell[]): boolean {
    if (f.kernel === undefined) f.kernel = makeKernel(f.ast);
    const k = f.kernel;
    if (!k) return false;
    const views = k.inputs.map((_, i) => k.input(i));
    // Rows with a text, logical or error input go to the closures; comparisons would swallow a NaN.
    const bad = new Uint8Array(BATCH);
    for (let base = 0; base < cells.length; base += BATCH) {
      const n = Math.min(BATCH, cells.length - base);
      bad.fill(0);
      k.inputs.forEach((inp, i) => {
        const view = views[i], p = inp.p;
        for (let j = 0; j < n; j++) {
          const c = cells[base + j];
          const r = p.ra ? p.r : p.r + c.r, cc = p.ca ? p.c : p.c + c.c;
          const v = r < 0 || cc < 0 ? ERR.REF : this.cell(inp.sheet ?? c.sheet, r, cc);
          if (typeof v === 'number') view[j] = v;
          else { view[j] = 0; if (v !== null || !k.blankIsZero) bad[j] = 1; }
        }
      });
      k.run(n);
      const out = k.output.slice(0, n);
      for (let j = 0; j < n; j++) {
        const c = cells[base + j];
        c.queued = false;
        const v = out[j];
        if (bad[j] || v !== v) { this.evaluate(c); continue; }
        this.stats.evaluated++;
        this.stats.wasm++;
        const before = this.stats.changed;
        this.store(c, v);
        this.trace?.push({ sheet: c.sheet, r: c.r, c: c.c, height: c.height, changed: this.stats.changed > before });
      }
    }
    return true;
  }

  /** Brings every value up to date. Only cells whose inputs changed are evaluated. */
  recalc(volatile = true): Stats {
    const t0 = performance.now();
    this.run++;
    this.now = this.clock();
    this.stats = { evaluated: 0, wasm: 0, cutoffs: 0, changed: 0, ms: 0 };
    if (volatile) {
      for (const v of this.volatiles) {
        if (v.scc && v.dynamic) { this.graph.unlinkDynamic(v); this.newFormulas.add(v); }
        this.enqueue(v);
      }
    }
    for (const c of this.graph.relabel(this.newFormulas)) this.enqueue(c);
    for (const c of this.newFormulas) this.enqueue(c);
    this.newFormulas.clear();
    for (const c of this.changed) this.notify(c.sheet, c.r, c.c);
    for (const c of this.changed) if (c.v === null && !c.hasContent && !c.anchor && !c.style) this.sheets.get(c.sheet)?.drop(c.r, c.c);
    this.changed.clear();
    for (let b = this.queue.pop(); b; b = this.queue.pop()) {
      const groups = this.mode === 'auto' && b.cells.length >= WASM_MIN ? this.group(b.cells, b.height) : null;
      const order = groups ?? b.cells;
      // Down each column, so that growing prefix sums can reuse one another.
      if (order.length > 1) order.sort((p, q) => p.c - q.c || p.r - q.r);
      for (const c of order) {
        if (!c.queued) continue;
        c.queued = false;
        if (c.height > b.height) { this.enqueue(c); continue; }
        this.evaluate(c);
      }
    }
    this.stats.ms = performance.now() - t0;
    return this.stats;
  }

  private group(cells: Cell[], height: number): Cell[] {
    const by = new Map<Formula, Cell[]>();
    const rest: Cell[] = [];
    for (const c of cells) {
      if (!c.f || c.scc || c.height > height || !c.queued || c.f.kernel === null || c.f.volatile) { rest.push(c); continue; }
      const g = by.get(c.f);
      if (g) g.push(c); else by.set(c.f, [c]);
    }
    for (const [f, g] of by) if (g.length < WASM_MIN || !this.runKernel(f, g)) for (const c of g) rest.push(c);
    return rest;
  }

  /** Relinks every formula from scratch, keeping values; `dirty` selects what is re-evaluated. */
  rebuild(dirty: (c: Cell) => boolean): void {
    this.graph.clear();
    this.volatiles.clear();
    this.blocked.clear();
    this.queue = new HeightQueue();
    this.newFormulas.clear();
    this.changed.clear();
    const all: Cell[] = [];
    for (const s of this.sheets.values()) {
      s.eachCell(c => {
        c.queued = false; c.scc = null; c.spillRect = null; c.precs = []; c.ranges = []; c.dynamic = null; c.height = 0;
        if (c.f) all.push(c);
      });
    }
    for (const c of all) {
      const f = c.f as Formula;
      if (f.volatile) this.volatiles.add(c);
      this.linkDeps(c, f);
    }
    for (const c of this.graph.relabel(all, true)) this.enqueue(c);
    for (const c of all) if (c.scc || dirty(c)) this.enqueue(c);
  }

  /** Forces every formula to be evaluated again. */
  recalcAll(): Stats {
    for (const s of this.sheets.values()) s.eachCell(c => this.enqueue(c));
    return this.recalc();
  }
  /** Re-evaluates SUBTOTAL and AGGREGATE after rows were hidden or shown. */
  touchSubtotals(): void {
    for (const s of this.sheets.values()) s.eachCell(c => { if (c.f?.subtotal) this.enqueue(c); });
  }

  /** Syntax check for the formula bar. */
  check(text: string): string | null {
    try { this.parse(text, 0, 0, 0); return null; } catch (e) { return e instanceof FormulaSyntaxError ? e.message : 'Bad formula'; }
  }

  precedents(cell: Cell): Area[] {
    const out: Area[] = [];
    if (!cell.f) return out;
    for (const d of cell.f.deps) {
      const a = d.k === 'abs' ? d.area : d.k === 'row' ? this.tableArea(d.table, cell.sheet, cell.r) : areaOf(d.sheet ?? cell.sheet, d.a, d.b, cell.r, cell.c);
      if (a instanceof Area) out.push(a);
    }
    for (const n of cell.dynamic ?? []) out.push(new Area(n.sheet, n.r1, n.c1, n.r2, n.c2));
    return out;
  }
  dependents(sheet: number, r: number, c: number): Cell[] {
    const out = new Set<Cell>();
    this.graph.outOf(sheet, r, c, u => out.add(u), n => { for (const u of n.users) out.add(u); });
    return [...out].sort((a, b) => a.sheet - b.sheet || cellKey(a.r, a.c) - cellKey(b.r, b.c));
  }
}
