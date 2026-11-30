import { CellError, ERR, finite, Matrix, toNumber, type Scalar, type Value } from '../core/value.ts';
import { alias, eachNumber, eachValue, numbers, raw, type EvalCtx } from '../engine/context.ts';
import { chiRight, tTail } from './dist.ts';
import { aggregate, coerceA, conditional, evenAfter, inverse, numericMatrix, odd, perCriterion, ranges } from './math.ts';
import { normCdf } from './special.ts';

const G = 'Statistics';
const mean = (v: number[]): number => v.reduce((p, q) => p + q, 0) / v.length;
const dev2 = (v: number[]): number => { const m = mean(v); return v.reduce((p, q) => p + (q - m) ** 2, 0); };

/** Values under the "A" rule: text in ranges counts as 0 and logicals as 0 or 1. */
function numbersA(args: Value[], x: EvalCtx): number[] {
  const out: number[] = [];
  for (const a of args) eachValue(a, x, (v, direct) => { if (v instanceof CellError) throw v; const n = direct ? toNumber(v) : coerceA(v); if (n !== null) out.push(n); });
  return out;
}
raw(G, 'AVERAGEA(value1,[value2],...)', 'Mean counting text as 0 and TRUE as 1', (a, x) => { const v = numbersA(a, x); return v.length ? mean(v) : ERR.DIV0; });
raw(G, 'MAXA(value1,[value2],...)', 'Largest value counting text as 0', (a, x) => Math.max(...numbersA(a, x).concat(numbersA(a, x).length ? [] : [0])));
raw(G, 'MINA(value1,[value2],...)', 'Smallest value counting text as 0', (a, x) => Math.min(...numbersA(a, x).concat(numbersA(a, x).length ? [] : [0])));
raw(G, 'COUNT(value1,[value2],...)', 'Counts numbers', (a, x) => {
  let n = 0;
  for (const v of a) {
    if (v instanceof CellError) continue;
    eachValue(v, x, (s, direct) => { if (typeof s === 'number') n++; else if (direct && (typeof s === 'boolean' || v === undefined)) n++; else if (direct && typeof s === 'string') { try { toNumber(s); n++; } catch { /* text that is not a number */ } } });
  }
  return n;
});
raw(G, 'COUNTA(value1,[value2],...)', 'Counts non-blank values', (a, x) => { let n = 0; for (const v of a) eachValue(v, x, (s, direct) => { if (s !== null || direct) n++; }); return n; });
raw(G, 'COUNTBLANK(range)', 'Counts blank cells and empty text', (a, x) => { const r = x.area(a[0]); let n = r.rows * r.cols; x.host.each(r, v => { if (v !== '') n--; }); return n; });
raw(G, 'COUNTIF(range,criteria)', 'Counts cells that meet a criterion', (b, x) => perCriterion(b, odd, x, a => { let n = 0; conditional(a, x, null, () => { n++; }); return n; }));
raw(G, 'COUNTIFS(criteria_range1,criteria1,...)', 'Counts rows that meet every criterion', (b, x) => perCriterion(b, odd, x, a => { if (a.length % 2) return ERR.VALUE; let n = 0; conditional(a, x, null, () => { n++; }); return n; }));
const condNums = (a: Value[], x: EvalCtx, shape: Value): number[] => { const out: number[] = []; conditional(a, x, shape, v => { if (v instanceof CellError) throw v; if (typeof v === 'number') out.push(v); }); return out; };
raw(G, 'AVERAGEIF(range,criteria,[average_range])', 'Mean of cells that meet a criterion', (b, x) => perCriterion(b, i => i === 1, x, a => { const v = condNums([a[0], a[1]], x, a[2] ?? a[0]); return v.length ? mean(v) : ERR.DIV0; }));
raw(G, 'AVERAGEIFS(average_range,criteria_range1,criteria1,...)', 'Mean of cells that meet every criterion', (b, x) => perCriterion(b, evenAfter, x, a => { if (ranges(a.slice(1)).length * 2 !== a.length - 1) return ERR.VALUE; const v = condNums(a.slice(1), x, a[0]); return v.length ? mean(v) : ERR.DIV0; }));
raw(G, 'MAXIFS(max_range,criteria_range1,criteria1,...)', 'Largest value that meets every criterion', (b, x) => perCriterion(b, evenAfter, x, a => { const v = condNums(a.slice(1), x, a[0]); return v.length ? v.reduce((p, q) => Math.max(p, q)) : 0; }));
raw(G, 'MINIFS(min_range,criteria_range1,criteria1,...)', 'Smallest value that meets every criterion', (b, x) => perCriterion(b, evenAfter, x, a => { const v = condNums(a.slice(1), x, a[0]); return v.length ? v.reduce((p, q) => Math.min(p, q)) : 0; }));

