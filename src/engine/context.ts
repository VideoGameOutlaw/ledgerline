/** What formula evaluation may ask of its workbook, and the function registry shared by both evaluators. */
import { Area, CellError, ERR, Lambda, Matrix, toBool, toNumber, toText, type Scalar, type Value } from '../core/value.ts';

/** Lookup indexes and aggregates attached to a range node; dropped when a cell in the range changes. */
export interface RangeCache { exact: Map<string | number, number> | null; sum: number; count: number; hasSum: boolean; matrix: Matrix | null }

export interface Host {
  readonly now: number;
  random(): number;
  cell(sheet: number, r: number, c: number): Scalar;
  /** Visits stored non-blank cells, column by column, top to bottom. */
  each(a: Area, f: (v: Scalar, r: number, c: number) => void): void;
  usedRows(sheet: number): number;
  usedCols(sheet: number): number;
  spillArea(sheet: number, r: number, c: number): Area | null;
  rangeCache(a: Area): RangeCache | null;
  rowHidden(sheet: number, r: number): boolean;
  sheetName(id: number): string;
  sheetByName(name: string): number | null;
  parseRef(text: string, x: EvalCtx, r1c1: boolean): Area;
  formulaText(sheet: number, r: number, c: number): string | null;
  isSubtotal(sheet: number, r: number, c: number): boolean;
  asyncCall(name: string, args: Scalar[], x: EvalCtx): Scalar;
}

export interface Frame { vals: Value[]; up: Frame | null }

export class EvalCtx {
  readonly host: Host;
  sheet = 0;
  row = 0;
  col = 0;
  frame: Frame | null = null;
  depth = 0;
  /** Areas reached through INDIRECT, OFFSET and friends, which the graph cannot know before evaluation. */
  dynamic: Area[] = [];
  constructor(host: Host) { this.host = host; }

  matrix(a: Area): Matrix {
    const cached = a.rows * a.cols > 64 ? this.host.rangeCache(a) : null;
    if (cached?.matrix) return cached.matrix;
    let rows = a.rows, cols = a.cols;
    if (rows > 65536) rows = Math.max(1, Math.min(rows, this.host.usedRows(a.sheet) - a.r1));
    if (cols > 4096) cols = Math.max(1, Math.min(cols, this.host.usedCols(a.sheet) - a.c1));
    const m = new Matrix(rows, cols);
    const clip = rows === a.rows && cols === a.cols ? a : new Area(a.sheet, a.r1, a.c1, a.r1 + rows - 1, a.c1 + cols - 1);
    this.host.each(clip, (v, r, c) => { m.data[(r - a.r1) * cols + (c - a.c1)] = v; });
    if (cached) cached.matrix = m;
    return m;
  }

  /** A single cell becomes its value; a larger area becomes an array. */
  deref(v: Value): Scalar | Matrix {
    if (v instanceof Area) return v.single ? this.host.cell(v.sheet, v.r1, v.c1) : this.matrix(v);
    if (v instanceof Lambda) throw ERR.CALC;
    return v === undefined ? null : v;
  }

  scalar(v: Value): Scalar {
    const d = this.deref(v);
    if (d instanceof Matrix) return d.rows && d.cols ? d.data[0] : ERR.CALC;
    return d;
  }

  toMatrix(v: Value): Matrix {
    const d = this.deref(v);
    return d instanceof Matrix ? d : new Matrix(1, 1, [d]);
  }

  num(v: Value, dflt?: number): number { return v === undefined && dflt !== undefined ? dflt : toNumber(this.scalar(v)); }
  text(v: Value, dflt?: string): string { return v === undefined && dflt !== undefined ? dflt : toText(this.scalar(v)); }
  bool(v: Value, dflt?: boolean): boolean { return v === undefined && dflt !== undefined ? dflt : toBool(this.scalar(v)); }
  lambda(v: Value): Lambda { if (v instanceof Lambda) return v; throw v instanceof CellError ? v : ERR.VALUE; }
  area(v: Value): Area { if (v instanceof Area) return v; throw v instanceof CellError ? v : ERR.VALUE; }
}

type Kind<H extends string> = H extends 'n' ? number : H extends 's' ? string : H extends 'b' ? boolean : Scalar;
export type Coerced<S extends string> =
  S extends `${infer H}?${infer T}` ? (H extends `${infer A}${infer B}` ? (B extends '' ? [Kind<A> | undefined, ...Coerced<T>] : [Kind<A>, ...Coerced<`${B}?${T}`>]) : [])
    : S extends `${infer H}${infer T}` ? [Kind<H>, ...Coerced<T>] : [];

type Raw = (args: Value[], x: EvalCtx) => Value;
export type Thunk = () => Value;

export interface FnDef {
  name: string;
  group: string;
  sig: string;
  help: string;
  min: number;
  max: number;
  /** Element-wise functions carry their coercion letters and broadcast over arrays. */
  lift: string | null;
  scalarFn: ((...a: (Scalar | undefined)[]) => Scalar) | null;
  volatile: boolean;
  /** Result depends on the host cell's position, so structural moves must re-evaluate it. */
  positional: boolean;
  call: Raw;
  lazy: ((args: Thunk[], x: EvalCtx) => Value) | null;
}

export const FUNCTIONS = new Map<string, FnDef>();

