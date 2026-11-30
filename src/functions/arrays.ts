import { Area, CellError, ERR, finite, Lambda, Matrix, toBool, type Scalar, type Value } from '../core/value.ts';
import { raw, type EvalCtx } from '../engine/context.ts';
import { compareForSort } from './lookup.ts';

const G = 'Array';
const MAX = 1_000_000;
const int = (n: number): number => Math.trunc(n);
raw(G, 'SEQUENCE(rows,[columns],[start],[step])', 'Array of sequential numbers', (a, x) => { const r = int(x.num(a[0], 1)), c = int(x.num(a[1], 1)), s = x.num(a[2], 1), d = x.num(a[3], 1); if (r < 1 || c < 1) return ERR.CALC; if (r * c > MAX) return ERR.VALUE; return new Matrix(r, c, Array.from({ length: r * c }, (_, i) => finite(s + i * d))); });
raw(G, 'TRANSPOSE(array)', 'Swaps rows and columns', (a, x) => x.toMatrix(a[0]).transpose());
const pickRows = (m: Matrix, rows: number[]): Value => (rows.length ? Matrix.from(rows.map(r => m.row(r))) : ERR.CALC);
raw(G, 'FILTER(array,include,[if_empty])', 'Rows or columns that pass a test', (a, x) => {
  const m = x.toMatrix(a[0]), t = x.toMatrix(a[1]);
  const keep = (n: number): number[] => { const out: number[] = []; for (let i = 0; i < n; i++) { const v = t.data[i]; if (v instanceof CellError) throw v; if (toBool(v)) out.push(i); } return out; };
  const byRow = t.cols === 1 && t.rows === m.rows, byCol = t.rows === 1 && t.cols === m.cols;
  if (!byRow && !byCol) return ERR.VALUE;
  const k = keep(byRow ? m.rows : m.cols);
  if (!k.length) return a[2] === undefined ? ERR.CALC : a[2];
  return byRow ? pickRows(m, k) : (pickRows(m.transpose(), k) as Matrix).transpose();
});
const list = (v: Value, x: EvalCtx, d: number): number[] => (v === undefined ? [d] : x.toMatrix(v).data.map(s => int(x.num(s))));
raw(G, 'SORT(array,[sort_index],[sort_order],[by_col])', 'Sorted array', (a, x) => {
  const byCol = x.bool(a[3], false), m = byCol ? x.toMatrix(a[0]).transpose() : x.toMatrix(a[0]), idx = list(a[1], x, 1), ord = list(a[2], x, 1);
  if (idx.some(i => i < 1 || i > m.cols) || ord.some(o => Math.abs(o) !== 1)) return ERR.VALUE;
  const rows = Array.from({ length: m.rows }, (_, i) => i).sort((p, q) => { for (let k = 0; k < idx.length; k++) { const u = m.at(p, idx[k] - 1), v = m.at(q, idx[k] - 1), d = directed(u, v, ord[k] ?? ord[0]); if (d) return d; } return p - q; });
  const out = Matrix.from(rows.map(r => m.row(r)));
  return byCol ? out.transpose() : out;
});
/** Blanks and errors stay last in either direction. */
const directed = (u: Scalar, v: Scalar, o: number): number => { const d = compareForSort(u, v); return u === null || v === null || u instanceof CellError || v instanceof CellError ? d : d * o; };
raw(G, 'SORTBY(array,by_array1,[sort_order1],...)', 'Sorted by other arrays', (a, x) => {
  const m = x.toMatrix(a[0]), keys: { k: Matrix; o: number }[] = [];
  for (let i = 1; i < a.length; i += 2) keys.push({ k: x.toMatrix(a[i]), o: int(x.num(a[i + 1], 1)) });
  const across = keys[0].k.rows === 1 && m.rows > 1 && keys[0].k.cols === m.cols, n = across ? m.cols : m.rows;
  if (keys.some(e => e.k.data.length !== n)) return ERR.VALUE;
  const order = Array.from({ length: n }, (_, i) => i).sort((p, q) => { for (const e of keys) { const d = directed(e.k.data[p], e.k.data[q], e.o); if (d) return d; } return p - q; });
  return across ? (pickRows(m.transpose(), order) as Matrix).transpose() : pickRows(m, order);
});
const rowKey = (r: Scalar[]): string => JSON.stringify(r.map(v => (typeof v === 'string' ? v.toLowerCase() : v instanceof CellError ? { e: v.code } : v)));
raw(G, 'UNIQUE(array,[by_col],[exactly_once])', 'Distinct rows or columns', (a, x) => {
  const byCol = x.bool(a[1], false), once = x.bool(a[2], false), m = byCol ? x.toMatrix(a[0]).transpose() : x.toMatrix(a[0]);
  const seen = new Map<string, { r: number; n: number }>();
  for (let r = 0; r < m.rows; r++) { const k = rowKey(m.row(r)), e = seen.get(k); if (e) e.n++; else seen.set(k, { r, n: 1 }); }
  const out = pickRows(m, [...seen.values()].filter(e => !once || e.n === 1).map(e => e.r));
  return byCol && out instanceof Matrix ? out.transpose() : out;
});
const window = (n: number, k: number): [number, number] => (k >= 0 ? [0, Math.min(n, k)] : [Math.max(0, n + k), n]);
const sub = (m: Matrix, r1: number, r2: number, c1: number, c2: number): Value => { if (r2 <= r1 || c2 <= c1) return ERR.CALC; const rows: Scalar[][] = []; for (let r = r1; r < r2; r++) rows.push(m.row(r).slice(c1, c2)); return Matrix.from(rows); };
raw(G, 'TAKE(array,rows,[columns])', 'Rows or columns from an edge', (a, x) => { const m = x.toMatrix(a[0]); const [r1, r2] = a[1] === undefined ? [0, m.rows] : window(m.rows, int(x.num(a[1]))), [c1, c2] = a[2] === undefined ? [0, m.cols] : window(m.cols, int(x.num(a[2]))); return sub(m, r1, r2, c1, c2); });
raw(G, 'DROP(array,rows,[columns])', 'Removes rows or columns from an edge', (a, x) => { const m = x.toMatrix(a[0]); const cut = (n: number, v: Value): [number, number] => { const k = v === undefined ? 0 : int(x.num(v)); return k >= 0 ? [Math.min(k, n), n] : [0, Math.max(0, n + k)]; }; const [r1, r2] = cut(m.rows, a[1]), [c1, c2] = cut(m.cols, a[2]); return sub(m, r1, r2, c1, c2); });
const choose = (m: Matrix, idx: number[]): Value => { const out: Scalar[][] = []; for (const i of idx) { const r = i > 0 ? i - 1 : m.rows + i; if (i === 0 || r < 0 || r >= m.rows) return ERR.VALUE; out.push(m.row(r)); } return Matrix.from(out); };
raw(G, 'CHOOSEROWS(array,row_num1,[row_num2],...)', 'Selected rows', (a, x) => choose(x.toMatrix(a[0]), a.slice(1).flatMap(v => list(v, x, 1))));
raw(G, 'CHOOSECOLS(array,col_num1,[col_num2],...)', 'Selected columns', (a, x) => { const v = choose(x.toMatrix(a[0]).transpose(), a.slice(1).flatMap(q => list(q, x, 1))); return v instanceof Matrix ? v.transpose() : v; });
raw(G, 'EXPAND(array,rows,[columns],[pad_with])', 'Pads an array to a size', (a, x) => { const m = x.toMatrix(a[0]), R = a[1] === undefined ? m.rows : int(x.num(a[1])), C = a[2] === undefined ? m.cols : int(x.num(a[2])), pad = a[3] === undefined ? ERR.NA : x.scalar(a[3]); if (R < m.rows || C < m.cols || R * C > MAX) return ERR.VALUE; const out = new Matrix(R, C); for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) out.set(r, c, r < m.rows && c < m.cols ? m.at(r, c) : pad); return out; });
const stack = (ms: Matrix[]): Matrix => { const w = Math.max(...ms.map(m => m.cols)); return Matrix.from(ms.flatMap(m => m.toRows().map(r => [...r, ...new Array<Scalar>(w - r.length).fill(ERR.NA)]))); };
raw(G, 'VSTACK(array1,[array2],...)', 'Stacks arrays vertically', (a, x) => stack(a.map(v => x.toMatrix(v))));
raw(G, 'HSTACK(array1,[array2],...)', 'Stacks arrays side by side', (a, x) => stack(a.map(v => x.toMatrix(v).transpose())).transpose());
const flat = (a: Value[], x: EvalCtx): Scalar[] => { const m = x.toMatrix(a[0]), ign = int(x.num(a[1], 0)), d = x.bool(a[2], false) ? m.transpose().data : m.data; return d.filter(v => !((ign & 1 && v === null) || (ign & 2 && v instanceof CellError))); };
raw(G, 'TOCOL(array,[ignore],[scan_by_column])', 'Array as one column', (a, x) => { const v = flat(a, x); return v.length ? Matrix.column(v) : ERR.CALC; });
raw(G, 'TOROW(array,[ignore],[scan_by_column])', 'Array as one row', (a, x) => { const v = flat(a, x); return v.length ? new Matrix(1, v.length, v) : ERR.CALC; });
const wrap = (a: Value[], x: EvalCtx): Matrix => { const v = x.toMatrix(a[0]); if (v.rows > 1 && v.cols > 1) throw ERR.VALUE; const n = int(x.num(a[1])), pad = a[2] === undefined ? ERR.NA : x.scalar(a[2]); if (n < 1) throw ERR.NUM; const rows: Scalar[][] = []; for (let i = 0; i < v.data.length; i += n) { const r = v.data.slice(i, i + n); while (r.length < n && rows.length) r.push(pad); rows.push(r); } return Matrix.from(rows); };
raw(G, 'WRAPROWS(vector,wrap_count,[pad_with])', 'Wraps a vector into rows', (a, x) => wrap(a, x));
raw(G, 'WRAPCOLS(vector,wrap_count,[pad_with])', 'Wraps a vector into columns', (a, x) => wrap(a, x).transpose());