const moments = (name: string, code: number, help: string): void => raw(G, `${name}(number1,[number2],...)`, help, (a, x) => aggregate(code, numbers(a, x), 0));
moments('STDEV.S', 7, 'Sample standard deviation'); moments('STDEV.P', 8, 'Population standard deviation');
moments('VAR.S', 10, 'Sample variance'); moments('VAR.P', 11, 'Population variance');
alias('STDEV', 'STDEV.S'); alias('STDEVP', 'STDEV.P'); alias('VAR', 'VAR.S'); alias('VARP', 'VAR.P');
raw(G, 'STDEVA(value1,[value2],...)', 'Sample standard deviation counting text as 0', (a, x) => aggregate(7, numbersA(a, x), 0));
raw(G, 'VARA(value1,[value2],...)', 'Sample variance counting text as 0', (a, x) => aggregate(10, numbersA(a, x), 0));
raw(G, 'DEVSQ(number1,[number2],...)', 'Sum of squared deviations', (a, x) => { const v = numbers(a, x); return v.length ? dev2(v) : ERR.NUM; });
raw(G, 'AVEDEV(number1,[number2],...)', 'Mean absolute deviation', (a, x) => { const v = numbers(a, x); if (!v.length) return ERR.NUM; const m = mean(v); return mean(v.map(p => Math.abs(p - m))); });
raw(G, 'GEOMEAN(number1,[number2],...)', 'Geometric mean', (a, x) => { const v = numbers(a, x); return !v.length || v.some(p => p <= 0) ? ERR.NUM : Math.exp(mean(v.map(Math.log))); });
raw(G, 'HARMEAN(number1,[number2],...)', 'Harmonic mean', (a, x) => { const v = numbers(a, x); return !v.length || v.some(p => p <= 0) ? ERR.NUM : v.length / v.reduce((p, q) => p + 1 / q, 0); });
raw(G, 'SKEW(number1,[number2],...)', 'Sample skewness', (a, x) => { const v = numbers(a, x), n = v.length; if (n < 3) return ERR.DIV0; const m = mean(v), s = Math.sqrt(dev2(v) / (n - 1)); return s === 0 ? ERR.DIV0 : (n / ((n - 1) * (n - 2))) * v.reduce((p, q) => p + ((q - m) / s) ** 3, 0); });
raw(G, 'SKEW.P(number1,[number2],...)', 'Population skewness', (a, x) => { const v = numbers(a, x), n = v.length; if (n < 3) return ERR.DIV0; const m = mean(v), s = Math.sqrt(dev2(v) / n); return s === 0 ? ERR.DIV0 : v.reduce((p, q) => p + ((q - m) / s) ** 3, 0) / n; });
raw(G, 'KURT(number1,[number2],...)', 'Sample excess kurtosis', (a, x) => { const v = numbers(a, x), n = v.length; if (n < 4) return ERR.DIV0; const m = mean(v), s = Math.sqrt(dev2(v) / (n - 1)); return s === 0 ? ERR.DIV0 : ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * v.reduce((p, q) => p + ((q - m) / s) ** 4, 0) - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3)); });

