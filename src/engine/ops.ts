/** Operators over full values, including array broadcasting. */
import { Area, CellError, compareScalars, ERR, Matrix, toNumber, toText, type Scalar, type Value } from '../core/value.ts';
import type { BinOp } from '../core/ast.ts';
import { element, type EvalCtx } from './context.ts';

export function power(a: number, b: number): Scalar {
  if (a === 0 && b === 0) return ERR.NUM;
  if (a === 0 && b < 0) return ERR.DIV0;
  const v = a ** b;
  return Number.isFinite(v) ? v + 0 : ERR.NUM;
}

export function scalarOp(op: BinOp, a: Scalar, b: Scalar): Scalar {
  if (a instanceof CellError) return a;
  if (b instanceof CellError) return b;
  try {
    switch (op) {
      case '&': return toText(a) + toText(b);
      case '=': return compareScalars(a, b) === 0;
      case '<>': return compareScalars(a, b) !== 0;
      case '<': return compareScalars(a, b) < 0;
      case '>': return compareScalars(a, b) > 0;
      case '<=': return compareScalars(a, b) <= 0;
      case '>=': return compareScalars(a, b) >= 0;
      default: break;
    }
    const x = toNumber(a), y = toNumber(b);
    if (op === '^') return power(x, y);
    if (op === '/' && y === 0) return ERR.DIV0;
    const v = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : x / y;
    return Number.isFinite(v) ? v + 0 : ERR.NUM;
  } catch (e) {
    if (e instanceof CellError) return e;
    throw e;
  }
}

export function binary(op: BinOp, a: Value, b: Value, x: EvalCtx): Value {
  if (op === ':') return rangeOp(a, b, x);
  let l: Scalar | Matrix, r: Scalar | Matrix;
  try { l = x.deref(a); r = x.deref(b); } catch (e) { if (e instanceof CellError) return e; throw e; }
  if (!(l instanceof Matrix) && !(r instanceof Matrix)) return scalarOp(op, l, r);
  const rows = Math.max(l instanceof Matrix ? l.rows : 1, r instanceof Matrix ? r.rows : 1);
  const cols = Math.max(l instanceof Matrix ? l.cols : 1, r instanceof Matrix ? r.cols : 1);
  const out = new Matrix(rows, cols);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) out.data[i * cols + j] = scalarOp(op, l instanceof Matrix ? element(l, i, j) : l, r instanceof Matrix ? element(r, i, j) : r);
  }
  return out;
}

function rangeOp(a: Value, b: Value, x: EvalCtx): Value {
  if (a instanceof CellError) return a;
  if (b instanceof CellError) return b;
  if (!(a instanceof Area) || !(b instanceof Area)) return ERR.VALUE;
  if (a.sheet !== b.sheet) return ERR.VALUE;
  const out = new Area(a.sheet, Math.min(a.r1, b.r1), Math.min(a.c1, b.c1), Math.max(a.r2, b.r2), Math.max(a.c2, b.c2));
  x.dynamic.push(out);
  return out;
}

export function unary(op: '-' | '+' | '%' | '@', v: Value, x: EvalCtx): Value {
  if (op === '@') return intersect(v, x);
  if (op === '+') return v instanceof Area ? x.deref(v) : v;
  let d: Scalar | Matrix;
  try { d = x.deref(v); } catch (e) { if (e instanceof CellError) return e; throw e; }
  const one = (s: Scalar): Scalar => (op === '-' ? scalarOp('-', 0, s) : scalarOp('/', s, 100));
  if (!(d instanceof Matrix)) return one(d);
  return new Matrix(d.rows, d.cols, d.data.map(one));
}

/** Implicit intersection: the value of the area on the host's own row or column. */
function intersect(v: Value, x: EvalCtx): Value {
  if (v instanceof Matrix) return v.data.length ? v.data[0] : ERR.CALC;
  if (!(v instanceof Area)) return v;
  if (v.single) return x.host.cell(v.sheet, v.r1, v.c1);
  if (v.cols === 1 && x.row >= v.r1 && x.row <= v.r2) return x.host.cell(v.sheet, x.row, v.c1);
  if (v.rows === 1 && x.col >= v.c1 && x.col <= v.c2) return x.host.cell(v.sheet, v.r1, x.col);
  return ERR.VALUE;
}