const one = (v: Value, x: EvalCtx): Scalar => { const d = x.deref(v); if (d instanceof Matrix) { if (d.data.length === 1) return d.data[0]; throw ERR.CALC; } return d; };
/** Errors inside a lambda become the element's value instead of failing the whole array. */
const apply = (f: Lambda, args: Value[], x: EvalCtx): Scalar => { try { return one(f.call(args), x); } catch (e) { if (e instanceof CellError) return e; throw e; } };
const part = (v: Value, x: EvalCtx, r1: number, c1: number, r2: number, c2: number): Value => { if (v instanceof Area) return new Area(v.sheet, v.r1 + r1, v.c1 + c1, v.r1 + r2, v.c1 + c2); return sub(x.toMatrix(v), r1, r2 + 1, c1, c2 + 1); };
raw(G, 'MAP(array1,lambda_or_array2,...)', 'Applies a lambda to each element', (a, x) => {
  const f = x.lambda(a.at(-1)), ms = a.slice(0, -1).map(v => x.toMatrix(v));
  if (f.arity !== ms.length) return ERR.VALUE;
  const R = Math.max(...ms.map(m => m.rows)), C = Math.max(...ms.map(m => m.cols)), out = new Matrix(R, C);
  for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) out.set(i, j, apply(f, ms.map(m => (i < m.rows && j < m.cols ? m.at(i, j) : ERR.NA)), x));
  return out;
});
raw(G, 'REDUCE(initial_value,array,lambda)', 'Folds an array to one value', (a, x) => { const f = x.lambda(a[2]); let acc: Value = a[0] === undefined ? null : a[0]; for (const v of x.toMatrix(a[1]).data) acc = x.deref(f.call([acc, v])); return acc; });
raw(G, 'SCAN(initial_value,array,lambda)', 'Running fold of an array', (a, x) => { const f = x.lambda(a[2]), m = x.toMatrix(a[1]), out = new Matrix(m.rows, m.cols); let acc: Scalar = a[0] === undefined ? null : x.scalar(a[0]); m.data.forEach((v, i) => { acc = apply(f, [acc, v], x); out.data[i] = acc; }); return out; });
raw(G, 'BYROW(array,lambda)', 'Applies a lambda to each row', (a, x) => { const f = x.lambda(a[1]), m = x.toMatrix(a[0]); return Matrix.column(Array.from({ length: m.rows }, (_, r) => apply(f, [part(a[0], x, r, 0, r, m.cols - 1)], x))); });
raw(G, 'BYCOL(array,lambda)', 'Applies a lambda to each column', (a, x) => { const f = x.lambda(a[1]), m = x.toMatrix(a[0]); return new Matrix(1, m.cols, Array.from({ length: m.cols }, (_, c) => apply(f, [part(a[0], x, 0, c, m.rows - 1, c)], x))); });
raw(G, 'MAKEARRAY(rows,columns,lambda)', 'Array computed by a lambda', (a, x) => { const R = int(x.num(a[0])), C = int(x.num(a[1])), f = x.lambda(a[2]); if (R < 1 || C < 1 || R * C > MAX) return ERR.VALUE; const out = new Matrix(R, C); for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) out.set(i, j, apply(f, [i + 1, j + 1], x)); return out; });
raw('Information', 'ISOMITTED(argument)', 'True when a lambda argument was left out', a => a[0] === undefined);

