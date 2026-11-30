/** Conditional formatting and data validation, evaluated for single cells on demand. */
import { cellKey, type Rect } from '../core/address.ts';
import { CellError, compareScalars, Matrix, toBool, toText, type Scalar } from '../core/value.ts';
import { parseInput } from '../core/input.ts';
import type { CompareOp, CondFormat, Validation } from '../engine/meta.ts';
import type { Style } from '../engine/style.ts';
import type { Workbook } from '../engine/workbook.ts';

export interface Look { style: Style; fill?: string; bar?: { frac: number; color: string } }

/** Evaluates an expression written for the top-left cell of `area` as seen from (r, c). */
function evalFor(w: Workbook, sheet: number, area: Rect, text: string, r: number, c: number): Scalar {
  try {
    const f = w.engine.intern(w.engine.parse(text.replace(/^=/, ''), sheet, area.r1, area.c1));
    const v = w.engine.evalAt(f, sheet, r, c);
    return v instanceof Matrix ? v.data[0] : v;
  } catch { return null; }
}
function compareOp(op: CompareOp, v: Scalar, a: Scalar, b: Scalar): boolean {
  try {
    const d = compareScalars(v, a);
    switch (op) { case '=': return d === 0; case '<>': return d !== 0; case '<': return d < 0; case '>': return d > 0; case '<=': return d <= 0; case '>=': return d >= 0; case 'between': return d >= 0 && compareScalars(v, b) <= 0; }
  } catch { return false; }
}

const mix = (a: string, b: string, t: number): string => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');

export class RuleCache {
  private version = -1;
  private book: Workbook | null = null;
  private stats = new Map<CondFormat, { sorted: number[]; dup: Set<string> }>();
  private looks = new Map<string, Look | null>();

  private range(w: Workbook, sheet: number, x: CondFormat): { sorted: number[]; dup: Set<string> } {
    let s = this.stats.get(x);
    if (!s) {
      const all = w.matrix(sheet, { ...x.area, r2: Math.min(x.area.r2, w.engine.usedRows(sheet)), c2: Math.min(x.area.c2, w.engine.usedCols(sheet)) }).data;
      const seen = new Set<string>(), dup = new Set<string>();
      for (const v of all) if (v !== null && !(v instanceof CellError)) { const k = toText(v).toLowerCase(); if (seen.has(k)) dup.add(k); seen.add(k); }
      s = { sorted: all.filter((v): v is number => typeof v === 'number').sort((p, q) => p - q), dup };
      this.stats.set(x, s);
    }
    return s;
  }

  look(w: Workbook, sheet: number, r: number, c: number): Look | null {
    const rules = w.meta(sheet).cf;
    if (!rules.length) return null;
    if (this.version !== w.version || this.book !== w) { this.version = w.version; this.book = w; this.stats.clear(); this.looks.clear(); }
    const key = `${sheet}:${cellKey(r, c)}`;
    const hit = this.looks.get(key);
    if (hit !== undefined) return hit;
    let out: Look | null = null;
    for (const x of rules) {
      const a = x.area;
      if (r < a.r1 || r > a.r2 || c < a.c1 || c > a.c2) continue;
      const v = w.value(sheet, r, c), rule = x.rule;
      if (rule.k === 'scale' || rule.k === 'bar') {
        if (typeof v !== 'number') continue;
        const { sorted } = this.range(w, sheet, x), lo = sorted[0], hi = sorted[sorted.length - 1], t = hi > lo ? (v - lo) / (hi - lo) : 1;
        out ??= { style: {} };
        if (rule.k === 'bar') out.bar = { frac: t, color: rule.color };
        else if (rule.colors.length > 2) { const mid = sorted[sorted.length >> 1]; out.fill = v <= mid ? mix(rule.colors[0], rule.colors[1], mid > lo ? (v - lo) / (mid - lo) : 1) : mix(rule.colors[1], rule.colors[2], hi > mid ? (v - mid) / (hi - mid) : 1); }
        else out.fill = mix(rule.colors[0], rule.colors[1], t);
        continue;
      }
      let ok = false;
      switch (rule.k) {
        case 'cell': ok = v !== null && !(v instanceof CellError) && compareOp(rule.op, v, evalFor(w, sheet, a, rule.a, r, c), rule.b === undefined ? null : evalFor(w, sheet, a, rule.b, r, c)); break;
        case 'formula': { const t = evalFor(w, sheet, a, rule.formula, r, c); try { ok = toBool(t); } catch { ok = false; } break; }
        case 'duplicate': ok = v !== null && !(v instanceof CellError) && this.range(w, sheet, x).dup.has(toText(v).toLowerCase()); break;
        case 'top': { const { sorted } = this.range(w, sheet, x), n = Math.min(rule.n, sorted.length); ok = typeof v === 'number' && n > 0 && (rule.bottom ? v <= sorted[n - 1] : v >= sorted[sorted.length - n]); break; }
      }
      if (ok) { out ??= { style: {} }; out.style = { ...rule.style, ...out.style }; }
    }
    this.looks.set(key, out);
    return out;
  }
}

export const validationAt = (w: Workbook, sheet: number, r: number, c: number): Validation | null => w.meta(sheet).dv.find(v => r >= v.area.r1 && r <= v.area.r2 && c >= v.area.c1 && c <= v.area.c2) ?? null;

export function listChoices(w: Workbook, sheet: number, v: Validation): string[] {
  if (!v.a.startsWith('=')) return v.a.split(',').map(s => s.trim());
  try {
    const m = w.engine.evalAt(w.engine.intern(w.engine.parse(v.a.slice(1), sheet, v.area.r1, v.area.c1)), sheet, v.area.r1, v.area.c1);
    return (m instanceof Matrix ? m.data : [m]).filter(s => s !== null && !(s instanceof CellError)).map(toText);
  } catch { return []; }
}

/** Message when typed text breaks the rule of its cell, else null. Formulas are not checked. */
export function validate(w: Workbook, sheet: number, r: number, c: number, text: string): string | null {
  const v = validationAt(w, sheet, r, c);
  if (!v || text === '' || text.startsWith('=')) return null;
  const x = parseInput(text).value, fail = v.message ?? 'This value does not meet the rule for the cell.';
  const lim = (s: string | undefined): Scalar => (s === undefined ? null : evalFor(w, sheet, v.area, s, r, c));
  switch (v.kind) {
    case 'list': return listChoices(w, sheet, v).some(s => s.toLowerCase() === text.trim().toLowerCase()) ? null : fail;
    case 'custom': { const old = w.engine.sheets.get(sheet)?.get(r, c), raw = old?.raw ?? null, f = old?.f ?? null; w.engine.setContent(sheet, r, c, x, null); w.engine.recalc(false); const t = lim(v.a); w.engine.setContent(sheet, r, c, raw, f); w.engine.recalc(false); return t === true || (typeof t === 'number' && t !== 0) ? null : fail; }
    case 'textLength': return compareOp(v.op ?? 'between', toText(x).length, lim(v.a), lim(v.b)) ? null : fail;
    default: return typeof x === 'number' && (v.kind !== 'whole' || Number.isInteger(x)) && compareOp(v.op ?? 'between', x, lim(v.a), lim(v.b)) ? null : fail;
  }
}
