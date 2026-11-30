import { roundTo, roundUpTo, truncTo } from '../core/decimal.ts';
import { Area, CellError, ERR, finite, Matrix, toNumber, type Scalar, type Value } from '../core/value.ts';
import { alias, eachNumber, element, fn, numbers, raw, type EvalCtx } from '../engine/context.ts';
import { power } from '../engine/ops.ts';
import { criterion } from './criteria.ts';
import { gcd, erf, erfc, gamma, lgamma } from './special.ts';

const G = 'Math';
const one = (name: string, help: string, f: (x: number) => number): void => fn(G, `${name}(number)`, 'n', help, x => finite(f(x)));

one('ABS', 'Absolute value', Math.abs);
one('ACOS', 'Arccosine', Math.acos); one('ACOSH', 'Inverse hyperbolic cosine', Math.acosh);
one('ASIN', 'Arcsine', Math.asin); one('ASINH', 'Inverse hyperbolic sine', Math.asinh);
one('ATAN', 'Arctangent', Math.atan); one('ATANH', 'Inverse hyperbolic tangent', Math.atanh);
one('ACOT', 'Arccotangent, from 0 to pi', x => Math.PI / 2 - Math.atan(x));
one('COS', 'Cosine', Math.cos); one('COSH', 'Hyperbolic cosine', Math.cosh);
one('SIN', 'Sine', Math.sin); one('SINH', 'Hyperbolic sine', Math.sinh);
one('TAN', 'Tangent', Math.tan); one('TANH', 'Hyperbolic tangent', Math.tanh);
const inv = (name: string, help: string, f: (x: number) => number): void => fn(G, `${name}(number)`, 'n', help, x => (f(x) === 0 ? ERR.DIV0 : finite(1 / f(x))));
inv('SEC', 'Secant', Math.cos); inv('CSC', 'Cosecant', Math.sin); inv('COT', 'Cotangent', Math.tan);
inv('SECH', 'Hyperbolic secant', Math.cosh); inv('CSCH', 'Hyperbolic cosecant', Math.sinh); inv('COTH', 'Hyperbolic cotangent', Math.tanh);
fn(G, 'ATAN2(x_num,y_num)', 'nn', 'Angle of the point (x, y)', (x, y) => (x === 0 && y === 0 ? ERR.DIV0 : Math.atan2(y, x)));
one('DEGREES', 'Radians to degrees', x => x * (180 / Math.PI)); one('RADIANS', 'Degrees to radians', x => x * (Math.PI / 180));
one('EXP', 'e raised to a power', Math.exp);
one('LN', 'Natural logarithm', x => (x > 0 ? Math.log(x) : NaN));
one('LOG10', 'Base-10 logarithm', x => (x > 0 ? Math.log10(x) : NaN));
fn(G, 'LOG(number,[base])', 'nn?', 'Logarithm, base 10 by default', (x, b = 10) => {
  if (x <= 0 || b <= 0) return ERR.NUM;
  if (b === 1) return ERR.DIV0;
  return finite(b === 10 ? Math.log10(x) : b === 2 ? Math.log2(x) : Math.log(x) / Math.log(b));
});
one('SQRT', 'Square root', Math.sqrt); one('SQRTPI', 'Square root of number times pi', x => Math.sqrt(x * Math.PI));
one('SIGN', 'Sign of a number', Math.sign); one('INT', 'Rounds down to an integer', Math.floor);
fn(G, 'POWER(number,power)', 'nn', 'Raises a number to a power', power);
fn(G, 'PI()', '', 'The constant pi', () => Math.PI);
fn(G, 'MOD(number,divisor)', 'nn', 'Remainder with the sign of the divisor', (n, d) => (d === 0 ? ERR.DIV0 : finite(n - d * Math.floor(n / d))));
fn(G, 'QUOTIENT(numerator,denominator)', 'nn', 'Integer part of a division', (n, d) => (d === 0 ? ERR.DIV0 : Math.trunc(n / d) + 0));
fn(G, 'ROUND(number,num_digits)', 'nn', 'Rounds half away from zero on the decimal reading', (x, d) => roundTo(x, d));
fn(G, 'ROUNDUP(number,num_digits)', 'nn', 'Rounds away from zero', (x, d) => roundUpTo(x, d));
fn(G, 'ROUNDDOWN(number,num_digits)', 'nn', 'Rounds toward zero', (x, d) => truncTo(x, d));
fn(G, 'TRUNC(number,[num_digits])', 'nn?', 'Truncates toward zero', (x, d = 0) => truncTo(x, d));
const steps = (x: number, s: number, f: (q: number) => number): number => { const q = x / s, r = Math.round(q); return roundTo((Math.abs(q - r) < 1e-12 * Math.max(1, Math.abs(q)) ? r : f(q)) * s, 14 - Math.floor(Math.log10(Math.abs(x) || 1))); };
fn(G, 'CEILING(number,significance)', 'nn', 'Rounds up to a multiple', (x, s) => (x === 0 || s === 0 ? 0 : x > 0 && s < 0 ? ERR.NUM : steps(x, s, Math.ceil)));
fn(G, 'FLOOR(number,significance)', 'nn', 'Rounds down to a multiple', (x, s) => (x === 0 ? 0 : s === 0 ? ERR.DIV0 : x > 0 && s < 0 ? ERR.NUM : steps(x, s, Math.floor)));
fn(G, 'CEILING.MATH(number,[significance],[mode])', 'nn?n?', 'Rounds up to a multiple; mode 1 rounds negatives away from zero', (x, s = 1, m = 0) => (x === 0 || s === 0 ? 0 : steps(x, Math.abs(s), x < 0 && m !== 0 ? Math.floor : Math.ceil)));
fn(G, 'FLOOR.MATH(number,[significance],[mode])', 'nn?n?', 'Rounds down to a multiple; mode 1 rounds negatives toward zero', (x, s = 1, m = 0) => (x === 0 || s === 0 ? 0 : steps(x, Math.abs(s), x < 0 && m !== 0 ? Math.ceil : Math.floor)));
fn(G, 'MROUND(number,multiple)', 'nn', 'Rounds to the nearest multiple', (x, m) => (x * m < 0 ? ERR.NUM : m === 0 ? 0 : steps(x, m, q => Math.round(q))));
one('EVEN', 'Rounds away from zero to an even integer', x => Math.sign(x) * Math.ceil(Math.abs(x) / 2) * 2);
one('ODD', 'Rounds away from zero to an odd integer', x => (x === 0 ? 1 : Math.sign(x) * (Math.ceil((Math.abs(x) + 1) / 2) * 2 - 1)));
const factorial = (n: number): number => { let p = 1; for (let i = 2; i <= n; i++) p *= i; return p; };
one('FACT', 'Factorial', x => (x < 0 ? NaN : factorial(Math.trunc(x))));
one('FACTDOUBLE', 'Double factorial', x => { let n = Math.trunc(x), p = 1; if (n < -1) return NaN; for (; n > 1; n -= 2) p *= n; return p; });
export function combin(n: number, k: number): number { let p = 1; const m = Math.min(k, n - k); for (let i = 1; i <= m; i++) p = Math.round(p * (n - m + i) / i * 1e6) / 1e6; return p < 1e15 ? Math.round(p) : p; }
fn(G, 'COMBIN(number,number_chosen)', 'nn', 'Combinations', (n, k) => { n = Math.trunc(n); k = Math.trunc(k); return n < 0 || k < 0 || k > n ? ERR.NUM : finite(combin(n, k)); });
fn(G, 'COMBINA(number,number_chosen)', 'nn', 'Combinations with repetition', (n, k) => { n = Math.trunc(n); k = Math.trunc(k); return n < 0 || k < 0 || (n === 0 && k > 0) ? ERR.NUM : n === 0 ? 1 : finite(combin(n + k - 1, k)); });
fn(G, 'PERMUT(number,number_chosen)', 'nn', 'Permutations', (n, k) => { n = Math.trunc(n); k = Math.trunc(k); if (n < 0 || k < 0 || k > n) return ERR.NUM; let p = 1; for (let i = 0; i < k; i++) p *= n - i; return finite(p); });
fn(G, 'PERMUTATIONA(number,number_chosen)', 'nn', 'Permutations with repetition', (n, k) => (n < 0 || k < 0 ? ERR.NUM : finite(Math.trunc(n) ** Math.trunc(k))));
raw(G, 'MULTINOMIAL(number1,[number2],...)', 'Ratio of the factorial of a sum to the product of factorials', (a, x) => { let s = 0, p = 1; eachNumber(a, x, n => { n = Math.trunc(n); if (n < 0) throw ERR.NUM; s += n; p *= combin(s, n); }); return finite(p); });
raw(G, 'GCD(number1,[number2],...)', 'Greatest common divisor', (a, x) => { let g = 0; eachNumber(a, x, n => { if (n < 0) throw ERR.NUM; g = gcd(g, Math.trunc(n)); }); return g; });
raw(G, 'LCM(number1,[number2],...)', 'Least common multiple', (a, x) => { let l = 1; eachNumber(a, x, n => { n = Math.trunc(n); if (n < 0) throw ERR.NUM; l = n === 0 || l === 0 ? 0 : l / gcd(l, n) * n; }); return finite(l); });
one('ERFC', 'Complementary error function', erfc);
fn(G, 'ERF(lower_limit,[upper_limit])', 'nn?', 'Error function between limits', (a, b) => (b === undefined ? erf(a) : erf(b) - erf(a)));
one('GAMMA', 'Gamma function', x => (x <= 0 && Number.isInteger(x) ? NaN : gamma(x)));
one('GAMMALN', 'Natural log of the gamma function', x => (x > 0 ? lgamma(x) : NaN));
fn(G, 'DELTA(number1,[number2])', 'nn?', '1 when equal, else 0', (a, b = 0) => (a === b ? 1 : 0));
fn(G, 'GESTEP(number,[step])', 'nn?', '1 when number is at least step', (a, b = 0) => (a >= b ? 1 : 0));

