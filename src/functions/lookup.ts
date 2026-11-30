import { MAX_COLS, MAX_ROWS, colName, quoteSheet } from '../core/address.ts';
import { Area, CellError, compareScalars, compareText, ERR, Matrix, toBool, toNumber, type Scalar, type Value } from '../core/value.ts';
import { lazy, raw, type EvalCtx } from '../engine/context.ts';
import { hasWildcard, wildcard } from './criteria.ts';

const G = 'Lookup';
const keyOf = (v: Scalar): string | number | null => (typeof v === 'number' ? v + 0 : typeof v === 'string' ? 's' + v.toLowerCase() : typeof v === 'boolean' ? (v ? 'bt' : 'bf') : null);

/** A one-dimensional list read from an area or array. */
function vector(v: Value, x: EvalCtx): { list: Scalar[]; vertical: boolean; area: Area | null } {
  const m = x.toMatrix(v);
  if (m.rows > 1 && m.cols > 1) throw ERR.VALUE;
  return { list: m.data, vertical: m.cols === 1, area: v instanceof Area && v.rows * v.cols > 64 ? v : null };
}
const sameKind = (a: Scalar, b: Scalar): boolean => a !== null && typeof a === typeof b && !(a instanceof CellError);

/** First exact match; ranges keep a hash index on their graph node, so repeated lookups are O(1). */
function exact(needle: Scalar, list: Scalar[], area: Area | null, x: EvalCtx): number {
  const k = keyOf(needle);
  if (k === null) return list.indexOf(needle);
  const cache = area ? x.host.rangeCache(area) : null;
  if (cache) {
    if (!cache.exact) { cache.exact = new Map(); for (let i = list.length - 1; i >= 0; i--) { const q = keyOf(list[i]); if (q !== null) cache.exact.set(q, i); } }
    return cache.exact.get(k) ?? -1;
  }
  return list.findIndex(v => keyOf(v) === k);
}
/** Binary search. Ascending: last index with value <= needle. Descending: last index with value >= needle. */
function bisect(needle: Scalar, list: Scalar[], desc: boolean): number {
  let lo = 0, hi = list.length - 1, best = -1;
  while (lo <= hi) {
    let m = (lo + hi) >> 1;
    const start = m;
    while (m <= hi && !sameKind(list[m], needle)) m++;
    if (m > hi) { hi = start - 1; continue; }
    const c = compareScalars(list[m], needle);
    if (desc ? c >= 0 : c <= 0) { best = m; lo = m + 1; } else hi = start - 1;
  }
  return best;
}
raw(G, 'MATCH(lookup_value,lookup_array,[match_type])', 'Position of a value: 0 exact, 1 ascending, -1 descending', (a, x) => {
  const { list, area } = vector(a[1], x), type = Math.sign(x.num(a[2], 1));
  return each(a[0], x, v => {
    if (v instanceof CellError) return v;
    if (type === 0) {
      const i = typeof v === 'string' && hasWildcard(v) ? list.findIndex(q => typeof q === 'string' && wildcard(v, q)) : exact(v, list, area, x);
      return i < 0 ? ERR.NA : i + 1;
    }
    const i = bisect(v, list, type < 0);
    return i < 0 ? ERR.NA : i + 1;
  });
});
function each(v: Value, x: EvalCtx, f: (s: Scalar) => Scalar): Value { const d = x.deref(v); return d instanceof Matrix ? new Matrix(d.rows, d.cols, d.data.map(f)) : f(d); }

