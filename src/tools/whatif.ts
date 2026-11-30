/** Goal seek and the model reader that turns sheet formulas into a linear program. */
import { solveRate } from '../functions/finance.ts';
import type { Workbook } from '../engine/workbook.ts';
import { solveLp, type Lp, type LpResult } from './lp.ts';

export interface At { sheet: number; r: number; c: number }
const numberAt = (w: Workbook, p: At): number => { const v = w.value(p.sheet, p.r, p.c); return typeof v === 'number' ? v : NaN; };

/** Sets `input` so that `target` reads `goal`; returns the input, or null and leaves the book unchanged. */
export function goalSeek(w: Workbook, target: At, goal: number, input: At): number | null {
  const start = numberAt(w, input);
  const e = w.engine;
  const f = (x: number): number => { e.setContent(input.sheet, input.r, input.c, x, null); e.recalc(false); return numberAt(w, target) - goal; };
  const x0 = Number.isFinite(start) ? start : 0;
  let x = solveRate(f, x0, -1e300);
  if (x === null || Math.abs(f(x)) > 1e-6 * Math.max(1, Math.abs(goal))) {
    // Bracket outwards from the starting point, then bisect.
    x = null;
    const step = Math.max(1, Math.abs(x0)) * 0.01, y0 = f(x0);
    for (let k = 0; k < 60 && x === null; k++) {
      for (const s of [1, -1]) {
        const far = x0 + s * step * 1.6 ** k, y = f(far);
        if (!Number.isFinite(y) || y0 * y > 0) continue;
        let a = x0, b = far, ya = y0;
        for (let i = 0; i < 200; i++) { const m = (a + b) / 2, ym = f(m); if (ya * ym <= 0) b = m; else { a = m; ya = ym; } }
        x = (a + b) / 2;
        break;
      }
    }
  }
  e.setContent(input.sheet, input.r, input.c, Number.isFinite(start) ? start : null, null);
  e.recalc(false);
  if (x === null || !Number.isFinite(x)) return null;
  const tidy = Number(x.toPrecision(13));
  w.setValue(input.sheet, input.r, input.c, tidy);
  return tidy;
}

export interface Model { objective: At; maximize: boolean; vars: At[]; constraints: { left: At; op: '<=' | '>=' | '='; right: At | number }[]; integer: boolean }

/** Reads coefficients by probing the sheet, checks that it really is linear, solves, and writes the answer. */
export function solveModel(w: Workbook, m: Model): LpResult | 'nonlinear' {
  const e = w.engine, start = m.vars.map(v => w.value(v.sheet, v.r, v.c));
  const outs = [m.objective, ...m.constraints.map(c => c.left)], rights = m.constraints.map(c => c.right);
  const probe = (x: number[]): number[] => {
    m.vars.forEach((v, i) => e.setContent(v.sheet, v.r, v.c, x[i], null));
    e.recalc(false);
    return [...outs.map(p => numberAt(w, p)), ...rights.map(p => (typeof p === 'number' ? p : numberAt(w, p)))];
  };
  const restore = (): void => { m.vars.forEach((v, i) => e.setContent(v.sheet, v.r, v.c, start[i], null)); e.recalc(false); };
  const zero = probe(m.vars.map(() => 0)), coef = m.vars.map((_, j) => probe(m.vars.map((_, k) => (k === j ? 1 : 0))).map((y, i) => y - zero[i]));
  const test = m.vars.map((_, j) => 2.5 + 1.75 * j), seen = probe(test);
  restore();
  const linear = seen.every((y, i) => Math.abs(y - zero[i] - coef.reduce((s, c, j) => s + c[i] * test[j], 0)) <= 1e-6 * Math.max(1, Math.abs(y)));
  if (!linear) return 'nonlinear';
  const k = m.constraints.length;
  const lp: Lp = {
    c: coef.map(c => c[0]), maximize: m.maximize, integer: m.vars.map(() => m.integer),
    rows: m.constraints.map((c, i) => ({ a: coef.map(q => q[1 + i] - q[1 + k + i]), op: c.op, b: zero[1 + k + i] - zero[1 + i] })),
  };
  const r = solveLp(lp);
  if (r.status === 'optimal' || (r.status === 'limit' && r.x.length)) {
    w.edit('Solve', () => m.vars.forEach((v, i) => w.setValue(v.sheet, v.r, v.c, Number(r.x[i].toPrecision(13)))));
    r.value += zero[0];
  }
  return r;
}
