import { formatValue } from '../core/format.ts';
import { fixedDigits, roundTo } from '../core/decimal.ts';
import { parseNumberText } from '../core/input.ts';
import { CellError, ERR, Matrix, toText, type Scalar } from '../core/value.ts';
import { alias, fn, raw } from '../engine/context.ts';
import { hasWildcard } from './criteria.ts';
import { Regex } from './regex.ts';

const G = 'Text';
const limit = (s: string): Scalar => (s.length > 32767 ? ERR.VALUE : s);
fn(G, 'LEN(text)', 's', 'Number of characters (UTF-16 units)', s => s.length);
fn(G, 'LEFT(text,[num_chars])', 'sn?', 'First characters', (s, n = 1) => (n < 0 ? ERR.VALUE : s.slice(0, Math.trunc(n))));
fn(G, 'RIGHT(text,[num_chars])', 'sn?', 'Last characters', (s, n = 1) => (n < 0 ? ERR.VALUE : s.slice(Math.max(0, s.length - Math.trunc(n)))));
fn(G, 'MID(text,start_num,num_chars)', 'snn', 'Characters from the middle', (s, a, n) => (a < 1 || n < 0 ? ERR.VALUE : s.substr(Math.trunc(a) - 1, Math.trunc(n))));
fn(G, 'UPPER(text)', 's', 'Upper case', s => s.toUpperCase());
fn(G, 'LOWER(text)', 's', 'Lower case', s => s.toLowerCase());
fn(G, 'PROPER(text)', 's', 'Capitalises each word', s => s.toLowerCase().replace(/\p{L}+/gu, w => w[0].toUpperCase() + w.slice(1)));
fn(G, 'TRIM(text)', 's', 'Removes extra spaces', s => s.replace(/ +/g, ' ').replace(/^ | $/g, ''));
fn(G, 'CLEAN(text)', 's', 'Removes control characters', s => [...s].filter(c => c.charCodeAt(0) >= 32).join(''));
fn(G, 'EXACT(text1,text2)', 'ss', 'Case-sensitive equality', (a, b) => a === b);
fn(G, 'REPT(text,number_times)', 'sn', 'Repeats text', (s, n) => (n < 0 ? ERR.VALUE : s.length * n > 32767 ? ERR.VALUE : s.repeat(Math.trunc(n))));
fn(G, 'CHAR(number)', 'n', 'Character for a code from 1 to 255', n => { n = Math.trunc(n); return n < 1 || n > 255 ? ERR.VALUE : String.fromCharCode(n); });
fn(G, 'CODE(text)', 's', 'Code of the first character', s => (s === '' ? ERR.VALUE : Math.min(s.charCodeAt(0), 65535)));
fn(G, 'UNICHAR(number)', 'n', 'Character for a Unicode code point', n => { n = Math.trunc(n); return n < 1 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? ERR.VALUE : String.fromCodePoint(n); });
fn(G, 'UNICODE(text)', 's', 'Unicode code point of the first character', s => (s === '' ? ERR.VALUE : (s.codePointAt(0) as number)));
fn(G, 'FIND(find_text,within_text,[start_num])', 'ssn?', 'Case-sensitive position', (f, s, a = 1) => { a = Math.trunc(a); if (a < 1 || a > s.length + 1) return ERR.VALUE; const i = s.indexOf(f, a - 1); return i < 0 ? ERR.VALUE : i + 1; });
fn(G, 'SEARCH(find_text,within_text,[start_num])', 'ssn?', 'Case-insensitive position, with wildcards', (f, s, a = 1) => {
  a = Math.trunc(a);
  if (a < 1 || a > s.length + 1) return ERR.VALUE;
  if (!hasWildcard(f)) { const i = s.toLowerCase().indexOf(f.toLowerCase(), a - 1); return i < 0 ? ERR.VALUE : i + 1; }
  const m = new Regex(wildPattern(f), true).exec(s, a - 1);
  return m ? (m[0] as number) + 1 : ERR.VALUE;
});
const wildPattern = (f: string): string => f.replace(/~([*?~])|[*?]|[\\^$.|+()[\]{}]/g, (m, e: string | undefined) => (e ? '\\' + e : m === '*' ? '[\\s\\S]*' : m === '?' ? '[\\s\\S]' : '\\' + m));
fn(G, 'REPLACE(old_text,start_num,num_chars,new_text)', 'snns', 'Replaces part of a text by position', (s, a, n, t) => (a < 1 || n < 0 ? ERR.VALUE : limit(s.slice(0, Math.trunc(a) - 1) + t + s.slice(Math.trunc(a) - 1 + Math.trunc(n)))));
fn(G, 'SUBSTITUTE(text,old_text,new_text,[instance_num])', 'sssn?', 'Replaces matching text', (s, o, t, k) => {
  if (o === '') return s;
  if (k === undefined) return limit(s.split(o).join(t));
  if (k < 1) return ERR.VALUE;
  let i = -o.length;
  for (let n = Math.trunc(k); n > 0; n--) { i = s.indexOf(o, i + o.length); if (i < 0) return s; }
  return limit(s.slice(0, i) + t + s.slice(i + o.length));
});
fn(G, 'TEXT(value,format_text)', 'vs', 'Formats a value with a number-format code', (v, f) => {
  if (v instanceof CellError) return v;
  if (typeof v === 'boolean') return toText(v);
  const n = typeof v === 'string' ? (parseNumberText(v)?.value ?? v) : (v ?? 0);
  const t = formatValue(n, f).text;
  return /^#{8}$/.test(t) ? ERR.VALUE : t;
});
fn(G, 'VALUE(text)', 'v', 'Number from text', v => { if (v instanceof CellError) return v; if (typeof v === 'number') return v; if (typeof v === 'boolean') return ERR.VALUE; const p = parseNumberText(v ?? '0'); return p ? p.value : ERR.VALUE; });
fn(G, 'NUMBERVALUE(text,[decimal_separator],[group_separator])', 'ss?s?', 'Number from text with given separators', (s, d = '.', g = ',') => {
  let t = s.replace(/\s/g, '');
  if (t === '') return 0;
  const dec = d[0], grp = g[0], cut = t.indexOf(dec);
  if (cut >= 0 && t.slice(cut).includes(grp)) return ERR.VALUE;
  t = t.split(grp).join('').replace(dec, '.');
  const pct = /%*$/.exec(t) as RegExpExecArray;
  const n = Number(t.slice(0, t.length - pct[0].length));
  return Number.isFinite(n) ? n / 100 ** pct[0].length : ERR.VALUE;
});
const group = (x: number, d: number): string => { const { int, frac } = fixedDigits(x, d); return int.replace(/\B(?=(\d{3})+$)/g, ',') + (frac ? '.' + frac : ''); };
fn(G, 'FIXED(number,[decimals],[no_commas])', 'nn?b?', 'Number as text with fixed decimals', (x, d = 2, plain = false) => { d = Math.trunc(d); const r = roundTo(x, d), p = Math.max(0, d); const { int, frac } = fixedDigits(r, p); return (r < 0 ? '-' : '') + (plain ? int + (frac ? '.' + frac : '') : group(r, p)); });
fn(G, 'DOLLAR(number,[decimals])', 'nn?', 'Number as currency text', (x, d = 2) => { d = Math.trunc(d); const r = roundTo(x, d), t = '$' + group(r, Math.max(0, d)); return r < 0 ? `(${t})` : t; });
fn(G, 'T(value)', 'v', 'The value when it is text, else empty text', v => { if (v instanceof CellError) return v; return typeof v === 'string' ? v : ''; });
raw(G, 'CONCAT(text1,[text2],...)', 'Joins text', (a, x) => { const out: string[] = []; for (const v of a) for (const s of x.toMatrix(v).data) out.push(toText(s)); return limit(out.join('')); });
alias('CONCATENATE', 'CONCAT');
raw(G, 'TEXTJOIN(delimiter,ignore_empty,text1,[text2],...)', 'Joins text with delimiters', (a, x) => {
  const d = x.toMatrix(a[0]).data.map(toText), skip = x.bool(a[1]), parts: string[] = [];
  for (const v of a.slice(2)) for (const s of x.toMatrix(v).data) { const t = toText(s); if (!skip || t !== '') parts.push(t); }
  return limit(parts.map((p, i) => (i ? d[(i - 1) % d.length] : '') + p).join(''));
});
/** Positions of delimiters, longest match first at each position. */
function cuts(s: string, ds: string[], fold: boolean): { at: number; len: number }[] {
  const t = fold ? s.toLowerCase() : s, list = ds.map(d => (fold ? d.toLowerCase() : d)).filter(d => d !== '').sort((a, b) => b.length - a.length), out: { at: number; len: number }[] = [];
  for (let i = 0; i < t.length;) { const d = list.find(k => t.startsWith(k, i)); if (d) { out.push({ at: i, len: d.length }); i += d.length; } else i++; }
  return out;
}
const splitBy = (s: string, ds: string[], fold: boolean, skip: boolean): string[] => { let last = 0; const out: string[] = []; for (const c of cuts(s, ds, fold)) { out.push(s.slice(last, c.at)); last = c.at + c.len; } out.push(s.slice(last)); return skip ? out.filter(p => p !== '') : out; };
raw(G, 'TEXTSPLIT(text,col_delimiter,[row_delimiter],[ignore_empty],[match_mode],[pad_with])', 'Splits text into rows and columns', (a, x) => {
  const s = x.text(a[0]), list = (v: typeof a[0]): string[] => (v === undefined ? [] : x.toMatrix(v).data.map(toText));
  const cd = list(a[1]), rd = list(a[2]), skip = x.bool(a[3], false), fold = x.num(a[4], 0) === 1, padV = a[5] === undefined ? ERR.NA : x.scalar(a[5]);
  if (!cd.length && !rd.length) return ERR.VALUE;
  const rows = (rd.length ? splitBy(s, rd, fold, skip) : [s]).map(r => (cd.length ? splitBy(r, cd, fold, skip) : [r]));
  const w = Math.max(...rows.map(r => r.length));
  return rows.length && w ? Matrix.from(rows.map(r => [...r, ...new Array<Scalar>(w - r.length).fill(padV)])) : ERR.CALC;
});
const around = (name: string, before: boolean): void => fn(G, `${name}(text,delimiter,[instance_num],[match_mode],[match_end],[if_not_found])`, 'ssn?n?n?v?', `Text ${before ? 'before' : 'after'} a delimiter`, (s, d, k = 1, m = 0, e = 0, nf = ERR.NA) => {
  k = Math.trunc(k);
  if (k === 0) return ERR.VALUE;
  if (d === '') return (before === (k > 0) ? '' : s);
  const c = cuts(s, [d], m === 1);
  if (e === 1) { if (k > 0) c.push({ at: s.length, len: 0 }); else c.unshift({ at: 0, len: 0 }); }
  const hit = c[k > 0 ? k - 1 : c.length + k];
  return hit ? (before ? s.slice(0, hit.at) : s.slice(hit.at + hit.len)) : nf;
});
around('TEXTBEFORE', true); around('TEXTAFTER', false);
fn(G, 'VALUETOTEXT(value,[format])', 'vn?', 'Value as text; format 1 quotes text', (v, f = 0) => { if (v instanceof CellError) return v.code; return f === 1 && typeof v === 'string' ? `"${v.replace(/"/g, '""')}"` : toText(v); });
raw(G, 'ARRAYTOTEXT(array,[format])', 'Array as text; format 1 is an array constant', (a, x) => { const m = x.toMatrix(a[0]), strict = x.num(a[1], 0) === 1; const t = (s: Scalar): string => (s instanceof CellError ? s.code : strict && typeof s === 'string' ? `"${s.replace(/"/g, '""')}"` : toText(s)); return strict ? `{${m.toRows().map(r => r.map(t).join(',')).join(';')}}` : m.data.map(t).join(', '); });

