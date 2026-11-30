/** Charts drawn on Canvas 2D in the same ink as the sheet. */
import { CellError, Matrix, toText, type Scalar } from '../core/value.ts';
import { formatValue, isDateFormat } from '../core/format.ts';
import { generalCell } from '../core/decimal.ts';
import type { ChartSpec } from '../engine/meta.ts';
import type { Workbook } from '../engine/workbook.ts';

const SERIES = ['#2f5d4a', '#1d3f78', '#b0702a', '#8a2f3c', '#6b5a8a', '#4f7f8f', '#7a7a3a'];
const SERIF = 'Georgia, Gelasio, "Palatino Linotype", "DejaVu Serif", serif';

interface Data { labels: string[]; xs: number[] | null; series: { name: string; v: (number | null)[] }[] }

function read(w: Workbook, sheet: number, s: ChartSpec): Data {
  const m: Matrix = w.matrix(sheet, s.area), top = s.headers ? 1 : 0, left = s.labels ? 1 : 0;
  const num = (v: Scalar): number | null => (typeof v === 'number' ? v : null);
  const rows = Array.from({ length: m.rows - top }, (_, i) => i + top).filter(r => m.row(r).some(v => v !== null));
  const series = Array.from({ length: m.cols - left }, (_, k) => ({ name: s.headers ? (m.at(0, k + left) instanceof CellError ? '' : toText(m.at(0, k + left))) : `Series ${k + 1}`, v: rows.map(r => num(m.at(r, k + left))) }));
  const fmt = w.style(sheet, s.area.r1 + top, s.area.c1)?.fmt ?? 'General';
  const labels = rows.map((r, i) => (left ? formatValue(m.at(r, 0), fmt).text : String(i + 1)));
  const first = left ? rows.map(r => num(m.at(r, 0))) : [];
  const xs = left && s.kind === 'scatter' && first.every(v => v !== null) && !isDateFormat(fmt) ? (first as number[]) : null;
  return { labels, xs, series };
}

/** Round tick values covering a range. */
function ticks(lo: number, hi: number, n: number): number[] {
  if (!(hi > lo)) hi = lo + 1;
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= raw - 1e-12) ?? p * 10;
  const out: number[] = [];
  for (let k = Math.floor(lo / step + 1e-9); k * step < hi + step * (1 - 1e-9); k++) out.push(Number((k * step).toPrecision(12)));
  return out;
}
const short = (v: number): string => { const a = Math.abs(v); return (v < 0 ? '−' : '') + (a >= 1e6 ? generalCell(a / 1e6, 5) + 'M' : a >= 1e4 ? generalCell(a / 1e3, 5) + 'k' : generalCell(a, 6)); };

