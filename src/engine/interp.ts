/** Tree-walking interpreter. It is the reference semantics that the compiled forms are tested against. */
import { Area, CellError, ERR, Lambda, Matrix, type Value } from '../core/value.ts';
import { MAX_COLS, MAX_ROWS } from '../core/address.ts';
import type { Node, RefPart } from '../core/ast.ts';
import { callFn, callLazy, FUNCTIONS, type EvalCtx } from './context.ts';
import { binary, unary } from './ops.ts';

export interface Scope { name: string; value: Value; up: Scope | null }

/** Resolution of names and tables, supplied by the workbook. */
export interface Binder {
  nameNode(name: string): Node | null;
  tableArea(n: Extract<Node, { t: 'table' }>, sheet: number, row: number): Area | CellError;
}

export const MAX_DEPTH = 400;

export function areaOf(sheet: number, a: RefPart, b: RefPart, row: number, col: number): Area | CellError {
  let r1 = a.ra ? a.r : a.r + row, c1 = a.ca ? a.c : a.c + col, r2 = b.ra ? b.r : b.r + row, c2 = b.ca ? b.c : b.c + col;
  if (r1 > r2) { const t = r1; r1 = r2; r2 = t; }
  if (c1 > c2) { const t = c1; c1 = c2; c2 = t; }
  if (r1 < 0 || c1 < 0 || r2 >= MAX_ROWS || c2 >= MAX_COLS) return ERR.REF;
  return new Area(sheet, r1, c1, r2, c2);
}

export function interpret(n: Node, x: EvalCtx, b: Binder, scope: Scope | null = null): Value {
  switch (n.t) {
    case 'lit': return n.v;
    case 'missing': return undefined;
    case 'array': return Matrix.from(n.rows);
    case 'ref': return areaOf(n.sheet ?? x.sheet, n.p, n.p, x.row, x.col);
    case 'area': return areaOf(n.sheet ?? x.sheet, n.a, n.b, x.row, x.col);
    case 'table': return b.tableArea(n, x.sheet, x.row);
    case 'spill': {
      const v = interpret(n.x, x, b, scope);
      if (!(v instanceof Area)) return v instanceof CellError ? v : ERR.REF;
      return x.host.spillArea(v.sheet, v.r1, v.c1) ?? ERR.REF;
    }
    case 'name': {
      const key = n.name.toLowerCase();
      for (let s = scope; s; s = s.up) if (s.name === key) return s.value;
      const def = b.nameNode(n.name);
      if (!def) return builtin(n.name, x);
      if (x.depth > MAX_DEPTH) return ERR.NUM;
      x.depth++;
      const v = interpret(def, x, b, null);
      x.depth--;
      return v;
    }
    case 'bin': return binary(n.op, interpret(n.a, x, b, scope), interpret(n.b, x, b, scope), x);
    case 'un': return unary(n.op, interpret(n.x, x, b, scope), x);
    case 'apply': return applyLambda(interpret(n.f, x, b, scope), n.args.map(a => interpret(a, x, b, scope)));
    case 'call': {
      if (n.name === 'LET') {
        if (n.args.length < 3 || n.args.length % 2 === 0) return ERR.VALUE;
        let s = scope;
        for (let i = 0; i + 1 < n.args.length; i += 2) {
          const nm = n.args[i];
          if (nm.t !== 'name') return ERR.NAME;
          s = { name: nm.name.toLowerCase(), value: interpret(n.args[i + 1], x, b, s), up: s };
        }
        return interpret(n.args[n.args.length - 1], x, b, s);
      }
      if (n.name === 'LAMBDA') return makeLambda(n, x, b, scope);
      const def = FUNCTIONS.get(n.name);
      if (def) {
        if (def.lazy) return callLazy(def, n.args.map(a => () => interpret(a, x, b, scope)), x);
        return callFn(def, n.args.map(a => interpret(a, x, b, scope)), x);
      }
      const f = interpret({ t: 'name', name: n.name }, x, b, scope);
      return applyLambda(f, n.args.map(a => interpret(a, x, b, scope)));
    }
  }
}

export function applyLambda(f: Value, args: Value[]): Value {
  if (f instanceof CellError) return f;
  if (!(f instanceof Lambda)) return ERR.VALUE;
  if (args.length > f.arity) return ERR.VALUE;
  return f.call(args);
}

function makeLambda(n: Extract<Node, { t: 'call' }>, x: EvalCtx, b: Binder, scope: Scope | null): Value {
  const params: string[] = [];
  for (const p of n.args.slice(0, -1)) {
    if (p.t !== 'name') return ERR.VALUE;
    params.push(p.name.toLowerCase());
  }
  const body = n.args.at(-1);
  if (!body) return ERR.VALUE;
  return new Lambda(params.length, args => {
    if (x.depth > MAX_DEPTH) return ERR.NUM;
    let s = scope;
    params.forEach((p, i) => { s = { name: p, value: args[i], up: s }; });
    x.depth++;
    try { return interpret(body, x, b, s); } finally { x.depth--; }
  });
}

/** A bare function name, as in BYROW(A1:C3,SUM), stands for a lambda. */
export function builtin(name: string, x: EvalCtx): Value {
  const d = FUNCTIONS.get(name.toUpperCase());
  return d && !d.lazy ? new Lambda(d.max, args => callFn(d, args, x)) : ERR.NAME;
}
