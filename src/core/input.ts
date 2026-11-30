/** Reading typed text: numbers, percentages, currency, dates, times, logicals and errors. */
import { dateSerial, MONTHS, validYmd } from './dates.ts';
import { errorFromCode, type Scalar } from './value.ts';

export interface ParsedNumber { value: number; format?: string }

const NUM = /^([+-]?)(\$?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d*)?(?:[eE]([+-]?\d+))?(%?)$/;

export function parseNumberText(raw: string): ParsedNumber | null {
  let s = raw.trim();
  if (s === '') return null;
  let neg = false;
  if (s.startsWith('(') && s.endsWith(')')) { neg = true; s = s.slice(1, -1); }
  const m = NUM.exec(s.replace(/^\$([+-])/, '$1$$'));
  if (m && (m[3] !== undefined || (m[4] !== undefined && m[4].length > 1))) {
    let v = Number((m[3] ?? '0').replace(/,/g, '') + (m[4] ?? '') + (m[5] ? 'e' + m[5] : ''));
    if (m[6]) v /= 100;
    if (m[1] === '-' || neg) v = -v;
    if (!Number.isFinite(v)) return null;
    const dec = m[4] && m[4].length > 1;
    let format: string | undefined;
    if (m[2]) format = dec ? '$#,##0.00;[Red]-$#,##0.00' : '$#,##0;[Red]-$#,##0';
    else if (m[6]) format = dec ? '0.00%' : '0%';
    else if (m[3]?.includes(',')) format = dec ? '#,##0.00' : '#,##0';
    else if (m[5]) format = '0.00E+00';
    return format ? { value: v + 0, format } : { value: v + 0 };
  }
  return neg ? null : parseDateTime(s);
}

function parseTime(s: string): number | null {
  const m = /^(\d{1,4}):(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?(?:\s*([AaPp])[Mm]?)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = Number(m[2]), sec = Number(m[3] ?? 0);
  if (mi > 59 || sec >= 60) return null;
  if (m[4]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[4].toLowerCase() === 'p' ? 12 : 0);
  }
  return (h * 3600 + mi * 60 + sec) / 86400;
}

const year = (y: string): number => (y.length <= 2 ? (Number(y) < 30 ? 2000 : 1900) + Number(y) : Number(y));
const monthOf = (name: string): number => MONTHS.findIndex(m => m.slice(0, 3).toLowerCase() === name.slice(0, 3).toLowerCase() && m.toLowerCase().startsWith(name.toLowerCase())) + 1;

function parseDate(s: string): ParsedNumber | null {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  let y = 0, mo = 0, d = 0, format = 'yyyy-mm-dd';
  if (m) { y = Number(m[1]); mo = Number(m[2]); d = Number(m[3]); }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s))) { mo = Number(m[1]); d = Number(m[2]); y = year(m[3]); format = 'm/d/yyyy'; }
  else if ((m = /^(\d{1,2})[- ]([A-Za-z]{3,9})[- ,]+(\d{2}|\d{4})$/.exec(s))) { d = Number(m[1]); mo = monthOf(m[2]); y = year(m[3]); format = 'd-mmm-yy'; }
  else if ((m = /^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})$/.exec(s))) { mo = monthOf(m[1]); d = Number(m[2]); y = Number(m[3]); format = 'd-mmm-yy'; }
  else return null;
  if (!validYmd(y, mo, d)) return null;
  return { value: dateSerial(y, mo, d), format };
}

function parseDateTime(s: string): ParsedNumber | null {
  const t = parseTime(s);
  if (t !== null) return { value: t, format: /[ap]/i.test(s) ? 'h:mm AM/PM' : s.split(':').length > 2 ? 'h:mm:ss' : 'h:mm' };
  const d = parseDate(s);
  if (d) return d;
  const cut = /^(.*\d)[ T](\d{1,2}:.*)$/.exec(s);
  if (!cut) return null;
  const dp = parseDate(cut[1].trim()), tp = parseTime(cut[2].trim());
  return dp && tp !== null ? { value: dp.value + tp, format: dp.format + ' h:mm' } : null;
}

/** Interprets non-formula input the way a cell does. */
export function parseInput(text: string): { value: Scalar; format?: string } {
  if (text === '') return { value: null };
  if (text.startsWith("'")) return { value: text.slice(1) };
  const up = text.trim().toUpperCase();
  if (up === 'TRUE') return { value: true };
  if (up === 'FALSE') return { value: false };
  if (up.startsWith('#')) { const e = errorFromCode(up); if (e) return { value: e }; }
  const n = parseNumberText(text);
  if (n) return n;
  return { value: text };
}