raw(G, 'SUM(number1,[number2],...)', 'Adds numbers', (a, x) => { let s = 0; eachNumber(a, x, n => { s += n; }); return finite(s); });
raw(G, 'PRODUCT(number1,[number2],...)', 'Multiplies numbers', (a, x) => { let p = 1, any = false; eachNumber(a, x, n => { p *= n; any = true; }); return any ? finite(p) : 0; });
raw(G, 'SUMSQ(number1,[number2],...)', 'Sum of squares', (a, x) => { let s = 0; eachNumber(a, x, n => { s += n * n; }); return finite(s); });

raw(G, 'SUMPRODUCT(array1,[array2],...)', 'Sum of products of corresponding entries', (a, x) => {
  const ms = a.map(v => x.toMatrix(v));
  if (ms.some(m => m.rows !== ms[0].rows || m.cols !== ms[0].cols)) return ERR.VALUE;
  let s = 0;
  for (let i = 0; i < ms[0].data.length; i++) {
    let p = 1;
    for (const m of ms) { const v = m.data[i]; if (v instanceof CellError) return v; p *= typeof v === 'number' ? v : 0; }
    s += p;
  }
  return finite(s);
});
const pairwise = (name: string, help: string, f: (p: number, q: number) => number): void => raw(G, `${name}(array_x,array_y)`, help, (a, x) => {
  const p = x.toMatrix(a[0]), q = x.toMatrix(a[1]);
  if (p.data.length !== q.data.length) return ERR.NA;
  let s = 0;
  p.data.forEach((v, i) => { const w = q.data[i]; if (v instanceof CellError) throw v; if (w instanceof CellError) throw w; if (typeof v === 'number' && typeof w === 'number') s += f(v, w); });
  return finite(s);
});
pairwise('SUMX2MY2', 'Sum of x^2 - y^2', (p, q) => p * p - q * q);
pairwise('SUMX2PY2', 'Sum of x^2 + y^2', (p, q) => p * p + q * q);
pairwise('SUMXMY2', 'Sum of (x - y)^2', (p, q) => (p - q) ** 2);
raw(G, 'SERIESSUM(x,n,m,coefficients)', 'Power series sum', (a, x) => { const b = x.num(a[0]), n = x.num(a[1]), m = x.num(a[2]); let s = 0, i = 0; eachNumber([a[3]], x, c => { s += c * b ** (n + m * i++); }); return finite(s); });

