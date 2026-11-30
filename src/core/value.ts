/** The value model: scalars, arrays, areas and lambdas, with the coercion rules in docs/semantics.md. */
import { parseNumberText } from './input.ts';
import { generalText } from './decimal.ts';

export type ErrorCode = '#NULL!' | '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#NUM!' | '#N/A' | '#SPILL!' | '#CALC!' | '#CIRC!' | '#BUSY!';

export class CellError {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) { this.code = code; }
  toString(): string { return this.code; }
}

export const ERR = {
  NULL: new CellError('#NULL!'), DIV0: new CellError('#DIV/0!'), VALUE: new CellError('#VALUE!'), REF: new CellError('#REF!'),
  NAME: new CellError('#NAME?'), NUM: new CellError('#NUM!'), NA: new CellError('#N/A'), SPILL: new CellError('#SPILL!'),
  CALC: new CellError('#CALC!'), CIRC: new CellError('#CIRC!'), BUSY: new CellError('#BUSY!'),
} as const;

const BY_CODE = new Map<string, CellError>(Object.values(ERR).map(e => [e.code, e]));
export const errorFromCode = (code: string): CellError | undefined => BY_CODE.get(code.toUpperCase());

export type Scalar = number | string | boolean | null | CellError;

export class Matrix {
  readonly rows: number;
  readonly cols: number;
  readonly data: Scalar[];
  constructor(rows: number, cols: number, data?: Scalar[]) {
    this.rows = rows;
    this.cols = cols;
    this.data = data ?? new Array<Scalar>(rows * cols).fill(null);
  }
  static from(rows: Scalar[][]): Matrix {
    const cols = rows.length ? rows[0].length : 0;
    return new Matrix(rows.length, cols, rows.flat());
  }
  static column(v: Scalar[]): Matrix { return new Matrix(v.length, 1, v); }
  at(r: number, c: number): Scalar { return r < this.rows && c < this.cols ? this.data[r * this.cols + c] : null; }
  set(r: number, c: number, v: Scalar): void { this.data[r * this.cols + c] = v; }
  row(r: number): Scalar[] { return this.data.slice(r * this.cols, (r + 1) * this.cols); }
  col(c: number): Scalar[] { const out: Scalar[] = []; for (let r = 0; r < this.rows; r++) out.push(this.data[r * this.cols + c]); return out; }
  toRows(): Scalar[][] { const out: Scalar[][] = []; for (let r = 0; r < this.rows; r++) out.push(this.row(r)); return out; }
  transpose(): Matrix {
    const m = new Matrix(this.cols, this.rows);
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) m.data[c * this.rows + r] = this.data[r * this.cols + c];
    return m;
  }
}

/** A reference to a rectangle on a sheet; all bounds inclusive and zero based. */
export class Area {
  readonly sheet: number;
  readonly r1: number;
  readonly c1: number;
  readonly r2: number;
  readonly c2: number;
  constructor(sheet: number, r1: number, c1: number, r2: number, c2: number) {
    this.sheet = sheet;
    this.r1 = r1; this.c1 = c1; this.r2 = r2; this.c2 = c2;
  }
  get rows(): number { return this.r2 - this.r1 + 1; }
  get cols(): number { return this.c2 - this.c1 + 1; }
  get single(): boolean { return this.r1 === this.r2 && this.c1 === this.c2; }
  contains(r: number, c: number): boolean { return r >= this.r1 && r <= this.r2 && c >= this.c1 && c <= this.c2; }
}

export class Lambda {
  readonly arity: number;
  readonly call: (args: Value[]) => Value;
  constructor(arity: number, call: (args: Value[]) => Value) { this.arity = arity; this.call = call; }
}

/** `undefined` stands for an omitted argument. */
export type Value = Scalar | Matrix | Area | Lambda | undefined;

export function toNumber(v: Scalar): number {
  if (typeof v === 'number') return v;
  if (v === null) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const p = parseNumberText(v);
    if (p === null) throw ERR.VALUE;
    return p.value;
  }
  throw v;
}

export function toText(v: Scalar): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return generalText(v);
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  throw v;
}

export function toBool(v: Scalar): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null) return false;
  if (typeof v === 'string') {
    const u = v.toUpperCase();
    if (u === 'TRUE') return true;
    if (u === 'FALSE') return false;
    throw ERR.VALUE;
  }
  throw v;
}

/** Numbers must be finite; overflow and domain errors are #NUM!, and negative zero never escapes. */
export function finite(n: number): number {
  if (!Number.isFinite(n)) throw ERR.NUM;
  return n + 0;
}

const rank = (v: Scalar): number => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);

/** Total order over scalars: numbers < text < logicals; text is case-insensitive; blank adapts to the other side. */
export function compareScalars(a: Scalar, b: Scalar): number {
  if (a instanceof CellError) throw a;
  if (b instanceof CellError) throw b;
  if (a === null && b === null) return 0;
  if (a === null) a = typeof b === 'number' ? 0 : typeof b === 'string' ? '' : false;
  if (b === null) b = typeof a === 'number' ? 0 : typeof a === 'string' ? '' : false;
  const d = rank(a) - rank(b);
  if (d !== 0) return d;
  if (typeof a === 'string') return compareText(a, b as string);
  const x = Number(a), y = Number(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function compareText(a: string, b: string): number {
  const x = a.toLowerCase(), y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

export function sameScalar(a: Scalar, b: Scalar): boolean { return a === b || (typeof a === 'number' && typeof b === 'number' && Object.is(a + 0, b + 0)); }
