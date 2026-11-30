import { CellError, ERR, finite, toNumber, type Scalar, type Value } from '../core/value.ts';
import { fn, numbers, raw, type EvalCtx } from '../engine/context.ts';

const G = 'Financial';
const pow1 = (r: number, n: number): number => Math.exp(n * Math.log1p(r));
/** (1+r)^n - 1 over r, exact as r goes to zero. */
const annuity = (r: number, n: number): number => (r === 0 ? n : Math.expm1(n * Math.log1p(r)) / r);
const grow = (r: number, n: number): number => (r <= -1 ? (1 + r) ** n : pow1(r, n));
const pmt = (r: number, n: number, pv: number, fv: number, t: number): number => -(pv * grow(r, n) + fv) / ((1 + r * t) * annuity(r, n));
const fvOf = (r: number, n: number, p: number, pv: number, t: number): number => -(pv * grow(r, n) + p * (1 + r * t) * annuity(r, n));
const due = (t: number | undefined): number => (t ? 1 : 0);
fn(G, 'PMT(rate,nper,pv,[fv],[type])', 'nnnn?n?', 'Payment of a loan', (r, n, pv, fv = 0, t = 0) => (n === 0 ? ERR.NUM : finite(pmt(r, n, pv, fv, due(t)))));
fn(G, 'FV(rate,nper,pmt,[pv],[type])', 'nnnn?n?', 'Future value', (r, n, p, pv = 0, t = 0) => finite(fvOf(r, n, p, pv, due(t))));
fn(G, 'PV(rate,nper,pmt,[fv],[type])', 'nnnn?n?', 'Present value', (r, n, p, fv = 0, t = 0) => finite(-(fv + p * (1 + r * due(t)) * annuity(r, n)) / grow(r, n)));
fn(G, 'NPER(rate,pmt,pv,[fv],[type])', 'nnnn?n?', 'Number of periods', (r, p, pv, fv = 0, t = 0) => { if (r === 0) return p === 0 ? ERR.DIV0 : -(pv + fv) / p; const k = p * (1 + r * due(t)) / r; const q = (k - fv) / (pv + k); return q <= 0 ? ERR.NUM : finite(Math.log(q) / Math.log1p(r)); });
const ipmt = (r: number, k: number, n: number, pv: number, fv: number, t: number): number => {
  const p = pmt(r, n, pv, fv, t);
  if (t && k === 1) return 0;
  const i = fvOf(r, k - 1, p, pv, t) * r;
  return t ? i / (1 + r) : i;
};
const inPer = (k: number, n: number): void => { if (k < 1 || k >= n + 1) throw ERR.NUM; };
fn(G, 'IPMT(rate,per,nper,pv,[fv],[type])', 'nnnnn?n?', 'Interest part of a payment', (r, k, n, pv, fv = 0, t = 0) => { inPer(k, n); return finite(ipmt(r, k, n, pv, fv, due(t))); });
fn(G, 'PPMT(rate,per,nper,pv,[fv],[type])', 'nnnnn?n?', 'Principal part of a payment', (r, k, n, pv, fv = 0, t = 0) => { inPer(k, n); return finite(pmt(r, n, pv, fv, due(t)) - ipmt(r, k, n, pv, fv, due(t))); });
const cum = (interest: boolean) => (r: number, n: number, pv: number, a: number, b: number, t: number): Scalar => { if (r <= 0 || n <= 0 || pv <= 0 || a < 1 || b < a || b > n || (t !== 0 && t !== 1)) return ERR.NUM; let s = 0; for (let k = Math.ceil(a); k <= b; k++) { const i = ipmt(r, k, n, pv, 0, t); s += interest ? i : pmt(r, n, pv, 0, t) - i; } return finite(s); };
fn(G, 'CUMIPMT(rate,nper,pv,start_period,end_period,type)', 'nnnnnn', 'Interest paid between periods', cum(true));
fn(G, 'CUMPRINC(rate,nper,pv,start_period,end_period,type)', 'nnnnnn', 'Principal paid between periods', cum(false));
fn(G, 'ISPMT(rate,per,nper,pv)', 'nnnn', 'Interest with even principal payments', (r, k, n, pv) => (n === 0 ? ERR.DIV0 : -pv * r * (1 - k / n)));

