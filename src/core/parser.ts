/** Hand-written lexer and Pratt parser for A1 and R1C1 formulas. */
import { colIndex, MAX_COLS, MAX_ROWS } from './address.ts';
import { BIN_PREC, type BinOp, type Node, type RefPart } from './ast.ts';
import { errorFromCode, type Scalar } from './value.ts';

export interface ParseEnv {
  row: number;
  col: number;
  r1c1?: boolean;
  sheetId(name: string): number | null;
  /** Table containing the host cell, for [@Column] without a table name. */
  hostTable?(): string | null;
  /** Known functions are upper-cased; lambda names keep the case they were typed in. */
  isFunction?(name: string): boolean;
}

export class FormulaSyntaxError extends Error {
  readonly pos: number;
  constructor(message: string, pos: number) { super(message); this.pos = pos; }
}

export type TokKind = 'num' | 'str' | 'op' | 'ref' | 'name' | 'func' | 'err' | 'bool' | 'sheet' | 'open' | 'close' | 'comma' | 'semi' | 'lbrace' | 'rbrace' | 'table' | 'end';
export interface Token { k: TokKind; s: string; pos: number; end: number }

const A1_RE = /^\$?[A-Za-z]{1,3}\$?\d{1,7}(?![A-Za-z0-9_.(])/;
const COLS_RE = /^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![A-Za-z0-9_.(])/;
const ROWS_RE = /^\$?\d{1,7}:\$?\d{1,7}(?![A-Za-z0-9_.])/;
const R1C1_RE = /^[Rr](\[-?\d+\]|\d+)?[Cc](\[-?\d+\]|\d+)?(?![A-Za-z0-9_.([])/;
const R_ONLY = /^[Rr](\[-?\d+\]|\d+)?(?![A-Za-z0-9_.([])/;
const C_ONLY = /^[Cc](\[-?\d+\]|\d+)?(?![A-Za-z0-9_.([])/;

/** Splits formula text (without the leading '=') into tokens; also drives syntax colouring. */
export function tokenize(src: string, r1c1 = false, lenient = false): Token[] {
  const out: Token[] = [];
  let i = 0;
  const push = (k: TokKind, len: number, s?: string): void => { out.push({ k, s: s ?? src.slice(i, i + len), pos: i, end: i + len }); i += len; };
  while (i < src.length) {
    const ch = src[i], rest = src.slice(i);
    if (/\s/.test(ch)) { i++; continue; }
    let m: RegExpExecArray | null;
    if (ch === '"') {
      let j = i + 1, s = '';
      for (;;) {
        if (j >= src.length) { if (lenient) break; throw new FormulaSyntaxError('Unterminated text', i); }
        if (src[j] === '"') { if (src[j + 1] === '"') { s += '"'; j += 2; continue; } j++; break; }
        s += src[j++];
      }
      push('str', j - i, s);
      continue;
    }
    if (ch === "'") {
      m = /^'((?:[^']|'')+)'!/.exec(rest);
      if (m) { push('sheet', m[0].length, m[1].replace(/''/g, "'")); continue; }
      if (lenient) { push('op', 1); continue; }
      throw new FormulaSyntaxError('Bad sheet name', i);
    }
    if ((m = /^[A-Za-z_][A-Za-z0-9_.]*!/.exec(rest))) { push('sheet', m[0].length, m[0].slice(0, -1)); continue; }
    if (ch === '#') {
      m = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|SPILL!|CALC!|CIRC!|BUSY!)/i.exec(rest);
      if (m) { push('err', m[0].length); continue; }
      push('op', 1);
      continue;
    }
    if (r1c1) {
      if ((m = R1C1_RE.exec(rest) ?? R_ONLY.exec(rest) ?? C_ONLY.exec(rest))) { push('ref', m[0].length); continue; }
    } else if ((m = COLS_RE.exec(rest) ?? ROWS_RE.exec(rest) ?? A1_RE.exec(rest))) { push('ref', m[0].length); continue; }
    if ((m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(rest))) { push('num', m[0].length); continue; }
    if ((m = /^[A-Za-z_\\][A-Za-z0-9_.?\\]*/.exec(rest))) {
      const word = m[0], next = rest.slice(word.length);
      if (next.startsWith('(')) push('func', word.length);
      else if (/^\[/.test(next)) {
        const len = bracketLength(next);
        if (len < 0) { if (lenient) { push('name', word.length); continue; } throw new FormulaSyntaxError('Unclosed [', i); }
        push('table', word.length + len);
      } else if (/^(true|false)$/i.test(word)) push('bool', word.length);
      else push('name', word.length);
      continue;
    }
    if (ch === '[') {
      const len = bracketLength(rest);
      if (len > 0) { push('table', len); continue; }
    }
    const two = rest.slice(0, 2);
    if (two === '<>' || two === '<=' || two === '>=') { push('op', 2); continue; }
    if ('+-*/^&=<>%:@'.includes(ch)) { push('op', 1); continue; }
    const simple: Record<string, TokKind> = { '(': 'open', ')': 'close', ',': 'comma', ';': 'semi', '{': 'lbrace', '}': 'rbrace' };
    if (simple[ch]) { push(simple[ch], 1); continue; }
    if (lenient) { push('op', 1); continue; }
    throw new FormulaSyntaxError(`Unexpected ${ch}`, i);
  }
  out.push({ k: 'end', s: '', pos: src.length, end: src.length });
  return out;
}

function bracketLength(s: string): number {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "'") { i++; continue; }
    if (s[i] === '[') depth++;
    else if (s[i] === ']' && --depth === 0) return i + 1;
  }
  return -1;
}

export function parseFormula(src: string, env: ParseEnv): Node {
  const toks = tokenize(src, env.r1c1 ?? false);
  let p = 0;
  let depth = 0;
  const fail = (msg: string): never => { throw new FormulaSyntaxError(msg, toks[p].pos); };
  const expect = (k: TokKind): Token => (toks[p].k === k ? toks[p++] : fail(`Expected ${k}`));

  const cell = (text: string): RefPart => {
    const m = /^(\$?)([A-Za-z]+)(\$?)(\d+)$/.exec(text) ?? fail('Bad reference');
    const c = colIndex(m[2]), r = Number(m[4]) - 1;
    if (r < 0 || r >= MAX_ROWS || c >= MAX_COLS) fail('Reference outside the grid');
    const ca = m[1] === '$', ra = m[3] === '$';
    return { r: ra ? r : r - env.row, c: ca ? c : c - env.col, ra, ca };
  };
  const rc = (m: string | undefined, host: number): { v: number; abs: boolean } => {
    if (m === undefined) return { v: 0, abs: false };
    if (m.startsWith('[')) { const v = Number(m.slice(1, -1)); if (host + v < 0) fail('Reference outside the grid'); return { v, abs: false }; }
    if (Number(m) < 1) fail('Reference outside the grid');
    return { v: Number(m) - 1, abs: true };
  };

  const makeRef = (text: string, sheet: number | null): Node => {
    if (env.r1c1) {
      let m = R1C1_RE.exec(text);
      if (m) {
        const r = rc(m[1], env.row), c = rc(m[2], env.col);
        return { t: 'ref', sheet, p: { r: r.v, ra: r.abs, c: c.v, ca: c.abs } };
      }
      if ((m = R_ONLY.exec(text))) {
        const r = rc(m[1], env.row);
        return { t: 'area', sheet, kind: 'rows', a: { r: r.v, ra: r.abs, c: 0, ca: true }, b: { r: r.v, ra: r.abs, c: MAX_COLS - 1, ca: true } };
      }
      const c = rc((C_ONLY.exec(text) as RegExpExecArray)[1], env.col);
      return { t: 'area', sheet, kind: 'cols', a: { r: 0, ra: true, c: c.v, ca: c.abs }, b: { r: MAX_ROWS - 1, ra: true, c: c.v, ca: c.abs } };
    }
    if (text.includes(':')) {
      const [x, y] = text.split(':');
      if (/\d/.test(x)) {
        const f = (s: string): { v: number; abs: boolean } => {
          const abs = s.startsWith('$'), r = Number(s.replace('$', '')) - 1;
          if (r < 0 || r >= MAX_ROWS) fail('Reference outside the grid');
          return { v: abs ? r : r - env.row, abs };
        };
        const a = f(x), b = f(y);
        return { t: 'area', sheet, kind: 'rows', a: { r: a.v, ra: a.abs, c: 0, ca: true }, b: { r: b.v, ra: b.abs, c: MAX_COLS - 1, ca: true } };
      }
      const f = (s: string): { v: number; abs: boolean } => {
        const abs = s.startsWith('$'), c = colIndex(s.replace('$', ''));
        if (c >= MAX_COLS) fail('Reference outside the grid');
        return { v: abs ? c : c - env.col, abs };
      };
      const a = f(x), b = f(y);
      return { t: 'area', sheet, kind: 'cols', a: { r: 0, ra: true, c: a.v, ca: a.abs }, b: { r: MAX_ROWS - 1, ra: true, c: b.v, ca: b.abs } };
    }
    return { t: 'ref', sheet, p: cell(text) };
  };

  const tableRef = (text: string): Node => {
    const open = text.indexOf('[');
    const table = text.slice(0, open) || env.hostTable?.() || fail('Not inside a table');
    const body = text.slice(open + 1, -1).trim();
    let item: 'data' | 'headers' | 'all' | 'totals' | 'row' = 'data';
    const cols: string[] = [];
    const unescape = (s: string): string => s.replace(/'(.)/g, '$1').trim();
    const special = (s: string): boolean => {
      const l = s.toLowerCase();
      const map: Record<string, typeof item> = { '#data': 'data', '#headers': 'headers', '#all': 'all', '#totals': 'totals', '#this row': 'row' };
      if (!(l in map)) return false;
      item = map[l];
      return true;
    };
    if (body === '' || special(body)) return { t: 'table', table, item, from: null, to: null };
    if (body === '@') return { t: 'table', table, item: 'row', from: null, to: null };
    if (body.startsWith('@') && !body.includes('[')) return { t: 'table', table, item: 'row', from: unescape(body.slice(1)), to: null };
    if (!body.includes('[')) return { t: 'table', table, item, from: unescape(body), to: null };
    let rest = body;
    if (rest.startsWith('@')) { item = 'row'; rest = rest.slice(1); }
    const re = /\[((?:[^\][']|'.)*)\]/g;
    for (let m = re.exec(rest); m; m = re.exec(rest)) if (!special(m[1])) cols.push(unescape(m[1]));
    return { t: 'table', table, item, from: cols[0] ?? null, to: cols[1] ?? null };
  };

  const args = (): Node[] => {
    expect('open');
    const out: Node[] = [];
    if (toks[p].k === 'close') { p++; return out; }
    for (;;) {
      out.push(toks[p].k === 'comma' || toks[p].k === 'close' ? { t: 'missing' } : expr(0));
      if (toks[p].k === 'comma') { p++; continue; }
      expect('close');
      return out;
    }
  };

  const arrayLit = (): Node => {
    const rows: Scalar[][] = [[]];
    for (;;) {
      const t = toks[p];
      let sign = 1;
      if (t.k === 'op' && (t.s === '-' || t.s === '+')) { sign = t.s === '-' ? -1 : 1; p++; }
      const x = toks[p++];
      let v: Scalar;
      if (x.k === 'num') v = sign * Number(x.s);
      else if (x.k === 'str') v = x.s;
      else if (x.k === 'bool') v = x.s.toUpperCase() === 'TRUE';
      else if (x.k === 'err') v = errorFromCode(x.s) ?? null;
      else { p--; return fail('Bad array constant'); }
      rows[rows.length - 1].push(v);
      const sep = toks[p++];
      if (sep.k === 'comma') continue;
      if (sep.k === 'semi') { rows.push([]); continue; }
      if (sep.k === 'rbrace') break;
      p--;
      return fail('Bad array constant');
    }
    if (rows.some(r => r.length !== rows[0].length)) fail('Array rows differ in length');
    return { t: 'array', rows };
  };

  const primary = (): Node => {
    const t = toks[p++];
    switch (t.k) {
      case 'num': { const v = Number(t.s); if (!Number.isFinite(v)) fail('Number too large'); return { t: 'lit', v }; }
      case 'str': return { t: 'lit', v: t.s };
      case 'bool': return { t: 'lit', v: t.s.toUpperCase() === 'TRUE' };
      case 'err': return { t: 'lit', v: errorFromCode(t.s) ?? null };
      case 'ref': return makeRef(t.s, null);
      case 'sheet': {
        const id = env.sheetId(t.s);
        const n = toks[p++];
        if (n.k === 'err') return { t: 'lit', v: errorFromCode(n.s) ?? null };
        if (n.k !== 'ref') { p--; return fail('Expected a reference after the sheet name'); }
        const ref = makeRef(n.s, id ?? 0);
        if (id === null) return { t: 'lit', v: errorFromCode('#REF!') ?? null };
        return ref;
      }
      case 'name': return { t: 'name', name: t.s.replace(/^_xlpm\./i, '') };
      case 'table': return tableRef(t.s);
      case 'func': {
        const bare = t.s.replace(/^_xlfn\./i, '').replace(/^_xlws\./i, '').replace(/^_xlpm\./i, ''), up = bare.toUpperCase();
        return { t: 'call', name: env.isFunction && !env.isFunction(up) ? bare : up, args: args() };
      }
      case 'open': { const e = expr(0); expect('close'); return e; }
      case 'lbrace': return arrayLit();
      case 'op':
        if (t.s === '-' || t.s === '+' || t.s === '@') return { t: 'un', op: t.s, x: expr(7) };
        break;
      default: break;
    }
    p--;
    return fail(t.k === 'end' ? 'Formula ends early' : `Unexpected ${t.s}`);
  };

  const join = (a: Node, b: Node): Node => {
    const part = (n: Node): RefPart | null => (n.t === 'ref' ? n.p : null);
    const x = part(a), y = part(b);
    if (x && y && a.t === 'ref' && b.t === 'ref' && (b.sheet === null || b.sheet === a.sheet)) return normalArea({ t: 'area', sheet: a.sheet, kind: 'cells', a: x, b: y }, env.row, env.col);
    if (a.t === 'area' && b.t === 'area' && a.kind === b.kind && a.kind !== 'cells' && env.r1c1) return { ...a, b: b.b };
    return { t: 'bin', op: ':', a, b };
  };

  const expr = (min: number): Node => {
    if (++depth > 200) fail('Formula is nested too deeply');
    let left = primary();
    for (;;) {
      const t = toks[p];
      if (t.k === 'open') { left = { t: 'apply', f: left, args: args() }; continue; }
      if (t.k !== 'op') break;
      if (t.s === '#') { p++; left = { t: 'spill', x: left }; continue; }
      if (t.s === '%') { if (min > 6) break; p++; left = { t: 'un', op: '%', x: left }; continue; }
      if (!(t.s in BIN_PREC)) break;
      const op = t.s as BinOp, prec = BIN_PREC[op];
      if (prec <= min) break;
      p++;
      const right = expr(prec);
      left = op === ':' ? join(left, right) : { t: 'bin', op, a: left, b: right };
    }
    depth--;
    return left;
  };

  const e = expr(0);
  if (toks[p].k !== 'end') fail(`Unexpected ${toks[p].s}`);
  return e;
}

/** Orders the corners of an area as seen from the host cell, keeping each coordinate's absoluteness. */
function normalArea(n: Extract<Node, { t: 'area' }>, row: number, col: number): Node {
  const abs = (p: RefPart): [number, number] => [p.ra ? p.r : p.r + row, p.ca ? p.c : p.c + col];
  const [r1, c1] = abs(n.a), [r2, c2] = abs(n.b);
  const top = r1 <= r2 ? n.a : n.b, bot = r1 <= r2 ? n.b : n.a;
  const lf = c1 <= c2 ? n.a : n.b, rt = c1 <= c2 ? n.b : n.a;
  return { ...n, a: { r: top.r, ra: top.ra, c: lf.c, ca: lf.ca }, b: { r: bot.r, ra: bot.ra, c: rt.c, ca: rt.ca } };
}
