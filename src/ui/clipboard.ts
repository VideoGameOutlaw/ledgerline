/** Clipboard formats: TSV, an HTML table, and an internal copy that keeps formulas. */
import type { Rect } from '../core/address.ts';
import { exportRect, parseCsv, writeCsv } from '../io/csv.ts';
import type { Workbook } from '../engine/workbook.ts';

export interface Clip { book: Workbook; sheet: number; rect: Rect; cut: boolean; tsv: string }

const esc = (s: string): string => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);

export function toClip(w: Workbook, sheet: number, rect: Rect, cut: boolean): { clip: Clip; html: string } {
  const used = { ...rect, r2: Math.min(rect.r2, Math.max(rect.r1, w.engine.usedRows(sheet) - 1)), c2: Math.min(rect.c2, Math.max(rect.c1, w.engine.usedCols(sheet) - 1)) };
  const rows = exportRect(w, sheet, used);
  const html = `<table>${rows.map((row, i) => `<tr>${row.map((t, j) => { const s = w.style(sheet, used.r1 + i, used.c1 + j); return `<td style="${s?.bold ? 'font-weight:bold;' : ''}${s?.italic ? 'font-style:italic;' : ''}${s?.fill ? `background:${s.fill};` : ''}${s?.color ? `color:${s.color};` : ''}">${esc(t)}</td>`; }).join('')}</tr>`).join('')}</table>`;
  return { clip: { book: w, sheet, rect: used, cut, tsv: writeCsv(rows, '\t') }, html };
}

/** Rows of text from an HTML table, or null when there is none. */
function htmlRows(html: string): string[][] | null {
  const t = new DOMParser().parseFromString(html, 'text/html').querySelector('table');
  return t ? [...t.rows].map(r => [...r.cells].map(c => (c.textContent ?? '').trim())) : null;
}

/** Pastes and returns the rectangle that was filled. */
export function paste(w: Workbook, sheet: number, at: Rect, clip: Clip | null, text: string, html: string): Rect {
  if (clip && clip.book === w && (text === clip.tsv || text === '')) {
    const s = clip.rect, h = s.r2 - s.r1 + 1, cw = s.c2 - s.c1 + 1;
    if (clip.cut) { w.moveRange(clip.sheet, s, sheet, at.r1, at.c1); return { r1: at.r1, c1: at.c1, r2: at.r1 + h - 1, c2: at.c1 + cw - 1 }; }
    const R = Math.max(1, Math.floor((at.r2 - at.r1 + 1) / h)), C = Math.max(1, Math.floor((at.c2 - at.c1 + 1) / cw));
    w.edit('Paste', () => {
      const states = new Map<string, () => void>();
      for (let k = 0; k < R; k++) for (let l = 0; l < C; l++) for (let i = 0; i < h; i++) for (let j = 0; j < cw; j++) {
        const r = at.r1 + k * h + i, c = at.c1 + l * cw + j;
        if (r >= s.r1 && r <= s.r2 && c >= s.c1 && c <= s.c2 && sheet === clip.sheet && k + l === 0) continue;
        states.set(`${r},${c}`, () => w.copyCell({ sheet: clip.sheet, r: s.r1 + i, c: s.c1 + j }, sheet, r, c));
      }
      // Bottom-right first when the target overlaps the source below it, so nothing is read after being written.
      const order = at.r1 > s.r1 || (at.r1 === s.r1 && at.c1 > s.c1) ? [...states.values()].reverse() : [...states.values()];
      for (const f of order) f();
    });
    return { r1: at.r1, c1: at.c1, r2: at.r1 + R * h - 1, c2: at.c1 + C * cw - 1 };
  }
  const rows = (html && htmlRows(html)) || parseCsv(text.replace(/\r?\n$/, ''), text.includes('\t') ? '\t' : '\u0001');
  const many = rows.length === 1 && rows[0].length === 1;
  w.edit('Paste', () => {
    const put = (r: number, c: number, t: string): void => { try { w.set(sheet, r, c, t); } catch { w.set(sheet, r, c, "'" + t); } };
    if (many) { for (let r = at.r1; r <= at.r2; r++) for (let c = at.c1; c <= at.c2; c++) put(r, c, rows[0][0]); } else rows.forEach((row, i) => row.forEach((t, j) => put(at.r1 + i, at.c1 + j, t)));
  });
  return many ? at : { r1: at.r1, c1: at.c1, r2: at.r1 + rows.length - 1, c2: at.c1 + Math.max(...rows.map(r => r.length)) - 1 };
}