/** XMATCH core. match: 0 exact, -1 exact or smaller, 1 exact or larger, 2 wildcard. search: 1, -1, 2, -2. */
function xmatch(v: Scalar, list: Scalar[], area: Area | null, match: number, search: number, x: EvalCtx): number {
  if (v instanceof CellError) throw v;
  if (Math.abs(search) === 2) {
    if (match === 2) throw ERR.VALUE;
    const asc = search > 0;
    const i = bisect(v, list, !asc);
    if (i >= 0 && compareScalars(list[i], v) === 0) { let k = i; while (k > 0 && sameKind(list[k - 1], v) && compareScalars(list[k - 1], v) === 0) k--; return k; }
    if (match === 0) return -1;
    const wantSmaller = match < 0;
    if (wantSmaller === asc) return i;
    let k = i + 1;
    while (k < list.length && !sameKind(list[k], v)) k++;
    return k < list.length ? k : -1;
  }
  const idx = (f: (s: Scalar) => boolean): number => (search < 0 ? list.findLastIndex(f) : list.findIndex(f));
  if (match === 2 && typeof v === 'string') return idx(q => typeof q === 'string' && wildcard(v, q));
  if (v === null) return idx(q => q === null);
  const k = keyOf(v);
  const hit = search > 0 ? exact(v, list, area, x) : idx(q => keyOf(q) === k);
  if (hit >= 0 || match === 0 || match === 2) return hit;
  let best = -1;
  const n = list.length;
  for (let j = 0; j < n; j++) {
    const i = search < 0 ? n - 1 - j : j, q = list[i];
    if (!sameKind(q, v)) continue;
    const c = compareScalars(q, v);
    if ((match < 0 ? c < 0 : c > 0) && (best < 0 || (match < 0 ? compareScalars(q, list[best]) > 0 : compareScalars(q, list[best]) < 0))) best = i;
  }
  return best;
}
raw(G, 'XMATCH(lookup_value,lookup_array,[match_mode],[search_mode])', 'Position with match and search modes', (a, x) => { const { list, area } = vector(a[1], x), m = x.num(a[2], 0), s = x.num(a[3], 1); return each(a[0], x, v => { const i = xmatch(v, list, area, m, s, x); return i < 0 ? ERR.NA : i + 1; }); });
raw(G, 'XLOOKUP(lookup_value,lookup_array,return_array,[if_not_found],[match_mode],[search_mode])', 'Looks up a value and returns from another array', (a, x) => {
  const { list, area, vertical } = vector(a[1], x), m = x.num(a[4], 0), s = x.num(a[5], 1), ret = a[2];
  const rows = ret instanceof Area ? ret.rows : ret instanceof Matrix ? ret.rows : 1, cols = ret instanceof Area ? ret.cols : ret instanceof Matrix ? ret.cols : 1;
  const needle = x.deref(a[0]);
  if (needle instanceof Matrix) {
    const rm = x.toMatrix(ret), wide = (vertical ? rm.cols : rm.rows) > 1 && needle.cols === 1 && vertical;
    const pickAt = (v: Scalar, j: number): Scalar => { try { const i = xmatch(v, list, area, m, s, x); return i < 0 ? (a[3] === undefined ? ERR.NA : x.scalar(a[3])) : vertical ? rm.at(i, j) : rm.at(j, i); } catch (e) { if (e instanceof CellError) return e; throw e; } };
    if (wide) return Matrix.from(needle.data.map(v => Array.from({ length: rm.cols }, (_, j) => pickAt(v, j))));
    return new Matrix(needle.rows, needle.cols, needle.data.map(v => pickAt(v, 0)));
  }
  const i = xmatch(needle, list, area, m, s, x);
  if (i < 0) return a[3] === undefined ? ERR.NA : a[3];
  if (vertical ? i >= rows : i >= cols) return ERR.VALUE;
  if (ret instanceof Area) return vertical ? new Area(ret.sheet, ret.r1 + i, ret.c1, ret.r1 + i, ret.c2) : new Area(ret.sheet, ret.r1, ret.c1 + i, ret.r2, ret.c1 + i);
  const rm = x.toMatrix(ret);
  return vertical ? new Matrix(1, rm.cols, rm.row(i)) : Matrix.column(rm.col(i));
});
const table = (vertical: boolean) => (a: Value[], x: EvalCtx): Value => {
  const t = a[1], k = Math.trunc(x.num(a[2])), approx = x.bool(a[3], true);
  const rows = t instanceof Area ? t.rows : x.toMatrix(t).rows, cols = t instanceof Area ? t.cols : x.toMatrix(t).cols;
  if (k < 1) return ERR.VALUE;
  if (k > (vertical ? cols : rows)) return ERR.REF;
  const keys: Value = t instanceof Area ? (vertical ? new Area(t.sheet, t.r1, t.c1, t.r2, t.c1) : new Area(t.sheet, t.r1, t.c1, t.r1, t.c2)) : vertical ? Matrix.column(x.toMatrix(t).col(0)) : new Matrix(1, cols, x.toMatrix(t).row(0));
  const { list } = vector(keys, x);
  return each(a[0], x, v => {
    if (v instanceof CellError) return v;
    const i = approx ? bisect(v, list, false) : typeof v === 'string' && hasWildcard(v) ? list.findIndex(q => typeof q === 'string' && wildcard(v, q)) : list.findIndex(q => keyOf(q) !== null && keyOf(q) === keyOf(v));
    if (i < 0) return ERR.NA;
    if (t instanceof Area) return vertical ? x.host.cell(t.sheet, t.r1 + i, t.c1 + k - 1) : x.host.cell(t.sheet, t.r1 + k - 1, t.c1 + i);
    return vertical ? x.toMatrix(t).at(i, k - 1) : x.toMatrix(t).at(k - 1, i);
  });
};
raw(G, 'VLOOKUP(lookup_value,table_array,col_index_num,[range_lookup])', 'Looks up in the first column', table(true));
raw(G, 'HLOOKUP(lookup_value,table_array,row_index_num,[range_lookup])', 'Looks up in the first row', table(false));
raw(G, 'LOOKUP(lookup_value,lookup_vector,[result_vector])', 'Approximate lookup in sorted data', (a, x) => {
  const m = x.toMatrix(a[1]), across = m.cols > m.rows, list = across ? m.row(0) : m.col(0);
  const res = a[2] === undefined ? (across ? m.row(m.rows - 1) : m.col(m.cols - 1)) : x.toMatrix(a[2]).data;
  return each(a[0], x, v => { if (v instanceof CellError) return v; const i = bisect(v, list, false); return i < 0 ? ERR.NA : (res[i] ?? ERR.NA); });
});
raw(G, 'INDEX(array,row_num,[column_num])', 'Cell, row or column of an array', (a, x) => {
  const t = a[0];
  if (t instanceof CellError) return t;
  const rows = t instanceof Area ? t.rows : x.toMatrix(t).rows, cols = t instanceof Area ? t.cols : x.toMatrix(t).cols;
  const rv = x.deref(a[1]);
  if (rv instanceof Matrix || (a[2] !== undefined && x.deref(a[2]) instanceof Matrix)) {
    const m = x.toMatrix(t), rm = x.toMatrix(a[1]), cm = a[2] === undefined ? new Matrix(1, 1, [1]) : x.toMatrix(a[2]);
    const R = Math.max(rm.rows, cm.rows), C = Math.max(rm.cols, cm.cols), out = new Matrix(R, C);
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { const r = toNumber(rm.at(rm.rows === 1 ? 0 : i, rm.cols === 1 ? 0 : j)), c = toNumber(cm.at(cm.rows === 1 ? 0 : i, cm.cols === 1 ? 0 : j)); out.set(i, j, r < 1 || c < 1 || r > m.rows || c > m.cols ? ERR.REF : m.at(Math.trunc(r) - 1, Math.trunc(c) - 1)); }
    return out;
  }
  let r = Math.trunc(x.num(a[1], 0)), c = Math.trunc(x.num(a[2], a.length < 3 ? (rows === 1 ? -1 : cols === 1 ? 1 : 0) : 0));
  if (c === -1) { c = r; r = 1; }
  if (r < 0 || c < 0) return ERR.VALUE;
  if (r > rows || c > cols) return ERR.REF;
  const r1 = r ? r - 1 : 0, r2 = r ? r - 1 : rows - 1, c1 = c ? c - 1 : 0, c2 = c ? c - 1 : cols - 1;
  if (t instanceof Area) return new Area(t.sheet, t.r1 + r1, t.c1 + c1, t.r1 + r2, t.c1 + c2);
  return slice(x.toMatrix(t), r1, c1, r2, c2);
});
function slice(m: Matrix, r1: number, c1: number, r2: number, c2: number): Matrix { const out = new Matrix(r2 - r1 + 1, c2 - c1 + 1); for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) out.set(r - r1, c - c1, m.at(r, c)); return out; }
raw(G, 'OFFSET(reference,rows,cols,[height],[width])', 'Reference moved and resized', (a, x) => {
  const t = x.area(a[0]), r = t.r1 + Math.trunc(x.num(a[1])), c = t.c1 + Math.trunc(x.num(a[2]));
  let h = Math.trunc(x.num(a[3], t.rows)), w = Math.trunc(x.num(a[4], t.cols));
  if (h === 0 || w === 0) return ERR.REF;
  const r1 = h < 0 ? r + h + 1 : r, c1 = w < 0 ? c + w + 1 : c;
  h = Math.abs(h); w = Math.abs(w);
  if (r1 < 0 || c1 < 0 || r1 + h > MAX_ROWS || c1 + w > MAX_COLS) return ERR.REF;
  const out = new Area(t.sheet, r1, c1, r1 + h - 1, c1 + w - 1);
  x.dynamic.push(out);
  return out;
}, { volatile: true, positional: true });
raw(G, 'INDIRECT(ref_text,[a1])', 'Reference named by text', (a, x) => { const out = x.host.parseRef(x.text(a[0]), x, !x.bool(a[1], true)); x.dynamic.push(out); return out; }, { volatile: true, positional: true });
raw(G, 'ROW([reference])', 'Row number', (a, x) => { if (a[0] === undefined) return x.row + 1; const t = x.area(a[0]); return t.rows === 1 ? t.r1 + 1 : seq(t.rows, i => t.r1 + i + 1); }, { positional: true });
raw(G, 'COLUMN([reference])', 'Column number', (a, x) => { if (a[0] === undefined) return x.col + 1; const t = x.area(a[0]); return t.cols === 1 ? t.c1 + 1 : seq(t.cols, i => t.c1 + i + 1).transpose(); }, { positional: true });
const seq = (n: number, f: (i: number) => Scalar): Matrix => Matrix.column(Array.from({ length: n }, (_, i) => f(i)));
raw(G, 'ROWS(array)', 'Number of rows', (a, x) => (a[0] instanceof Area ? a[0].rows : x.toMatrix(a[0]).rows));
raw(G, 'COLUMNS(array)', 'Number of columns', (a, x) => (a[0] instanceof Area ? a[0].cols : x.toMatrix(a[0]).cols));
raw(G, 'ADDRESS(row_num,column_num,[abs_num],[a1],[sheet_text])', 'Cell address as text', (a, x) => {
  const r = Math.trunc(x.num(a[0])), c = Math.trunc(x.num(a[1])), k = Math.trunc(x.num(a[2], 1)), s = a[4] === undefined ? '' : quoteSheet(x.text(a[4])) + '!';
  if (r < 1 || c < 1 || r > MAX_ROWS || c > MAX_COLS || k < 1 || k > 4) return ERR.VALUE;
  if (!x.bool(a[3], true)) return `${s}R${k <= 2 ? r : `[${r}]`}C${k === 1 || k === 3 ? c : `[${c}]`}`;
  return `${s}${k === 1 || k === 3 ? '$' : ''}${colName(c - 1)}${k <= 2 ? '$' : ''}${r}`;
});
raw(G, 'ANCHORARRAY(reference)', 'The whole spilled range of a cell', (a, x) => { const t = x.area(a[0]); return x.host.spillArea(t.sheet, t.r1, t.c1) ?? ERR.REF; }, { volatile: true });

