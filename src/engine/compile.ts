/** Compiles a formula to specialised closures: reads become direct cell accesses and arithmetic gets a numeric fast path. */
import { Area, CellError, compareText, ERR, Lambda, Matrix, type Scalar, type Value } from '../core/value.ts';
import { MAX_COLS, MAX_ROWS } from '../core/address.ts';
import type { BinOp, Node } from '../core/ast.ts';
import { callFn, callLazy, FUNCTIONS, type EvalCtx, type FnDef } from './context.ts';
import { applyLambda, areaOf, builtin, MAX_DEPTH, type Binder } from './interp.ts';
import { binary, power, scalarOp, unary } from './ops.ts';

export type Code = (x: EvalCtx) => Value;

interface Names { names: string[]; up: Names | null }

export function compileFormula(n: Node, b: Binder): Code { return comp(n, b, null); }

/** Value position: areas are read immediately, so a single reference never allocates. */
function value(n: Node, b: Binder, s: Names | null): Code {
  if (n.t === 'ref') {
    const { p, sheet } = n;
    const { r: dr, c: dc, ra, ca } = p;
    return x => {
      const r = ra ? dr : dr + x.row, c = ca ? dc : dc + x.col;
      if (r < 0 || c < 0 || r >= MAX_ROWS || c >= MAX_COLS) return ERR.REF;
      return x.host.cell(sheet ?? x.sheet, r, c);
    };
  }
  return comp(n, b, s);
}

function arith(op: BinOp, fa: Code, fb: Code): Code {
  switch (op) {
    case '+': return x => { const l = fa(x), r = fb(x); if (typeof l === 'number' && typeof r === 'number') { const v = l + r; if (Number.isFinite(v)) return v + 0; } return binary('+', l, r, x); };
    case '-': return x => { const l = fa(x), r = fb(x); if (typeof l === 'number' && typeof r === 'number') { const v = l - r; if (Number.isFinite(v)) return v + 0; } return binary('-', l, r, x); };
    case '*': return x => { const l = fa(x), r = fb(x); if (typeof l === 'number' && typeof r === 'number') { const v = l * r; if (Number.isFinite(v)) return v + 0; } return binary('*', l, r, x); };
    case '/': return x => { const l = fa(x), r = fb(x); if (typeof l === 'number' && typeof r === 'number' && r !== 0) { const v = l / r; if (Number.isFinite(v)) return v + 0; } return binary('/', l, r, x); };
    case '^': return x => { const l = fa(x), r = fb(x); return typeof l === 'number' && typeof r === 'number' ? power(l, r) : binary('^', l, r, x); };
    case '&': return x => { const l = fa(x), r = fb(x); return typeof l === 'string' && typeof r === 'string' ? l + r : binary('&', l, r, x); };
    case ':': return x => binary(':', fa(x), fb(x), x);
    default: break;
  }
  const test: (d: number) => boolean = op === '=' ? d => d === 0 : op === '<>' ? d => d !== 0 : op === '<' ? d => d < 0 : op === '>' ? d => d > 0 : op === '<=' ? d => d <= 0 : d => d >= 0;
  return x => {
    const l = fa(x), r = fb(x);
    if (typeof l === 'number' && typeof r === 'number') return test(l < r ? -1 : l > r ? 1 : 0);
    if (typeof l === 'string' && typeof r === 'string') return test(compareText(l, r));
    return binary(op, l, r, x);
  };
}

function comp(n: Node, b: Binder, s: Names | null): Code {
  switch (n.t) {
    case 'lit': { const v = n.v; return () => v; }
    case 'missing': return () => undefined;
    case 'array': { const m = Matrix.from(n.rows); return () => m; }
    case 'ref': { const { p, sheet } = n; return x => areaOf(sheet ?? x.sheet, p, p, x.row, x.col); }
    case 'area': { const { a, b: e, sheet } = n; return x => areaOf(sheet ?? x.sheet, a, e, x.row, x.col); }
    case 'table': return x => b.tableArea(n, x.sheet, x.row);
    case 'spill': {
      const f = comp(n.x, b, s);
      return x => {
        const v = f(x);
        if (!(v instanceof Area)) return v instanceof CellError ? v : ERR.REF;
        return x.host.spillArea(v.sheet, v.r1, v.c1) ?? ERR.REF;
      };
    }
    case 'name': return nameCode(n.name, b, s);
    case 'bin': {
      const leaf = n.op === ':' ? comp : value;
      const fa = leaf(n.a, b, s), fb = leaf(n.b, b, s);
      if (n.a.t === 'lit' && n.b.t === 'lit' && n.op !== ':') { const v = scalarOp(n.op, n.a.v, n.b.v); return () => v; }
      return arith(n.op, fa, fb);
    }
    case 'un': {
      const f = n.op === '@' ? comp(n.x, b, s) : value(n.x, b, s), op = n.op;
      if (op === '-') return x => { const v = f(x); return typeof v === 'number' ? 0 - v : unary('-', v, x); };
      return x => unary(op, f(x), x);
    }
    case 'apply': {
      const f = comp(n.f, b, s), args = n.args.map(a => comp(a, b, s));
      return x => { const g = f(x); return applyLambda(g, args.map(a => a(x))); };
    }
    case 'call': return callCode(n, b, s);
  }
}