export function drawChart(g: CanvasRenderingContext2D, w: Workbook, sheet: number, s: ChartSpec, W: number, H: number): void {
  const d = read(w, sheet, s);
  g.fillStyle = '#fffef9'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#1c211d'; g.font = `italic 14px ${SERIF}`; g.textAlign = 'left';
  g.fillText(s.title, 14, 22);
  g.font = `12px ${SERIF}`;
  if (!d.series.length || !d.labels.length) { g.fillStyle = '#5d6b5f'; g.fillText('No numbers in the source range', 14, H / 2); return; }
  if (s.kind === 'pie') { pie(g, d, W, H); return; }
  let y0 = 36;
  if (d.series.length > 1) {
    let x = 14;
    d.series.forEach((q, i) => { const tw = g.measureText(q.name).width; if (x + tw + 24 > W) return; g.fillStyle = SERIES[i % SERIES.length]; g.fillRect(x, 34, 9, 9); g.fillStyle = '#3b463d'; g.fillText(q.name, x + 13, 43); x += tw + 28; });
    y0 = 56;
  }
  const all = d.series.flatMap(q => q.v).filter((v): v is number => v !== null), bars = s.kind === 'column' || s.kind === 'bar' || s.kind === 'area';
  let lo = Math.min(...all), hi = Math.max(...all);
  if (bars || lo > 0 && lo < hi * 0.6) lo = Math.min(0, lo);
  if (bars) hi = Math.max(0, hi);
  const tv = ticks(lo, hi, Math.max(3, Math.floor((H - y0) / 46)));
  lo = tv[0]; hi = tv[tv.length - 1];
  const horizontal = s.kind === 'bar', labW = horizontal ? Math.min(110, Math.max(...d.labels.map(t => g.measureText(t).width)) + 10) : Math.max(...tv.map(v => g.measureText(short(v)).width)) + 12;
  const X0 = 10 + labW, X1 = W - 14, Y0 = y0, Y1 = H - 26, n = d.labels.length;
  const val = (v: number): number => (horizontal ? X0 + ((v - lo) / (hi - lo)) * (X1 - X0) : Y1 - ((v - lo) / (hi - lo)) * (Y1 - Y0));
  g.lineWidth = 1;
  for (const v of tv) {
    const p = Math.round(val(v)) + 0.5;
    g.strokeStyle = v === 0 ? '#5d6b5f' : '#dbe5d6';
    g.beginPath(); if (horizontal) { g.moveTo(p, Y0); g.lineTo(p, Y1); } else { g.moveTo(X0, p); g.lineTo(X1, p); } g.stroke();
    g.fillStyle = v < 0 ? '#a02626' : '#4d5a4f';
    if (horizontal) { g.textAlign = 'center'; g.fillText(short(v), p, Y1 + 16); } else { g.textAlign = 'right'; g.fillText(short(v), X0 - 6, p + 4); }
  }
  const slot = ((horizontal ? Y1 - Y0 : X1 - X0)) / n;
  const xLo = d.xs ? Math.min(...d.xs) : 0, xHi = d.xs ? Math.max(...d.xs) : 1;
  const px = (i: number): number => (d.xs ? X0 + ((d.xs[i] - xLo) / (xHi - xLo || 1)) * (X1 - X0) : bars && s.kind !== 'area' ? X0 + slot * (i + 0.5) : X0 + (n > 1 ? (i / (n - 1)) * (X1 - X0) : 0));
  g.fillStyle = '#4d5a4f';
  if (d.xs) { g.textAlign = 'center'; for (const v of ticks(xLo, xHi, 5)) if (v >= xLo && v <= xHi) g.fillText(short(v), X0 + ((v - xLo) / (xHi - xLo || 1)) * (X1 - X0), Y1 + 16); }
  else if (horizontal) { g.textAlign = 'right'; d.labels.forEach((t, i) => g.fillText(t, X0 - 6, Y0 + slot * (i + 0.5) + 4)); }
  else {
    const wide = Math.max(...d.labels.map(t => g.measureText(t).width)) + 10, every = Math.max(1, Math.ceil((wide * n) / (X1 - X0)));
    for (let i = 0; i < n; i += every) { g.textAlign = i === 0 && !bars ? 'left' : 'center'; g.fillText(d.labels[i], px(i), Y1 + 16); }
  }
  d.series.forEach((q, k) => {
    const color = SERIES[k % SERIES.length], K = d.series.length;
    g.fillStyle = g.strokeStyle = color;
    if (s.kind === 'column' || horizontal) {
      const bw = Math.max(1, Math.min(26, (slot * 0.78) / K));
      q.v.forEach((v, i) => {
        if (v === null) return;
        const a = val(0), b = val(v), off = (k - (K - 1) / 2) * bw;
        if (horizontal) g.fillRect(Math.min(a, b), Y0 + slot * (i + 0.5) + off - bw / 2, Math.abs(b - a), bw - 1);
        else g.fillRect(px(i) + off - bw / 2, Math.min(a, b), Math.max(1, bw - 1), Math.abs(b - a));
      });
      return;
    }
    if (s.kind === 'scatter') { q.v.forEach((v, i) => { if (v !== null) { g.beginPath(); g.arc(px(i), val(v), 3, 0, 7); g.fill(); } }); return; }
    g.lineWidth = 1.75; g.lineJoin = 'round';
    g.beginPath();
    let open = false, lastX = 0, firstX = 0;
    q.v.forEach((v, i) => { if (v === null) { open = false; return; } lastX = px(i); if (!open) { firstX = lastX; g.moveTo(lastX, val(v)); } else g.lineTo(lastX, val(v)); open = true; });
    g.stroke();
    if (s.kind === 'area') { g.lineTo(lastX, val(0)); g.lineTo(firstX, val(0)); g.globalAlpha = 0.16; g.fill(); g.globalAlpha = 1; }
  });
}

function pie(g: CanvasRenderingContext2D, d: Data, W: number, H: number): void {
  const v = d.series[0].v.map(x => Math.max(0, x ?? 0)), sum = v.reduce((a, b) => a + b, 0) || 1, R = Math.min(W * 0.3, (H - 60) / 2), cx = 20 + R, cy = 36 + (H - 46) / 2;
  let a = -Math.PI / 2;
  v.forEach((x, i) => { const b = a + (x / sum) * Math.PI * 2; g.fillStyle = SERIES[i % SERIES.length]; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, a, b); g.fill(); g.strokeStyle = '#fffef9'; g.lineWidth = 1.5; g.stroke(); a = b; });
  g.textAlign = 'left';
  v.slice(0, Math.floor((H - 50) / 18)).forEach((x, i) => { g.fillStyle = SERIES[i % SERIES.length]; g.fillRect(cx + R + 20, 46 + i * 18, 9, 9); g.fillStyle = '#3b463d'; g.fillText(`${d.labels[i]}  ${((x / sum) * 100).toFixed(1)}%`, cx + R + 35, 55 + i * 18); });
}