const compiled = new Map<string, Regex | null>();
function regex(p: string, ci: number): Regex {
  const key = `${ci}:${p}`;
  let r = compiled.get(key);
  if (r === undefined) { try { r = new Regex(p, ci === 1); } catch { r = null; } if (compiled.size > 500) compiled.clear(); compiled.set(key, r); }
  if (!r) throw ERR.VALUE;
  return r;
}
fn(G, 'REGEXTEST(text,pattern,[case_sensitivity])', 'ssn?', 'True when the pattern matches; 1 ignores case', (s, p, c = 0) => regex(p, c).exec(s) !== null);
raw(G, 'REGEXEXTRACT(text,pattern,[return_mode],[case_sensitivity])', 'Matched text: 0 first, 1 all as a column, 2 groups as a row', (a, x) => {
  const s = x.text(a[0]), r = regex(x.text(a[1]), x.num(a[3], 0)), mode = x.num(a[2], 0);
  const cut = (m: (number | undefined)[], g: number): string => (m[g * 2] === undefined ? '' : s.slice(m[g * 2], m[g * 2 + 1]));
  if (mode === 1) { const all = r.all(s); return all.length ? Matrix.column(all.map(m => cut(m, 0))) : ERR.NA; }
  const m = r.exec(s);
  if (!m) return ERR.NA;
  return mode === 2 && r.groups > 1 ? new Matrix(1, r.groups - 1, Array.from({ length: r.groups - 1 }, (_, i) => cut(m, i + 1))) : cut(m, 0);
});
fn(G, 'REGEXREPLACE(text,pattern,replacement,[occurrence],[case_sensitivity])', 'sssn?n?', 'Replaces matches; $1 inserts a group', (s, p, t, k = 0, c = 0) => limit(regex(p, c).replace(s, t, Math.trunc(k))));