function nameCode(name: string, b: Binder, s: Names | null): Code {
  const key = name.toLowerCase();
  let depth = 0;
  for (let k = s; k; k = k.up, depth++) {
    const i = k.names.lastIndexOf(key);
    if (i >= 0) {
      const d = depth;
      return x => { let f = x.frame; for (let j = 0; j < d; j++) f = f?.up ?? null; return f?.vals[i]; };
    }
  }
  let cached: { node: Node; code: Code } | null = null;
  return x => {
    const node = b.nameNode(name);
    if (!node) return builtin(name, x);
    if (cached?.node !== node) cached = { node, code: compileFormula(node, b) };
    if (x.depth > MAX_DEPTH) return ERR.NUM;
    x.depth++;
    const saved = x.frame;
    x.frame = null;
    try { return cached.code(x); } finally { x.frame = saved; x.depth--; }
  };
}

function callCode(n: Extract<Node, { t: 'call' }>, b: Binder, s: Names | null): Code {
  if (n.name === 'LET') return letCode(n, b, s);
  if (n.name === 'LAMBDA') return lambdaCode(n, b, s);
  const def = FUNCTIONS.get(n.name);
  if (!def) {
    const f = nameCode(n.name, b, s), args = n.args.map(a => comp(a, b, s));
    return x => { const g = f(x); return applyLambda(g, args.map(a => a(x))); };
  }
  if (n.args.length < def.min || n.args.length > def.max) return () => ERR.VALUE;
  if (def.name === 'IF') return ifCode(n, def, b, s);
  if (def.lazy) {
    const args = n.args.map(a => comp(a, b, s));
    return x => callLazy(def, args.map(a => () => a(x)), x);
  }
  if (def.name === 'SUM' && n.args.length === 1 && n.args[0].t === 'area') return sumCode(comp(n.args[0], b, s), def);
  if (def.lift !== null) {
    const args = n.args.map(a => value(a, b, s));
    const f = def.scalarFn;
    if (f && def.lift === 'n' && args.length === 1) {
      const g = args[0];
      return x => {
        const v = g(x);
        if (typeof v === 'number') { try { return f(v); } catch (e) { if (e instanceof CellError) return e; throw e; } }
        return callFn(def, [v], x);
      };
    }
    return x => callFn(def, args.map(a => a(x)), x);
  }
  const args = n.args.map(a => comp(a, b, s));
  return x => callFn(def, args.map(a => a(x)), x);
}

function ifCode(n: Extract<Node, { t: 'call' }>, def: FnDef, b: Binder, s: Names | null): Code {
  const c = value(n.args[0], b, s), t = comp(n.args[1], b, s), e = n.args[2] ? comp(n.args[2], b, s) : (): Scalar => false;
  return x => {
    const v = c(x);
    if (v === true) return t(x);
    if (v === false) return e(x);
    return callLazy(def, [() => v, () => t(x), () => e(x)], x);
  };
}

/**
 * SUM over a column that only grows (A$1:A7, A$1:A8, ...) reuses the cached sum of the
 * range one row shorter, so a running total costs one addition per row. Addition order
 * is identical to the full scan, so the result is bit-for-bit the same.
 */
function sumCode(arg: Code, def: FnDef): Code {
  return x => {
    const a = arg(x);
    if (!(a instanceof Area)) return callFn(def, [a], x);
    const own = x.host.rangeCache(a);
    if (!own) return callFn(def, [a], x);
    if (own.hasSum) return Number.isFinite(own.sum) ? own.sum + 0 : ERR.NUM;
    let sum = 0, from = a.r1;
    if (a.cols === 1 && a.rows > 1) {
      const prev = x.host.rangeCache(new Area(a.sheet, a.r1, a.c1, a.r2 - 1, a.c2));
      if (prev?.hasSum) { sum = prev.sum; from = a.r2; }
    }
    let bad: CellError | null = null;
    x.host.each(from === a.r1 ? a : new Area(a.sheet, from, a.c1, a.r2, a.c2), v => {
      if (typeof v === 'number') sum += v;
      else if (v instanceof CellError && !bad) bad = v;
    });
    if (bad) return bad;
    own.sum = sum;
    own.hasSum = true;
    return Number.isFinite(sum) ? sum + 0 : ERR.NUM;
  };
}

function letCode(n: Extract<Node, { t: 'call' }>, b: Binder, s: Names | null): Code {
  if (n.args.length < 3 || n.args.length % 2 === 0) return () => ERR.VALUE;
  const scope: Names = { names: [], up: s };
  const inits: Code[] = [];
  for (let i = 0; i + 1 < n.args.length; i += 2) {
    const nm = n.args[i];
    if (nm.t !== 'name') return () => ERR.NAME;
    inits.push(comp(n.args[i + 1], b, { names: [...scope.names], up: s }));
    scope.names.push(nm.name.toLowerCase());
  }
  const body = comp(n.args[n.args.length - 1], b, scope);
  return x => {
    const saved = x.frame;
    const frame = { vals: [] as Value[], up: saved };
    x.frame = frame;
    try {
      for (const f of inits) frame.vals.push(f(x));
      return body(x);
    } finally { x.frame = saved; }
  };
}

function lambdaCode(n: Extract<Node, { t: 'call' }>, b: Binder, s: Names | null): Code {
  const params: string[] = [];
  for (const p of n.args.slice(0, -1)) {
    if (p.t !== 'name') return () => ERR.VALUE;
    params.push(p.name.toLowerCase());
  }
  const last = n.args.at(-1);
  if (!last) return () => ERR.VALUE;
  const body = comp(last, b, { names: params, up: s });
  return x => {
    const captured = x.frame;
    return new Lambda(params.length, args => {
      if (x.depth > MAX_DEPTH) return ERR.NUM;
      const saved = x.frame;
      x.frame = { vals: params.map((_, i) => args[i]), up: captured };
      x.depth++;
      try { return body(x); } finally { x.frame = saved; x.depth--; }
    });
  };
}