/** Newton from a guess with a bracketing fallback; null when no sign change is found. */
export function solveRate(f: (r: number) => number, guess: number, lo = -0.999999): number | null {
  let x = guess;
  for (let i = 0; i < 60; i++) {
    const y = f(x);
    if (!Number.isFinite(y)) break;
    const h = Math.max(1e-7, Math.abs(x) * 1e-7), d = (f(x + h) - f(x - h)) / (2 * h);
    if (!d) break;
    const nx = x - y / d;
    if (Math.abs(nx - x) <= 1e-14 * Math.max(1, Math.abs(nx)) && nx > lo) return nx;
    if (!(nx > lo)) break;
    x = nx;
  }
  const grid = [lo, -0.99, -0.9, -0.7, -0.5, -0.3, -0.2, -0.1, -0.05, -0.01, 0.0001, 0.01, 0.03, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5, 10, 100, 1000, 1e6];
  let best: [number, number] | null = null;
  for (let i = 0; i + 1 < grid.length; i++) {
    const a = f(grid[i]), b = f(grid[i + 1]);
    if (Number.isFinite(a) && Number.isFinite(b) && a * b <= 0 && (!best || Math.abs(grid[i] - guess) < Math.abs(best[0] - guess))) best = [grid[i], grid[i + 1]];
  }
  if (!best) return null;
  let [a, b] = best, fa = f(a);
  for (let i = 0; i < 200 && b - a > 1e-16 * Math.max(1, Math.abs(a)); i++) { const m = (a + b) / 2, fm = f(m); if (fm === 0) return m; if (fa * fm < 0) b = m; else { a = m; fa = fm; } }
  return (a + b) / 2;
}
fn(G, 'RATE(nper,pmt,pv,[fv],[type],[guess])', 'nnnn?n?n?', 'Interest rate per period', (n, p, pv, fv = 0, t = 0, g = 0.1) => { const r = solveRate(x => pv * grow(x, n) + p * (1 + x * due(t)) * annuity(x, n) + fv, g); return r === null ? ERR.NUM : Math.abs(r) < 1e-14 ? 0 : r; });
const npv = (r: number, v: number[]): number => v.reduce((s, c, i) => s + c / (1 + r) ** i, 0);
raw(G, 'NPV(rate,value1,[value2],...)', 'Net present value of period-end cash flows', (a, x) => { const r = x.num(a[0]), v = numbers(a.slice(1), x); return r === -1 ? ERR.DIV0 : finite(npv(r, v) / (1 + r)); });
raw(G, 'IRR(values,[guess])', 'Internal rate of return', (a, x) => { const v = numbers([a[0]], x); if (!v.some(c => c > 0) || !v.some(c => c < 0)) return ERR.NUM; const r = solveRate(q => npv(q, v), x.num(a[1], 0.1)); return r ?? ERR.NUM; });
raw(G, 'MIRR(values,finance_rate,reinvest_rate)', 'Modified internal rate of return', (a, x) => { const v = numbers([a[0]], x), f = x.num(a[1]), q = x.num(a[2]), n = v.length; const p = v.reduce((s, c, i) => (c > 0 ? s + c * (1 + q) ** (n - 1 - i) : s), 0), m = v.reduce((s, c, i) => (c < 0 ? s + c / (1 + f) ** i : s), 0); return m === 0 || p === 0 ? ERR.DIV0 : finite((p / -m) ** (1 / (n - 1)) - 1); });
function flows(a: Value, b: Value, x: EvalCtx): { v: number[]; d: number[] } {
  const v = x.toMatrix(a).data.map(strict), d = x.toMatrix(b).data.map(s => Math.floor(strict(s)));
  if (v.length !== d.length || v.length === 0 || d.some(t => t < d[0])) throw ERR.NUM;
  return { v, d };
}
const strict = (s: Scalar): number => { if (s instanceof CellError) throw s; return toNumber(s); };
const xnpv = (r: number, v: number[], d: number[]): number => v.reduce((s, c, i) => s + c / (1 + r) ** ((d[i] - d[0]) / 365), 0);
raw(G, 'XNPV(rate,values,dates)', 'Net present value of dated cash flows', (a, x) => { const r = x.num(a[0]), { v, d } = flows(a[1], a[2], x); return r <= -1 ? ERR.NUM : finite(xnpv(r, v, d)); });
raw(G, 'XIRR(values,dates,[guess])', 'Internal rate of return of dated cash flows', (a, x) => { const { v, d } = flows(a[0], a[1], x); if (!v.some(c => c > 0) || !v.some(c => c < 0)) return ERR.NUM; return solveRate(q => xnpv(q, v, d), x.num(a[2], 0.1)) ?? ERR.NUM; });
fn(G, 'EFFECT(nominal_rate,npery)', 'nn', 'Effective annual rate', (r, n) => { n = Math.trunc(n); return r <= 0 || n < 1 ? ERR.NUM : Math.expm1(n * Math.log1p(r / n)); });
fn(G, 'NOMINAL(effect_rate,npery)', 'nn', 'Nominal annual rate', (r, n) => { n = Math.trunc(n); return r <= 0 || n < 1 ? ERR.NUM : n * Math.expm1(Math.log1p(r) / n); });
fn(G, 'RRI(nper,pv,fv)', 'nnn', 'Rate that grows pv to fv', (n, pv, fv) => (n <= 0 || pv === 0 ? ERR.NUM : finite((fv / pv) ** (1 / n) - 1)));
fn(G, 'PDURATION(rate,pv,fv)', 'nnn', 'Periods needed to grow pv to fv', (r, pv, fv) => (r <= 0 || pv <= 0 || fv <= 0 ? ERR.NUM : Math.log(fv / pv) / Math.log1p(r)));
fn(G, 'SLN(cost,salvage,life)', 'nnn', 'Straight-line depreciation', (c, s, l) => (l === 0 ? ERR.DIV0 : (c - s) / l));
fn(G, 'SYD(cost,salvage,life,per)', 'nnnn', 'Sum-of-years-digits depreciation', (c, s, l, p) => (l <= 0 || p < 1 || p > l ? ERR.NUM : ((c - s) * (l - p + 1) * 2) / (l * (l + 1))));
fn(G, 'DDB(cost,salvage,life,period,[factor])', 'nnnnn?', 'Declining-balance depreciation', (c, s, l, p, f = 2) => { if (c < 0 || s < 0 || l <= 0 || p < 1 || p > l || f <= 0) return ERR.NUM; const rate = Math.min(1, f / l); const before = c * (1 - rate) ** (p - 1); return Math.max(0, Math.min(before * rate, before - s)); });
fn(G, 'DB(cost,salvage,life,period,[month])', 'nnnnn?', 'Fixed declining-balance depreciation', (c, s, l, p, m = 12) => {
  if (c <= 0 || s < 0 || l <= 0 || p < 1 || p > l + 1 || m < 1 || m > 12) return ERR.NUM;
  const r = Math.round((1 - (s / c) ** (1 / l)) * 1000) / 1000;
  let total = 0, d = 0;
  for (let k = 1; k <= p; k++) { d = k === 1 ? (c * r * m) / 12 : k === l + 1 ? ((c - total) * r * (12 - m)) / 12 : (c - total) * r; total += d; }
  return d;
});
fn(G, 'DOLLARDE(fractional_dollar,fraction)', 'nn', 'Fractional price to decimal', (d, f) => { f = Math.trunc(f); if (f < 0) return ERR.NUM; if (f === 0) return ERR.DIV0; const w = Math.trunc(d); return w + ((d - w) * 10 ** Math.ceil(Math.log10(f))) / f; });
fn(G, 'DOLLARFR(decimal_dollar,fraction)', 'nn', 'Decimal price to fractional', (d, f) => { f = Math.trunc(f); if (f < 0) return ERR.NUM; if (f === 0) return ERR.DIV0; const w = Math.trunc(d); return w + ((d - w) * f) / 10 ** Math.ceil(Math.log10(f)); });
raw(G, 'FVSCHEDULE(principal,schedule)', 'Future value under a list of rates', (a, x) => finite(numbers([a[1]], x).reduce((p, r) => p * (1 + r), x.num(a[0]))));