function arity(sig: string): [number, number] {
  const inner = sig.slice(sig.indexOf('(') + 1, -1).trim();
  if (inner === '') return [0, 0];
  const parts = inner.split(',').map(s => s.trim());
  const many = parts.at(-1) === '...';
  if (many) parts.pop();
  return [parts.filter(p => !p.startsWith('[')).length, many ? 255 : parts.length];
}

const strip = (sig: string): string => sig.slice(0, sig.indexOf('('));

/** Element-wise function. Letters: n number, s text, b logical, v any scalar; a trailing ? marks an optional argument. */
export function fn<S extends string>(group: string, sig: string, spec: S, help: string, f: (...a: Coerced<S>) => Scalar): void {
  const [min, max] = arity(sig);
  const name = strip(sig);
  const letters = spec.replace(/\?/g, '');
  const scalarFn = f as unknown as (...a: (Scalar | undefined)[]) => Scalar;
  FUNCTIONS.set(name, { name, group, sig, help, min, max, lift: letters, scalarFn, volatile: false, positional: false, lazy: null, call: (args, x) => broadcast(letters, scalarFn, args, x) });
}

/** Function over raw argument values (areas, arrays, lambdas). */
export function raw(group: string, sig: string, help: string, call: Raw, flags: { volatile?: boolean; positional?: boolean } = {}): void {
  const [min, max] = arity(sig);
  const name = strip(sig);
  FUNCTIONS.set(name, { name, group, sig, help, min, max, lift: null, scalarFn: null, volatile: flags.volatile ?? false, positional: flags.positional ?? false, lazy: null, call });
}

/** Function that decides which arguments to evaluate. */
export function lazy(group: string, sig: string, help: string, f: (args: Thunk[], x: EvalCtx) => Value): void {
  const [min, max] = arity(sig);
  const name = strip(sig);
  FUNCTIONS.set(name, { name, group, sig, help, min, max, lift: null, scalarFn: null, volatile: false, positional: false, lazy: f, call: () => ERR.VALUE });
}

export function alias(name: string, of: string): void {
  const d = FUNCTIONS.get(of);
  if (!d) throw new Error(`alias of unknown ${of}`);
  FUNCTIONS.set(name, { ...d, name, sig: name + d.sig.slice(d.sig.indexOf('(')) });
}

function coerce(v: Scalar | undefined, letter: string): Scalar | undefined {
  if (v === undefined) return undefined;
  switch (letter) {
    case 'n': return typeof v === 'number' ? v : toNumber(v);
    case 's': return toText(v);
    case 'b': return toBool(v);
    default: return v;
  }
}

function broadcast(letters: string, f: (...a: (Scalar | undefined)[]) => Scalar, args: Value[], x: EvalCtx): Value {
  const vals: (Scalar | Matrix | undefined)[] = [];
  let rows = 0, cols = 0;
  for (const a of args) {
    const v = a === undefined ? undefined : x.deref(a);
    vals.push(v);
    if (v instanceof Matrix) { rows = Math.max(rows, v.rows); cols = Math.max(cols, v.cols); }
  }
  if (rows === 0) return f(...(vals as (Scalar | undefined)[]).map((v, i) => coerce(v, letters[i])));
  const out = new Matrix(rows, cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      try {
        out.data[r * cols + c] = f(...vals.map((v, i) => coerce(v instanceof Matrix ? element(v, r, c) : v, letters[i])));
      } catch (e) {
        if (!(e instanceof CellError)) throw e;
        out.data[r * cols + c] = e;
      }
    }
  }
  return out;
}

/** Broadcasting access: a single row or column repeats, anything else out of range is #N/A. */
export function element(m: Matrix, r: number, c: number): Scalar {
  const rr = m.rows === 1 ? 0 : r, cc = m.cols === 1 ? 0 : c;
  return rr < m.rows && cc < m.cols ? m.data[rr * m.cols + cc] : ERR.NA;
}

/** Calls a function, turning thrown error values into results. */
export function callFn(d: FnDef, args: Value[], x: EvalCtx): Value {
  try {
    if (args.length < d.min || args.length > d.max) return ERR.VALUE;
    return d.call(args, x);
  } catch (e) {
    if (e instanceof CellError) return e;
    if (e instanceof RangeError) return ERR.NUM;
    throw e;
  }
}
export function callLazy(d: FnDef, args: Thunk[], x: EvalCtx): Value {
  try {
    if (args.length < d.min || args.length > d.max || !d.lazy) return ERR.VALUE;
    return d.lazy(args, x);
  } catch (e) {
    if (e instanceof CellError) return e;
    throw e;
  }
}

/** Visits every scalar in an argument; `direct` is true for values typed straight into the call. */
export function eachValue(v: Value, x: EvalCtx, f: (v: Scalar, direct: boolean) => void): void {
  if (v instanceof Area) x.host.each(v, s => f(s, false));
  else if (v instanceof Matrix) for (const s of v.data) f(s, false);
  else if (v instanceof Lambda) throw ERR.VALUE;
  else f(v === undefined ? null : v, true);
}

/** Numbers under the aggregate rule: text and logicals inside ranges are skipped, direct arguments are coerced, errors propagate. */
export function eachNumber(args: Value[], x: EvalCtx, f: (n: number) => void): void {
  for (const a of args) {
    eachValue(a, x, (v, direct) => {
      if (typeof v === 'number') f(v);
      else if (v instanceof CellError) throw v;
      else if (direct) f(toNumber(v));
    });
  }
}
export function numbers(args: Value[], x: EvalCtx): number[] {
  const out: number[] = [];
  eachNumber(args, x, n => out.push(n));
  return out;
}