/** Rows and columns visited by a conditional aggregate, clipped to the used part of the sheet. */
export function conditional(pairs: Value[], x: EvalCtx, shape: Value | null, f: (v: Scalar) => void): void {
  const ms: { m: Matrix; t: (v: Scalar) => boolean }[] = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) ms.push({ m: x.toMatrix(pairs[i]), t: criterion(x.scalar(pairs[i + 1])) });
  const first = ms[0].m;
  let target = first;
  if (shape !== null) {
    const p0 = pairs[0];
    if (shape instanceof Area && p0 instanceof Area && (shape.rows !== p0.rows || shape.cols !== p0.cols)) {
      target = x.toMatrix(new Area(shape.sheet, shape.r1, shape.c1, shape.r1 + p0.rows - 1, shape.c1 + p0.cols - 1));
    } else target = x.toMatrix(shape);
  }
  const rows = Math.max(...ms.map(k => k.m.rows), target.rows), cols = first.cols;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let ok = true;
      for (const k of ms) if (!k.t(k.m.at(r, c))) { ok = false; break; }
      if (ok) f(target.at(r, c));
    }
  }
}
/** Array criteria, as in COUNTIF(A1:A9,D1#), give one result per element. */
export function perCriterion(a: Value[], at: (i: number) => boolean, x: EvalCtx, f: (a: Value[]) => Value): Value {
  const ds = a.map((v, i) => (at(i) && v instanceof Object && !(v instanceof CellError) ? x.deref(v) : v));
  const ms = ds.filter((d, i): d is Matrix => at(i) && d instanceof Matrix);
  if (!ms.length) return f(a);
  const R = Math.max(...ms.map(m => m.rows)), C = Math.max(...ms.map(m => m.cols)), out = new Matrix(R, C);
  for (let r = 0; r < R; r++) {
    for (let c = 0; c < C; c++) {
      try { out.set(r, c, x.scalar(f(ds.map((d, i) => (at(i) && d instanceof Matrix ? element(d, r, c) : a[i]))))); } catch (e) { if (!(e instanceof CellError)) throw e; out.set(r, c, e); }
    }
  }
  return out;
}
export const odd = (i: number): boolean => i % 2 === 1;
export const evenAfter = (i: number): boolean => i > 0 && i % 2 === 0;
function checkShapes(areas: Value[]): void {
  const dims = areas.map(a => (a instanceof Area ? [a.rows, a.cols] : a instanceof Matrix ? [a.rows, a.cols] : [1, 1]));
  if (dims.some(d => d[0] !== dims[0][0] || d[1] !== dims[0][1])) throw ERR.VALUE;
}
export const ranges = (a: Value[]): Value[] => a.filter((_, i) => i % 2 === 0);
const sumOf = (v: Scalar): number => { if (v instanceof CellError) throw v; return typeof v === 'number' ? v : 0; };
raw(G, 'SUMIF(range,criteria,[sum_range])', 'Sum of cells that meet a criterion', (b, x) => perCriterion(b, i => i === 1, x, a => { let s = 0; conditional([a[0], a[1]], x, a[2] ?? null, v => { s += sumOf(v); }); return finite(s); }));
raw(G, 'SUMIFS(sum_range,criteria_range1,criteria1,...)', 'Sum of cells that meet every criterion', (b, x) => perCriterion(b, evenAfter, x, a => { const p = a.slice(1); if (p.length % 2) return ERR.VALUE; checkShapes([a[0], ...ranges(p)]); let s = 0; conditional(p, x, a[0], v => { s += sumOf(v); }); return finite(s); }));