const sorted = (v: Value, x: EvalCtx): number[] => numbers([v], x).sort((p, q) => p - q);
raw(G, 'LARGE(array,k)', 'K-th largest value', (a, x) => { const s = sorted(a[0], x), ks = x.toMatrix(a[1]); return mapM(ks, k => { const i = Math.ceil(k); return i < 1 || i > s.length ? ERR.NUM : s[s.length - i]; }); });
raw(G, 'SMALL(array,k)', 'K-th smallest value', (a, x) => { const s = sorted(a[0], x), ks = x.toMatrix(a[1]); return mapM(ks, k => { const i = Math.ceil(k); return i < 1 || i > s.length ? ERR.NUM : s[i - 1]; }); });
function mapM(m: Matrix, f: (n: number) => Scalar): Value { if (m.data.length === 1) return f(toNumber(m.data[0])); return new Matrix(m.rows, m.cols, m.data.map(v => f(toNumber(v)))); }
const inc = (s: number[], p: number): Scalar => { if (!s.length || p < 0 || p > 1) return ERR.NUM; const h = p * (s.length - 1), i = Math.floor(h); return i + 1 < s.length ? s[i] + (h - i) * (s[i + 1] - s[i]) : s[i]; };
const exc = (s: number[], p: number): Scalar => { const h = p * (s.length + 1) - 1; if (h < 0 || h > s.length - 1 || p <= 0 || p >= 1) return ERR.NUM; const i = Math.floor(h); return i + 1 < s.length ? s[i] + (h - i) * (s[i + 1] - s[i]) : s[i]; };
raw(G, 'PERCENTILE.INC(array,k)', 'Percentile, endpoints included', (a, x) => { const s = sorted(a[0], x); return mapM(x.toMatrix(a[1]), k => inc(s, k)); });
raw(G, 'PERCENTILE.EXC(array,k)', 'Percentile, endpoints excluded', (a, x) => { const s = sorted(a[0], x); return mapM(x.toMatrix(a[1]), k => exc(s, k)); });
raw(G, 'QUARTILE.INC(array,quart)', 'Quartile, endpoints included', (a, x) => { const q = Math.trunc(x.num(a[1])); return q < 0 || q > 4 ? ERR.NUM : inc(sorted(a[0], x), q / 4); });
raw(G, 'QUARTILE.EXC(array,quart)', 'Quartile, endpoints excluded', (a, x) => { const q = Math.trunc(x.num(a[1])); return q < 1 || q > 3 ? ERR.NUM : exc(sorted(a[0], x), q / 4); });
alias('PERCENTILE', 'PERCENTILE.INC'); alias('QUARTILE', 'QUARTILE.INC');
raw(G, 'PERCENTRANK.INC(array,x,[significance])', 'Rank of a value as a fraction of the data', (a, x) => {
  const s = sorted(a[0], x), v = x.num(a[1]), d = 10 ** Math.trunc(x.num(a[2], 3));
  if (!s.length) return ERR.NUM;
  if (v < s[0] || v > s[s.length - 1]) return ERR.NA;
  if (s.length === 1) return 1;
  const i = s.findLastIndex(p => p <= v), lo = s.indexOf(s[i]);
  const base = s[i] === v ? lo : i + (v - s[i]) / (s[i + 1] - s[i]);
  return Math.floor((base / (s.length - 1)) * d + 1e-9) / d;
});
alias('PERCENTRANK', 'PERCENTRANK.INC');
const rankOf = (a: Value[], x: EvalCtx, avg: boolean): Scalar => {
  const v = x.num(a[0]), s = numbers([a[1]], x), asc = x.num(a[2], 0) !== 0;
  const ties = s.filter(p => p === v).length;
  if (!ties) return ERR.NA;
  return 1 + s.filter(p => (asc ? p < v : p > v)).length + (avg ? (ties - 1) / 2 : 0);
};
raw(G, 'RANK.EQ(number,ref,[order])', 'Rank; ties share the best rank', (a, x) => rankOf(a, x, false));
raw(G, 'RANK.AVG(number,ref,[order])', 'Rank; ties share the mean rank', (a, x) => rankOf(a, x, true));
alias('RANK', 'RANK.EQ');
const modes = (v: number[]): number[] => {
  const n = new Map<number, number>();
  for (const p of v) n.set(p, (n.get(p) ?? 0) + 1);
  const top = Math.max(0, ...n.values());
  return top < 2 ? [] : [...n].filter(e => e[1] === top).map(e => e[0]);
};
raw(G, 'MODE.SNGL(number1,[number2],...)', 'Most frequent number', (a, x) => modes(numbers(a, x))[0] ?? ERR.NA);
raw(G, 'MODE.MULT(number1,[number2],...)', 'All most frequent numbers', (a, x) => { const m = modes(numbers(a, x)); return m.length ? Matrix.column(m) : ERR.NA; });
alias('MODE', 'MODE.SNGL');
raw(G, 'TRIMMEAN(array,percent)', 'Mean without the outer tails', (a, x) => { const s = sorted(a[0], x), p = x.num(a[1]); if (p < 0 || p >= 1 || !s.length) return ERR.NUM; const k = Math.floor((s.length * p) / 2 + 1e-12); return mean(s.slice(k, s.length - k)); });
raw(G, 'FREQUENCY(data_array,bins_array)', 'Counts per bin, spilled as a column', (a, x) => {
  const d = numbers([a[0]], x), bins = numbers([a[1]], x), order = bins.map((b, i) => [b, i]).sort((p, q) => p[0] - q[0]);
  const out = new Array<number>(bins.length + 1).fill(0);
  for (const v of d) { const k = order.find(o => v <= o[0]); out[k ? k[1] : bins.length]++; }
  return Matrix.column(out);
});