const I = 'Information';
const is = (name: string, help: string, f: (v: Scalar) => boolean): void => fn(I, `${name}(value)`, 'v', help, v => f(v));
is('ISBLANK', 'True for a blank cell', v => v === null);
is('ISERROR', 'True for any error', v => v instanceof CellError);
is('ISERR', 'True for any error except #N/A', v => v instanceof CellError && v !== ERR.NA);
is('ISNA', 'True for #N/A', v => v === ERR.NA);
is('ISNUMBER', 'True for a number', v => typeof v === 'number');
is('ISTEXT', 'True for text', v => typeof v === 'string');
is('ISNONTEXT', 'True for anything but text', v => typeof v !== 'string');
is('ISLOGICAL', 'True for a logical', v => typeof v === 'boolean');
fn(I, 'ISEVEN(number)', 'n', 'True for an even integer part', n => Math.trunc(n) % 2 === 0);
fn(I, 'ISODD(number)', 'n', 'True for an odd integer part', n => Math.abs(Math.trunc(n) % 2) === 1);
fn(I, 'N(value)', 'v', 'Number form of a value', v => { if (v instanceof CellError) return v; return typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : 0; });
fn(I, 'NA()', '', 'The error #N/A', () => ERR.NA);
fn(I, 'TYPE(value)', 'v', '1 number, 2 text, 4 logical, 16 error', v => (v instanceof CellError ? 16 : typeof v === 'string' ? 2 : typeof v === 'boolean' ? 4 : 1));
const CODES = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '', '#SPILL!', '', '', '', '', '#CALC!'];
fn(I, 'ERROR.TYPE(error_val)', 'v', 'Number of an error kind', v => (v instanceof CellError && CODES.includes(v.code) ? CODES.indexOf(v.code) + 1 : ERR.NA));
raw(I, 'ISREF(value)', 'True for a reference', a => typeof a[0] === 'object' && a[0] !== null && 'r1' in a[0]);
raw(I, 'ISFORMULA(reference)', 'True when the cell holds a formula', (a, x) => { const r = x.area(a[0]); return x.host.formulaText(r.sheet, r.r1, r.c1) !== null; }, { positional: true });
raw(I, 'FORMULATEXT(reference)', 'Formula of a cell as text', (a, x) => { const r = x.area(a[0]); return x.host.formulaText(r.sheet, r.r1, r.c1) ?? ERR.NA; }, { positional: true, volatile: true });
raw(I, 'SHEETNAME([reference])', 'Name of a sheet', (a, x) => x.host.sheetName(a[0] === undefined ? x.sheet : x.area(a[0]).sheet), { positional: true, volatile: true });