export function aggregate(code: number, vals: number[], nonBlank: number): Scalar {
  const n = vals.length, sum = vals.reduce((p, q) => p + q, 0);
  const dev = (): number => { const m = sum / n; return vals.reduce((p, q) => p + (q - m) ** 2, 0); };
  switch (code) {
    case 1: return n ? sum / n : ERR.DIV0;
    case 2: return n;
    case 3: return nonBlank;
    case 4: return n ? vals.reduce((p, q) => Math.max(p, q)) : 0;
    case 5: return n ? vals.reduce((p, q) => Math.min(p, q)) : 0;
    case 6: return n ? finite(vals.reduce((p, q) => p * q, 1)) : 0;
    case 7: return n > 1 ? Math.sqrt(dev() / (n - 1)) : ERR.DIV0;
    case 8: return n ? Math.sqrt(dev() / n) : ERR.DIV0;
    case 9: return finite(sum);
    case 10: return n > 1 ? dev() / (n - 1) : ERR.DIV0;
    case 11: return n ? dev() / n : ERR.DIV0;
    case 12: { if (!n) return ERR.NUM; const s = vals.slice().sort((p, q) => p - q); return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
    default: return ERR.VALUE;
  }
}
function visible(areas: Value[], x: EvalCtx, skipHidden: boolean, skipErrors: boolean): { vals: number[]; nonBlank: number } {
  const vals: number[] = [];
  let nonBlank = 0;
  for (const v of areas) {
    const a = x.area(v);
    x.host.each(a, (s, r, c) => {
      if ((skipHidden && x.host.rowHidden(a.sheet, r)) || x.host.isSubtotal(a.sheet, r, c)) return;
      if (s instanceof CellError) { if (skipErrors) return; throw s; }
      nonBlank++;
      if (typeof s === 'number') vals.push(s);
    });
  }
  return { vals, nonBlank };
}
raw(G, 'SUBTOTAL(function_num,ref1,[ref2],...)', 'Aggregate that skips filtered rows and other subtotals', (a, x) => {
  const code = Math.trunc(x.num(a[0]));
  const c = code > 100 ? code - 100 : code;
  if (c < 1 || c > 11) return ERR.VALUE;
  const { vals, nonBlank } = visible(a.slice(1), x, true, false);
  return aggregate(c, vals, nonBlank);
});
raw(G, 'AGGREGATE(function_num,options,ref1,...)', 'Aggregate with options to skip hidden rows (1, 3, 5, 7) and errors (2, 3, 6, 7)', (a, x) => {
  const code = Math.trunc(x.num(a[0])), opt = Math.trunc(x.num(a[1]));
  if (code < 1 || code > 12 || opt < 0 || opt > 7) return ERR.VALUE;
  const { vals, nonBlank } = visible(a.slice(2), x, opt % 2 === 1, opt === 2 || opt === 3 || opt >= 6);
  return aggregate(code, vals, nonBlank);
});

raw(G, 'RAND()', 'Random number in [0, 1)', (_, x) => x.host.random(), { volatile: true });
raw(G, 'RANDBETWEEN(bottom,top)', 'Random integer between two numbers', (a, x) => { const lo = Math.ceil(x.num(a[0])), hi = Math.floor(x.num(a[1])); return hi < lo ? ERR.NUM : lo + Math.floor(x.host.random() * (hi - lo + 1)); }, { volatile: true });
raw(G, 'RANDARRAY([rows],[columns],[min],[max],[whole_number])', 'Array of random numbers', (a, x) => {
  const rows = Math.trunc(x.num(a[0], 1)), cols = Math.trunc(x.num(a[1], 1)), lo = x.num(a[2], 0), hi = x.num(a[3], 1), whole = x.bool(a[4], false);
  if (rows < 1 || cols < 1 || rows * cols > 1e6) return ERR.VALUE;
  if (hi < lo) return ERR.VALUE;
  const m = new Matrix(rows, cols);
  for (let i = 0; i < m.data.length; i++) m.data[i] = whole ? Math.floor(lo + x.host.random() * (hi - lo + 1)) : lo + x.host.random() * (hi - lo);
  return m;
}, { volatile: true });

const ROMAN: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
fn(G, 'ROMAN(number)', 'n', 'Roman numeral (classic form)', n => { n = Math.trunc(n); if (n < 0 || n > 3999) return ERR.VALUE; let s = ''; for (const [v, t] of ROMAN) while (n >= v) { s += t; n -= v; } return s; });
fn(G, 'ARABIC(text)', 's', 'Number from a Roman numeral', t => { let s = t.trim().toUpperCase(), n = 0, sign = 1; if (s.startsWith('-')) { sign = -1; s = s.slice(1); } if (!/^[IVXLCDM]*$/.test(s)) return ERR.VALUE; const val: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }; for (let i = 0; i < s.length; i++) { const v = val[s[i]]; n += i + 1 < s.length && val[s[i + 1]] > v ? -v : v; } return sign * n + 0; });
fn(G, 'BASE(number,radix,[min_length])', 'nnn?', 'Number as text in a base from 2 to 36', (n, b, w = 0) => { n = Math.trunc(n); b = Math.trunc(b); return n < 0 || n >= 2 ** 53 || b < 2 || b > 36 || w < 0 || w > 255 ? ERR.NUM : n.toString(b).toUpperCase().padStart(Math.trunc(w), '0'); });
fn(G, 'DECIMAL(text,radix)', 'sn', 'Number from text in a base from 2 to 36', (t, b) => { b = Math.trunc(b); if (b < 2 || b > 36) return ERR.NUM; let n = 0; for (const ch of t.trim().toLowerCase()) { const d = parseInt(ch, 36); if (!(d < b)) return ERR.NUM; n = n * b + d; } return finite(n); });