function pairs(a: Value, b: Value, x: EvalCtx): [number[], number[]] {
  const p = x.toMatrix(a), q = x.toMatrix(b);
  if (p.data.length !== q.data.length) throw ERR.NA;
  const xs: number[] = [], ys: number[] = [];
  p.data.forEach((v, i) => { const w = q.data[i]; if (v instanceof CellError) throw v; if (w instanceof CellError) throw w; if (typeof v === 'number' && typeof w === 'number') { xs.push(v); ys.push(w); } });
  return [xs, ys];
}
interface Fit { n: number; mx: number; my: number; sxx: number; syy: number; sxy: number }
function fit(xs: number[], ys: number[]): Fit {
  const n = xs.length;
  if (n === 0) throw ERR.DIV0;
  const mx = mean(xs), my = mean(ys);
  let sxx = 0, syy = 0, sxy = 0;
  xs.forEach((v, i) => { sxx += (v - mx) ** 2; syy += (ys[i] - my) ** 2; sxy += (v - mx) * (ys[i] - my); });
  return { n, mx, my, sxx, syy, sxy };
}
const twoVar = (name: string, sig: string, help: string, f: (k: Fit) => number): void => raw(G, `${name}(${sig})`, help, (a, x) => { const [p, q] = pairs(a[0], a[1], x); const v = f(fit(p, q)); return Number.isFinite(v) ? v : ERR.DIV0; });
twoVar('CORREL', 'array1,array2', 'Correlation coefficient', k => k.sxy / Math.sqrt(k.sxx * k.syy));
alias('PEARSON', 'CORREL');
twoVar('RSQ', 'known_ys,known_xs', 'Squared correlation', k => k.sxy ** 2 / (k.sxx * k.syy));
twoVar('COVARIANCE.P', 'array1,array2', 'Population covariance', k => k.sxy / k.n);
twoVar('COVARIANCE.S', 'array1,array2', 'Sample covariance', k => k.sxy / (k.n - 1));
alias('COVAR', 'COVARIANCE.P');
twoVar('SLOPE', 'known_ys,known_xs', 'Slope of the regression line', k => k.sxy / k.syy);
twoVar('INTERCEPT', 'known_ys,known_xs', 'Intercept of the regression line', k => k.mx - (k.sxy / k.syy) * k.my);
twoVar('STEYX', 'known_ys,known_xs', 'Standard error of the regression', k => (k.n < 3 ? NaN : Math.sqrt((k.sxx - k.sxy ** 2 / k.syy) / (k.n - 2))));
raw(G, 'FORECAST.LINEAR(x,known_ys,known_xs)', 'Predicts a value on the regression line', (a, x) => { const v = x.num(a[0]), [y, xs] = pairs(a[1], a[2], x), k = fit(xs, y); return k.sxx === 0 ? ERR.DIV0 : k.my + (k.sxy / k.sxx) * (v - k.mx); });
alias('FORECAST', 'FORECAST.LINEAR');