// Pivot tables as functions, so a pivot is as incremental as any other formula.
interface Groups { keys: Scalar[][]; rows: number[][] }
function groupRows(m: Matrix, from: number): Groups {
  const by = new Map<string, number>(), g: Groups = { keys: [], rows: [] };
  for (let r = from; r < m.rows; r++) { const k = m.row(r), id = rowKey(k); let i = by.get(id); if (i === undefined) { i = g.keys.length; by.set(id, i); g.keys.push(k); g.rows.push([]); } g.rows[i].push(r); }
  const order = g.keys.map((_, i) => i).sort((p, q) => { for (let c = 0; c < m.cols; c++) { const d = compareForSort(g.keys[p][c], g.keys[q][c]); if (d) return d; } return 0; });
  return { keys: order.map(i => g.keys[i]), rows: order.map(i => g.rows[i]) };
}
const headerRows = (vals: Matrix, flag: Value, x: EvalCtx): number => (flag === undefined ? (typeof vals.data[0] === 'string' && vals.rows > 1 && typeof vals.at(1, 0) !== 'string' ? 1 : 0) : Math.min(1, int(x.num(flag)) & 1));
const gather = (m: Matrix, rows: number[], c: number): Value => (rows.length ? Matrix.column(rows.map(r => m.at(r, c))) : null);
raw(G, 'GROUPBY(row_fields,values,function,[field_headers],[total_depth],[sort_order])', 'Groups rows and aggregates them', (a, x) => {
  const keys = x.toMatrix(a[0]), vals = x.toMatrix(a[1]), f = x.lambda(a[2]);
  if (keys.rows !== vals.rows) return ERR.VALUE;
  const h = headerRows(vals, a[3], x), total = x.num(a[4], 1), ord = int(x.num(a[5], 0)), g = groupRows(keys, h);
  let body = g.keys.map((k, i) => [...k, ...Array.from({ length: vals.cols }, (_, c) => apply(f, [gather(vals, g.rows[i], c)], x))]);
  if (ord) { const c = Math.abs(ord) - 1; if (c >= keys.cols + vals.cols) return ERR.VALUE; body = body.sort((p, q) => directed(p[c], q[c], Math.sign(ord))); }
  const all = g.rows.flat().sort((p, q) => p - q);
  if (total) body.push(['Total', ...new Array<Scalar>(keys.cols - 1).fill(''), ...Array.from({ length: vals.cols }, (_, c) => apply(f, [gather(vals, all, c)], x))]);
  if (h) body.unshift([...keys.row(0), ...vals.row(0)]);
  return body.length ? Matrix.from(body) : ERR.CALC;
});
raw(G, 'PIVOTBY(row_fields,col_fields,values,function,[field_headers],[row_total],[col_total])', 'Pivot table: groups by rows and columns', (a, x) => {
  const rk = x.toMatrix(a[0]), ck = x.toMatrix(a[1]), vals = x.toMatrix(a[2]), f = x.lambda(a[3]);
  if (rk.rows !== vals.rows || ck.rows !== vals.rows) return ERR.VALUE;
  const h = headerRows(vals, a[4], x), rt = x.num(a[5], 1), ct = x.num(a[6], 1), gr = groupRows(rk, h), gc = groupRows(ck, h);
  const colOf = new Map<number, number>();
  gc.rows.forEach((rows, i) => { for (const r of rows) colOf.set(r, i); });
  const cell = (rows: number[]): Scalar => (rows.length ? apply(f, [gather(vals, rows, 0)], x) : '');
  const out: Scalar[][] = [];
  for (let k = 0; k < ck.cols; k++) out.push([...new Array<Scalar>(rk.cols).fill('').map((s, i) => (h && i === 0 && k === ck.cols - 1 ? rk.at(0, 0) : s)), ...gc.keys.map(c => c[k]), ...(ct ? [k === 0 ? 'Total' : ''] : [])]);
  gr.keys.forEach((k, i) => { const buckets: number[][] = gc.keys.map(() => []); for (const r of gr.rows[i]) buckets[colOf.get(r) as number].push(r); out.push([...k, ...buckets.map(cell), ...(ct ? [cell(gr.rows[i])] : [])]); });
  if (rt) out.push(['Total', ...new Array<Scalar>(rk.cols - 1).fill(''), ...gc.rows.map(cell), ...(ct ? [cell(gc.rows.flat().sort((p, q) => p - q))] : [])]);
  return Matrix.from(out);
});