const bits = (n: number): bigint => { if (n < 0 || n >= 2 ** 48 || !Number.isInteger(n)) throw ERR.NUM; return BigInt(n); };
fn(G, 'BITAND(number1,number2)', 'nn', 'Bitwise and', (a, b) => Number(bits(a) & bits(b)));
fn(G, 'BITOR(number1,number2)', 'nn', 'Bitwise or', (a, b) => Number(bits(a) | bits(b)));
fn(G, 'BITXOR(number1,number2)', 'nn', 'Bitwise exclusive or', (a, b) => Number(bits(a) ^ bits(b)));
const shift = (n: number, k: number): Scalar => { k = Math.trunc(k); if (Math.abs(k) > 53) return ERR.NUM; const v = k >= 0 ? bits(n) << BigInt(k) : bits(n) >> BigInt(-k); return v >= 1n << 48n ? ERR.NUM : Number(v); };
fn(G, 'BITLSHIFT(number,shift_amount)', 'nn', 'Shifts bits left', shift);
fn(G, 'BITRSHIFT(number,shift_amount)', 'nn', 'Shifts bits right', (n, k) => shift(n, -k));

const BASES: [string, number, number][] = [['BIN', 2, 10], ['OCT', 8, 30], ['HEX', 16, 40]];
const fromBase = (s: string, base: number, width: number): number => {
  const t = s.trim();
  if (t.length > 10 || (t !== '' && !new RegExp(base === 2 ? '^[01]+$' : base === 8 ? '^[0-7]+$' : '^[0-9a-f]+$', 'i').test(t))) throw ERR.NUM;
  const v = t === '' ? 0 : parseInt(t, base);
  return v >= 2 ** (width - 1) ? v - 2 ** width : v;
};
const toBase = (n: number, base: number, width: number, places?: number): Scalar => {
  n = Math.trunc(n);
  if (n < -(2 ** (width - 1)) || n >= 2 ** (width - 1)) return ERR.NUM;
  const s = (n < 0 ? n + 2 ** width : n).toString(base).toUpperCase();
  if (places === undefined || n < 0) return s;
  return places < s.length || places > 10 ? ERR.NUM : s.padStart(Math.trunc(places), '0');
};
for (const [a, ba, wa] of BASES) {
  fn('Engineering', `${a}2DEC(number)`, 's', `${a} text to a decimal number`, s => fromBase(s, ba, wa));
  fn('Engineering', `DEC2${a}(number,[places])`, 'nn?', `Decimal number to ${a} text`, (n, p) => toBase(n, ba, wa, p));
  for (const [b, bb, wb] of BASES) if (a !== b) fn('Engineering', `${a}2${b}(number,[places])`, 'sn?', `${a} text to ${b} text`, (s, p) => toBase(fromBase(s, ba, wa), bb, wb, p));
}
alias('CEILING.PRECISE', 'CEILING.MATH');
alias('FLOOR.PRECISE', 'FLOOR.MATH');
alias('ISO.CEILING', 'CEILING.MATH');