/** Least squares by normal equations on centred columns; coefficients are ordered like the design columns. */
function regress(ys: number[], cols: number[][], intercept: boolean): { b: number[]; b0: number; inv: number[][]; sse: number; sst: number; means: number[] } {
  const n = ys.length, means = cols.map(c => (intercept ? mean(c) : 0)), my = intercept ? mean(ys) : 0;
  const xtx = cols.map((p, i) => cols.map((q, j) => p.reduce((s, v, k) => s + (v - means[i]) * (q[k] - means[j]), 0)));
  const inv = inverse(xtx);
  if (!inv) throw ERR.NUM;
  const xty = cols.map((p, i) => p.reduce((s, v, k) => s + (v - means[i]) * (ys[k] - my), 0));
  const b = inv.map(r => r.reduce((s, v, j) => s + v * xty[j], 0));
  const b0 = intercept ? my - b.reduce((s, v, i) => s + v * means[i], 0) : 0;
  let sse = 0, sst = 0;
  for (let k = 0; k < n; k++) { const e = ys[k] - b0 - b.reduce((s, v, i) => s + v * cols[i][k], 0); sse += e * e; sst += (ys[k] - my) ** 2; }
  return { b, b0, inv, sse, sst, means };
}
function design(a: Value[], x: EvalCtx): { ys: number[]; cols: number[][]; vertical: boolean } {
  const ym = numericMatrix(a[0], x), ys = ym.flat(), vertical = ym[0].length === 1;
  if (a[1] === undefined) return { ys, cols: [ys.map((_, i) => i + 1)], vertical };
  const xm = numericMatrix(a[1], x);
  if (xm.length * xm[0].length === ys.length) return { ys, cols: [xm.flat()], vertical };
  const cols = vertical ? xm[0].map((_, j) => xm.map(r => r[j])) : xm;
  if (cols.some(c => c.length !== ys.length)) throw ERR.REF;
  return { ys, cols, vertical };
}
raw(G, 'LINEST(known_ys,[known_xs],[const],[stats])', 'Least-squares coefficients, last variable first', (a, x) => {
  const { ys, cols } = design(a, x), c = x.bool(a[2], true);
  const r = regress(ys, cols, c), k = cols.length, coef = [...r.b].reverse().concat(r.b0);
  if (!x.bool(a[3], false)) return new Matrix(1, k + 1, coef);
  const df = ys.length - k - (c ? 1 : 0), s2 = r.sse / df;
  const se = r.inv.map((row, i) => Math.sqrt(row[i] * s2)).reverse();
  const q = r.means.reduce((s, m, i) => s + m * r.means.reduce((t, w, j) => t + r.inv[i][j] * w, 0), 0);
  const se0: Scalar = c ? Math.sqrt(s2 * (1 / ys.length + q)) : ERR.NA;
  const ssr = r.sst - r.sse, pad = (v: Scalar[]): Scalar[] => v.concat(new Array<Scalar>(Math.max(0, k + 1 - v.length)).fill(ERR.NA)).slice(0, k + 1);
  return Matrix.from([coef, [...se, se0], pad([ssr / r.sst, Math.sqrt(s2)]), pad([ssr / k / s2, df]), pad([ssr, r.sse])]);
});
raw(G, 'TREND(known_ys,[known_xs],[new_xs],[const])', 'Values on the least-squares fit', (a, x) => {
  const { ys, cols, vertical } = design(a, x), r = regress(ys, cols, x.bool(a[3], true));
  const nx = a[2] === undefined ? null : numericMatrix(a[2], x);
  if (cols.length === 1) { const m = nx ?? (vertical ? cols[0].map(v => [v]) : [cols[0]]); return Matrix.from(m.map(row => row.map(v => r.b0 + r.b[0] * v))); }
  const rows = nx ? (vertical ? nx : nx[0].map((_, j) => nx.map(q => q[j]))) : ys.map((_, i) => cols.map(c => c[i]));
  const out = rows.map(row => r.b0 + row.reduce((s, v, i) => s + v * r.b[i], 0));
  return vertical ? Matrix.column(out) : new Matrix(1, out.length, out);
});
raw(G, 'PROB(x_range,prob_range,lower,[upper])', 'Probability that values fall between limits', (a, x) => { const [v, p] = pairs(a[0], a[1], x), lo = x.num(a[2]), hi = x.num(a[3], lo); if (p.some(q => q <= 0 || q > 1) || Math.abs(p.reduce((s, q) => s + q, 0) - 1) > 1e-9) return ERR.NUM; return v.reduce((s, w, i) => (w >= lo && w <= hi ? s + p[i] : s), 0); });
raw(G, 'CHISQ.TEST(actual_range,expected_range)', 'Chi-squared test p-value', (a, x) => {
  const o = numericMatrix(a[0], x), e = numericMatrix(a[1], x), r = o.length, c = o[0].length;
  if (e.length !== r || e[0].length !== c || r * c < 2) return ERR.NA;
  let s = 0;
  o.forEach((row, i) => row.forEach((v, j) => { s += (v - e[i][j]) ** 2 / e[i][j]; }));
  return chiRight(s, r === 1 ? c - 1 : c === 1 ? r - 1 : (r - 1) * (c - 1));
});
raw(G, 'T.TEST(array1,array2,tails,type)', 'Student t-test p-value: type 1 paired, 2 equal variance, 3 unequal variance', (a, x) => {
  const tails = Math.trunc(x.num(a[2])), type = Math.trunc(x.num(a[3]));
  if ((tails !== 1 && tails !== 2) || type < 1 || type > 3) return ERR.NUM;
  let t: number, df: number;
  if (type === 1) {
    const [p, q] = pairs(a[0], a[1], x), d = p.map((v, i) => v - q[i]);
    if (d.length < 2) return ERR.DIV0;
    df = d.length - 1;
    t = mean(d) / Math.sqrt(dev2(d) / df / d.length);
  } else {
    const p = numbers([a[0]], x), q = numbers([a[1]], x), n = p.length, m = q.length;
    if (n < 2 || m < 2) return ERR.DIV0;
    const vp = dev2(p) / (n - 1), vq = dev2(q) / (m - 1);
    if (type === 2) { df = n + m - 2; t = (mean(p) - mean(q)) / Math.sqrt(((dev2(p) + dev2(q)) / df) * (1 / n + 1 / m)); }
    else { const u = vp / n, w = vq / m; df = (u + w) ** 2 / (u * u / (n - 1) + w * w / (m - 1)); t = (mean(p) - mean(q)) / Math.sqrt(u + w); }
  }
  return finite(tTail(Math.abs(t), df) * tails);
});
raw(G, 'Z.TEST(array,x,[sigma])', 'One-tailed z-test p-value', (a, x) => { const v = numbers([a[0]], x), m = x.num(a[1]), s = a[2] === undefined ? Math.sqrt(dev2(v) / (v.length - 1)) : x.num(a[2]); return finite(1 - normCdf((mean(v) - m) / (s / Math.sqrt(v.length)))); });
raw(G, 'ENTROPY(number1,[number2],...)', 'Shannon entropy in bits of a set of non-negative weights', (a, x) => { const v: number[] = []; eachNumber(a, x, n => { if (n < 0) throw ERR.NUM; v.push(n); }); const s = v.reduce((p, q) => p + q, 0); return s ? v.reduce((h, p) => (p > 0 ? h - (p / s) * Math.log2(p / s) : h), 0) + 0 : ERR.DIV0; });