const L = 'Logical';
raw(L, 'TRUE()', 'The logical TRUE', () => true);
raw(L, 'FALSE()', 'The logical FALSE', () => false);
const logic = (a: Value[], x: EvalCtx): boolean[] => {
  const out: boolean[] = [];
  for (const v of a) {
    const d = x.deref(v);
    if (d instanceof Matrix || v instanceof Area) { for (const s of d instanceof Matrix ? d.data : [d as Scalar]) { if (s instanceof CellError) throw s; if (typeof s === 'boolean' || typeof s === 'number') out.push(s !== false && s !== 0); } }
    else out.push(toBool(d));
  }
  if (!out.length) throw ERR.VALUE;
  return out;
};
raw(L, 'AND(logical1,[logical2],...)', 'True when all are true', (a, x) => logic(a, x).every(Boolean));
raw(L, 'OR(logical1,[logical2],...)', 'True when any is true', (a, x) => logic(a, x).some(Boolean));
raw(L, 'XOR(logical1,[logical2],...)', 'True when an odd number are true', (a, x) => logic(a, x).filter(Boolean).length % 2 === 1);
raw(L, 'NOT(logical)', 'Reverses a logical', (a, x) => each(a[0], x, v => !toBool(v)));
const broadcast3 = (c: Matrix, y: Value, n: Value, x: EvalCtx, f: (s: Scalar) => boolean | CellError): Value => {
  const ym = y === undefined ? new Matrix(1, 1, [0]) : x.toMatrix(y), nm = n === undefined ? new Matrix(1, 1, [0]) : x.toMatrix(n);
  const R = Math.max(c.rows, ym.rows, nm.rows), C = Math.max(c.cols, ym.cols, nm.cols), out = new Matrix(R, C);
  const at = (m: Matrix, i: number, j: number): Scalar => { const r = m.rows === 1 ? 0 : i, k = m.cols === 1 ? 0 : j; return r < m.rows && k < m.cols ? m.at(r, k) : ERR.NA; };
  for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { const t = f(at(c, i, j)); out.set(i, j, t instanceof CellError ? t : t ? at(ym, i, j) : at(nm, i, j)); }
  return out;
};
const truth = (v: Scalar): boolean | CellError => { try { return toBool(v); } catch (e) { if (e instanceof CellError) return e; throw e; } };
lazy(L, 'IF(logical_test,value_if_true,[value_if_false])', 'Chooses between two values', (a, x) => {
  const c = x.deref(a[0]());
  if (c instanceof Matrix) return broadcast3(c, a[1](), a[2] ? a[2]() : false, x, truth);
  const v = toBool(c) ? a[1]() : a[2] ? a[2]() : false;
  return v === undefined ? 0 : v;
});
const guard = (test: (v: Scalar) => boolean) => (a: (() => Value)[], x: EvalCtx): Value => {
  let v: Scalar | Matrix;
  try { v = x.deref(a[0]()); } catch (e) { if (!(e instanceof CellError)) throw e; v = e; }
  if (v instanceof Matrix) return v.data.some(test) ? broadcast3(v, a[1](), v, x, test) : v;
  return test(v) ? a[1]() ?? 0 : v;
};
lazy(L, 'IFERROR(value,value_if_error)', 'Replaces any error', guard(v => v instanceof CellError));
lazy(L, 'IFNA(value,value_if_na)', 'Replaces #N/A', guard(v => v === ERR.NA));
lazy(L, 'IFS(logical_test1,value_if_true1,...)', 'First value whose test is true', (a, x) => { if (a.length % 2) return ERR.VALUE; for (let i = 0; i < a.length; i += 2) if (toBool(x.scalar(a[i]()))) return a[i + 1](); return ERR.NA; });
lazy(L, 'SWITCH(expression,value1,result1,...)', 'Result for the first matching value', (a, x) => { const v = x.scalar(a[0]()); if (v instanceof CellError) return v; let i = 1; for (; i + 1 < a.length; i += 2) { const k = x.scalar(a[i]()); if (k instanceof CellError) return k; if (typeof k === typeof v && compareScalars(k, v) === 0) return a[i + 1](); } return i < a.length ? a[i]() : ERR.NA; });
lazy(G, 'CHOOSE(index_num,value1,[value2],...)', 'Value by position', (a, x) => { const i = Math.trunc(x.num(a[0]())); return i < 1 || i >= a.length ? ERR.VALUE : a[i](); });
export const compareForSort = (p: Scalar, q: Scalar): number => {
  const rank = (v: Scalar): number => (v === null ? 2 : v instanceof CellError ? 1 : 0);
  const d = rank(p) - rank(q);
  if (d || rank(p)) return d;
  return typeof p === 'string' && typeof q === 'string' ? compareText(p, q) : compareScalars(p, q);
};
