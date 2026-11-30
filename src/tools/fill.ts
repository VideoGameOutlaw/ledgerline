/** Fill handle: continues number, date, text-with-number, month and weekday series, and copies formulas. */
import type { Rect } from '../core/address.ts';
import { dateSerial, MONTHS, serialYmd, WEEKDAYS } from '../core/dates.ts';
import { isDateFormat } from '../core/format.ts';
import type { Scalar } from '../core/value.ts';
import type { Workbook } from '../engine/workbook.ts';

type Next = (i: number) => Scalar;

const LISTS = [MONTHS, MONTHS.map(m => m.slice(0, 3)), WEEKDAYS, WEEKDAYS.map(d => d.slice(0, 3)), ['Q1', 'Q2', 'Q3', 'Q4']];

/** Continuation of a run of values; index 0 is the first value of the run. */
export function detect(vals: Scalar[], isDate: boolean): Next {
  const n = vals.length;
  const cycle: Next = i => vals[((i % n) + n) % n];
  if (vals.every((v): v is number => typeof v === 'number')) {
    if (n === 1) return isDate ? i => vals[0] + i : () => vals[0];
    if (isDate) {
      const d = vals.map(serialYmd), step = (d[1].y - d[0].y) * 12 + d[1].m - d[0].m;
      if (step !== 0 && d.every((x, i) => x.d === d[0].d && (x.y - d[0].y) * 12 + x.m - d[0].m === step * i)) return i => dateSerial(d[0].y, d[0].m + step * i, d[0].d);
    }
    // Least-squares line, exact for arithmetic runs.
    const step = vals[1] - vals[0];
    if (vals.every((v, i) => Math.abs(v - (vals[0] + step * i)) <= 1e-9 * Math.max(1, Math.abs(v)))) return i => Number((vals[0] + step * i).toPrecision(15));
    const ratio = vals[1] / vals[0];
    if (n > 2 && vals.every((v, i) => Math.abs(v - vals[0] * ratio ** i) <= 1e-9 * Math.abs(v))) return i => Number((vals[0] * ratio ** i).toPrecision(15));
    const mx = (n - 1) / 2, my = vals.reduce((a, b) => a + b, 0) / n;
    const b = vals.reduce((s, v, i) => s + (i - mx) * (v - my), 0) / vals.reduce((s, _, i) => s + (i - mx) ** 2, 0);
    return i => Number((my + b * (i - mx)).toPrecision(12));
  }
  if (vals.every((v): v is string => typeof v === 'string')) {
    for (const list of LISTS) {
      const at = vals.map(v => list.findIndex(x => x.toLowerCase() === v.toLowerCase()));
      if (at.some(k => k < 0)) continue;
      const step = n === 1 ? 1 : at[1] - at[0];
      if (at.every((k, i) => (((k - at[0] - step * i) % list.length) + list.length) % list.length === 0)) return i => list[(((at[0] + step * i) % list.length) + list.length) % list.length];
    }
    const parts = vals.map(v => /^(.*?)(\d+)$/.exec(v));
    if (parts.every((p): p is RegExpExecArray => p !== null && p[1] === parts[0]?.[1])) {
      const nums = parts.map(p => Number(p[2])), step = n === 1 ? 1 : nums[1] - nums[0], w = parts[0][2].startsWith('0') ? parts[0][2].length : 0;
      if (nums.every((v, i) => v === nums[0] + step * i)) return i => parts[0][1] + String(Math.abs(nums[0] + step * i)).padStart(w, '0');
    }
  }
  return cycle;
}

/** Extends `src` to `dst`, which contains it and grows in one direction. */
export function fillRange(w: Workbook, sheet: number, src: Rect, dst: Rect): void {
  const down = dst.r1 < src.r1 || dst.r2 > src.r2;
  w.edit('Fill', () => {
    const lanes = down ? src.c2 - src.c1 + 1 : src.r2 - src.r1 + 1, len = down ? src.r2 - src.r1 + 1 : src.c2 - src.c1 + 1;
    for (let k = 0; k < lanes; k++) {
      const at = (i: number): [number, number] => (down ? [src.r1 + i, src.c1 + k] : [src.r1 + k, src.c1 + i]);
      const cells = Array.from({ length: len }, (_, i) => w.engine.sheets.get(sheet)?.get(...at(i)));
      const formulas = cells.some(c => c?.f);
      const next = formulas ? null : detect(cells.map(c => c?.v ?? null), cells.every(c => isDateFormat(c?.style?.fmt ?? 'General')));
      const lo = down ? dst.r1 - src.r1 : dst.c1 - src.c1, hi = down ? dst.r2 - src.r1 : dst.c2 - src.c1;
      for (let i = lo; i <= hi; i++) {
        if (i >= 0 && i < len) continue;
        const [r, c] = at(i), from = at(((i % len) + len) % len);
        w.copyCell({ sheet, r: from[0], c: from[1] }, sheet, r, c);
        if (next) w.setValue(sheet, r, c, next(i));
      }
    }
  });
}
