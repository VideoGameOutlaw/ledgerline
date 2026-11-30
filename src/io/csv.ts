/** CSV and TSV: delimiter sniffing, RFC 4180 quoting, and plain-text output of what cells show. */
import type { Rect } from '../core/address.ts';
import type { Workbook } from '../engine/workbook.ts';

/** Picks the delimiter whose per-line field count is most consistent over the first lines. */
export function sniff(text: string): string {
  let best = ',', score = -1;
  for (const d of [',', '\t', ';', '|']) {
    const rows = parseCsv(text.slice(0, 20000), d).slice(0, 30).filter(r => r.length > 1 || r[0] !== '');
    if (!rows.length) continue;
    const n = rows[0].length, same = rows.filter(r => r.length === n).length / rows.length;
    const s = n > 1 ? same * 10 + Math.min(n, 9) / 10 : 0;
    if (s > score) { score = s; best = d; }
  }
  return best;
}

export function parseCsv(text: string, delim = sniff(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = '', q = false, i = text.charCodeAt(0) === 0xfeff ? 1 : 0, any = false;
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
      continue;
    }
    if (c === '"' && cur === '') { q = true; any = true; continue; }
    if (c === delim) { row.push(cur); cur = ''; any = true; continue; }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = ''; any = false;
      continue;
    }
    cur += c; any = true;
  }
  if (any || cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

const quote = (s: string, d: string): string => (s.includes(d) || /["\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export const writeCsv = (rows: string[][], delim = ','): string => rows.map(r => r.map(s => quote(s, delim)).join(delim)).join('\r\n');

export function importCsv(w: Workbook, sheet: number, text: string, r0 = 0, c0 = 0, delim?: string): void {
  w.edit('Import', () => parseCsv(text, delim).forEach((row, r) => row.forEach((s, c) => { if (s !== '') w.set(sheet, r0 + r, c0 + c, s.startsWith('=') ? "'" + s : s); })));
}
export function exportRect(w: Workbook, sheet: number, a: Rect): string[][] {
  const out: string[][] = [];
  for (let r = a.r1; r <= a.r2; r++) { const row: string[] = []; for (let c = a.c1; c <= a.c2; c++) row.push(w.display(sheet, r, c).text); out.push(row); }
  return out;
}