raw('Matrix', 'MUNIT(dimension)', 'Identity matrix', (a, x) => { const n = Math.trunc(x.num(a[0])); if (n < 1 || n > 1000) return ERR.VALUE; const m = new Matrix(n, n, new Array<Scalar>(n * n).fill(0)); for (let i = 0; i < n; i++) m.set(i, i, 1); return m; });
export function numericMatrix(v: Value, x: EvalCtx): number[][] {
  return x.toMatrix(v).toRows().map(r => r.map(s => { if (s instanceof CellError) throw s; if (typeof s !== 'number') throw ERR.VALUE; return s; }));
}
/** LU decomposition with partial pivoting; returns null for a singular matrix. */
function lu(src: number[][]): { a: number[][]; perm: number[]; sign: number } | null {
  const n = src.length, a = src.map(r => r.slice()), perm = a.map((_, i) => i);
  let sign = 1;
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(a[i][k]) > Math.abs(a[p][k])) p = i;
    const scale = src.reduce((m, r) => Math.max(m, Math.abs(r[k])), 0);
    if (Math.abs(a[p][k]) <= 1e-15 * scale) return null;
    if (p !== k) { [a[p], a[k]] = [a[k], a[p]]; [perm[p], perm[k]] = [perm[k], perm[p]]; sign = -sign; }
    for (let i = k + 1; i < n; i++) { const f = (a[i][k] /= a[k][k]); for (let j = k + 1; j < n; j++) a[i][j] -= f * a[k][j]; }
  }
  return { a, perm, sign };
}
export function inverse(m: number[][]): number[][] | null {
  const d = lu(m);
  if (!d) return null;
  const n = m.length, out = m.map(r => r.map(() => 0));
  for (let c = 0; c < n; c++) {
    const y = d.perm.map(p => (p === c ? 1 : 0));
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) y[i] -= d.a[i][j] * y[j];
    for (let i = n - 1; i >= 0; i--) { for (let j = i + 1; j < n; j++) y[i] -= d.a[i][j] * y[j]; y[i] /= d.a[i][i]; }
    for (let i = 0; i < n; i++) out[i][c] = y[i];
  }
  return out;
}
raw('Matrix', 'MINVERSE(array)', 'Matrix inverse by LU with partial pivoting', (a, x) => { const m = numericMatrix(a[0], x); if (m.some(r => r.length !== m.length)) return ERR.VALUE; const v = inverse(m); return v ? Matrix.from(v) : ERR.NUM; });
raw('Matrix', 'MDETERM(array)', 'Matrix determinant', (a, x) => { const m = numericMatrix(a[0], x); if (m.some(r => r.length !== m.length)) return ERR.VALUE; const d = lu(m); return d ? finite(d.a.reduce((p, r, i) => p * r[i], d.sign)) : 0; });
raw('Matrix', 'MMULT(array1,array2)', 'Matrix product', (a, x) => { const p = numericMatrix(a[0], x), q = numericMatrix(a[1], x); if (p[0].length !== q.length) return ERR.VALUE; return Matrix.from(p.map(r => q[0].map((_, j) => finite(r.reduce((s, v, k) => s + v * q[k][j], 0))))); });

raw('Statistics', 'MAX(number1,[number2],...)', 'Largest number', (a, x) => { let m = -Infinity; eachNumber(a, x, n => { if (n > m) m = n; }); return m === -Infinity ? 0 : m; });
raw('Statistics', 'MIN(number1,[number2],...)', 'Smallest number', (a, x) => { let m = Infinity; eachNumber(a, x, n => { if (n < m) m = n; }); return m === Infinity ? 0 : m; });
raw('Statistics', 'AVERAGE(number1,[number2],...)', 'Arithmetic mean', (a, x) => { let s = 0, k = 0; eachNumber(a, x, n => { s += n; k++; }); return k ? finite(s / k) : ERR.DIV0; });
raw('Statistics', 'MEDIAN(number1,[number2],...)', 'Middle value', (a, x) => aggregate(12, numbers(a, x), 0));
export const coerceA = (v: Scalar): number | null => (v === null ? null : typeof v === 'string' ? 0 : toNumber(v));
