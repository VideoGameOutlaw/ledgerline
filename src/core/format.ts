/** Number-format codes: sections, conditions, colours, digit placeholders, fractions, exponents, dates and text. */
import { fixedDigits, generalCell, digits15 } from './decimal.ts';
import { MONTHS, WEEKDAYS, serialYmd, weekday0, MAX_SERIAL } from './dates.ts';
import { CellError, type Scalar } from './value.ts';

type Tok = { k: 'lit'; s: string } | { k: 'dig'; s: string } | { k: 'dot' | 'pct' | 'gen' | 'text' | 'slash' | 'comma' } | { k: 'exp'; s: string } | { k: 'date'; s: string } | { k: 'elapsed'; s: string } | { k: 'ampm'; s: string } | { k: 'fill'; s: string } | { k: 'den'; s: string };
interface Section { toks: Tok[]; color: string | null; cond: { op: string; v: number } | null; isDate: boolean; numeric: boolean }
export interface Formatted { text: string; color: string | null }

const COLORS = ['black', 'blue', 'cyan', 'green', 'magenta', 'red', 'white', 'yellow'];
const cache = new Map<string, Section[]>();

function splitSections(code: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '"') q = !q;
    if (ch === '\\' && !q) { cur += ch + (code[++i] ?? ''); continue; }
    if (ch === ';' && !q) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseSection(src: string): Section {
  const sec: Section = { toks: [], color: null, cond: null, isDate: false, numeric: false };
  const t = sec.toks;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"') { const e = src.indexOf('"', i + 1); const end = e < 0 ? src.length : e; t.push({ k: 'lit', s: src.slice(i + 1, end) }); i = end + 1; continue; }
    if (ch === '\\') { t.push({ k: 'lit', s: src[i + 1] ?? '' }); i += 2; continue; }
    if (ch === '_') { t.push({ k: 'lit', s: ' ' }); i += 2; continue; }
    if (ch === '*') { t.push({ k: 'fill', s: src[i + 1] ?? ' ' }); i += 2; continue; }
    if (ch === '[') {
      const e = src.indexOf(']', i);
      if (e < 0) { t.push({ k: 'lit', s: ch }); i++; continue; }
      const body = src.slice(i + 1, e);
      i = e + 1;
      const low = body.toLowerCase();
      const cond = /^(<=|>=|<>|<|>|=)(-?[\d.]+)$/.exec(body);
      if (COLORS.includes(low)) sec.color = low;
      else if (/^color\s*\d+$/.test(low)) sec.color = COLORS[(Number(low.replace(/\D/g, '')) - 1) % 8] ?? null;
      else if (cond) sec.cond = { op: cond[1], v: Number(cond[2]) };
      else if (/^(h+|m+|s+)$/.test(low)) { t.push({ k: 'elapsed', s: low }); sec.isDate = true; }
      else if (body.startsWith('$')) t.push({ k: 'lit', s: body.slice(1).split('-')[0] });
      continue;
    }
    const rest = src.slice(i);
    if (/^general/i.test(rest)) { t.push({ k: 'gen' }); sec.numeric = true; i += 7; continue; }
    const ap = /^(AM\/PM|A\/P)/i.exec(rest);
    if (ap) { t.push({ k: 'ampm', s: ap[1] }); sec.isDate = true; i += ap[1].length; continue; }
    const ex = /^[eE][+-][0#?]+/.exec(rest);
    if (ex) { t.push({ k: 'exp', s: ex[0] }); sec.numeric = true; i += ex[0].length; continue; }
    if (/[0#?]/.test(ch)) { const m = /^[0#?]+/.exec(rest) as RegExpExecArray; t.push({ k: 'dig', s: m[0] }); sec.numeric = true; i += m[0].length; continue; }
    if (/[ymdhsYMDHS]/.test(ch)) { const m = new RegExp(`^${ch}+`, 'i').exec(rest) as RegExpExecArray; t.push({ k: 'date', s: m[0].toLowerCase() }); sec.isDate = true; i += m[0].length; continue; }
    if (ch === '.') t.push({ k: 'dot' });
    else if (ch === ',') t.push({ k: 'comma' });
    else if (ch === '%') t.push({ k: 'pct' });
    else if (ch === '@') t.push({ k: 'text' });
    else if (ch === '/') t.push({ k: 'slash' });
    else t.push({ k: 'lit', s: ch });
    i++;
  }
  if (sec.isDate) {
    for (let j = 0; j < t.length; j++) {
      const a = t[j];
      if (a.k === 'slash') t[j] = { k: 'lit', s: '/' };
      else if (a.k === 'comma') t[j] = { k: 'lit', s: ',' };
      else if (a.k === 'dot') {
        const n = t[j + 1];
        if (n?.k !== 'dig') t[j] = { k: 'lit', s: '.' };
      } else if (a.k === 'date' && /^m{1,2}$/.test(a.s)) {
        const clock = (x: Tok): boolean => x.k === 'date' || x.k === 'elapsed';
        const before = t.slice(0, j).filter(clock).at(-1), after = t.slice(j + 1).find(clock);
        if ((before && 's' in before && before.s[0] === 'h') || (after && 's' in after && after.s[0] === 's')) t[j] = { k: 'date', s: a.s.length === 1 ? 'n' : 'nn' };
      }
    }
  } else {
    const sl = t.findIndex(x => x.k === 'slash');
    if (sl > 0) {
      const den = t[sl + 1];
      if (den && (den.k === 'dig' || den.k === 'lit')) {
        let s = den.s, j = sl + 2;
        while (den.k === 'lit' && t[j]?.k === 'lit' && /^\d$/.test((t[j] as { s: string }).s)) { s += (t[j] as { s: string }).s; j++; }
        t.splice(sl + 1, j - sl - 1, { k: 'den', s });
      } else t[sl] = { k: 'lit', s: '/' };
    }
  }
  return sec;
}

function sections(code: string): Section[] {
  let s = cache.get(code);
  if (!s) { s = splitSections(code).map(parseSection); cache.set(code, s); }
  return s;
}

function pick(secs: Section[], v: number): { sec: Section | null; abs: boolean } {
  const test = (c: { op: string; v: number }): boolean => {
    switch (c.op) { case '<': return v < c.v; case '>': return v > c.v; case '<=': return v <= c.v; case '>=': return v >= c.v; case '=': return v === c.v; default: return v !== c.v; }
  };
  const nums = secs.length > 3 ? secs.slice(0, 3) : secs;
  if (nums.some(s => s.cond)) {
    for (let i = 0; i < nums.length; i++) {
      const s = nums[i];
      if (s.cond ? test(s.cond) : i === nums.length - 1 || (i === 1 && v < 0)) return { sec: s, abs: i > 0 && !s.cond ? v < 0 && i === 1 : false };
    }
    return { sec: null, abs: false };
  }
  if (nums.length === 1) return { sec: nums[0], abs: false };
  if (v < 0) return { sec: nums[1], abs: true };
  if (v === 0 && nums.length > 2) return { sec: nums[2], abs: true };
  return { sec: nums[0], abs: false };
}

const pad = (n: number, w: number): string => String(n).padStart(w, '0');

function dateText(sec: Section, v: number): string | null {
  if (v < 0 || v > MAX_SERIAL + 1) return null;
  const subTok = sec.toks.findIndex(t => t.k === 'dig');
  const sub = subTok > 0 ? (sec.toks[subTok] as { s: string }).s.length : 0;
  const unit = 86400 * 10 ** sub;
  const total = Math.round(v * unit);
  const day = Math.floor(total / unit);
  const secs = (total - day * unit) / 10 ** sub;
  const ymd = serialYmd(day);
  const h = Math.floor(secs / 3600), mi = Math.floor(secs / 60) % 60, s = Math.floor(secs % 60 + 1e-9);
  const pm = sec.toks.some(t => t.k === 'ampm');
  let out = '';
  for (const t of sec.toks) {
    switch (t.k) {
      case 'lit': out += t.s; break;
      case 'ampm': out += t.s.length > 3 ? (h < 12 ? 'AM' : 'PM') : h < 12 ? 'A' : 'P'; break;
      case 'elapsed': {
        const all = total / 10 ** sub;
        const q = t.s[0] === 'h' ? all / 3600 : t.s[0] === 'm' ? all / 60 : all;
        out += pad(Math.floor(q + 1e-9), t.s.length);
        break;
      }
      case 'dot': out += '.'; break;
      case 'dig': out += pad(Math.round((secs - Math.floor(secs + 1e-9)) * 10 ** sub), sub); break;
      case 'date': {
        const w = t.s.length;
        switch (t.s[0]) {
          case 'y': out += w <= 2 ? pad(ymd.y % 100, 2) : pad(ymd.y, 4); break;
          case 'm': out += w === 1 ? ymd.m : w === 2 ? pad(ymd.m, 2) : w === 3 ? MONTHS[ymd.m - 1].slice(0, 3) : w === 4 ? MONTHS[ymd.m - 1] : MONTHS[ymd.m - 1][0]; break;
          case 'd': out += w === 1 ? ymd.d : w === 2 ? pad(ymd.d, 2) : w === 3 ? WEEKDAYS[weekday0(day)].slice(0, 3) : WEEKDAYS[weekday0(day)]; break;
          case 'h': { const hh = pm ? (h % 12 === 0 ? 12 : h % 12) : h; out += w === 1 ? hh : pad(hh, 2); break; }
          case 'n': out += w === 1 ? mi : pad(mi, 2); break;
          case 's': out += w === 1 ? s : pad(s, 2); break;
        }
        break;
      }
      default: break;
    }
  }
  return out;
}

function approxFraction(x: number, maxDen: number): [number, number] {
  let best: [number, number] = [Math.round(x), 1];
  let err = Math.abs(x - best[0]);
  for (let d = 2; d <= maxDen && err > 1e-12; d++) {
    const n = Math.round(x * d), e = Math.abs(x - n / d);
    if (e < err - 1e-15) { err = e; best = [n, d]; }
  }
  return best;
}

/** Fills digit placeholders right to left; extra leading digits go in front of the first. */
function fillInt(masks: string, digits: string): string[] {
  const slots = [...masks];
  const out = new Array<string>(slots.length).fill('');
  const d = digits === '0' ? '' : digits;
  let p = d.length - 1;
  for (let i = slots.length - 1; i >= 0; i--) {
    if (p >= 0) out[i] = d[p--];
    else out[i] = slots[i] === '0' ? '0' : slots[i] === '?' ? ' ' : '';
  }
  if (p >= 0 && out.length) out[0] = d.slice(0, p + 1) + out[0];
  return out;
}

function numberText(sec: Section, input: number): string {
  const t = sec.toks;
  let v = Math.abs(input);
  for (const x of t) if (x.k === 'pct') v *= 100;
  const slash = t.findIndex(x => x.k === 'slash');
  if (slash > 0) return fractionText(sec, v, slash);
  const dot = t.findIndex(x => x.k === 'dot'), exp = t.findIndex(x => x.k === 'exp');
  const endInt = dot >= 0 ? dot : exp >= 0 ? exp : t.length;
  const intIdx: number[] = [];
  let intMask = '', fracMask = '', thousands = false;
  let lastDig = -1;
  t.forEach((x, i) => { if (x.k === 'dig' && (exp < 0 || i < exp)) lastDig = i; });
  t.forEach((x, i) => {
    if (x.k === 'dig' && i < endInt) { intMask += x.s; intIdx.push(i); }
    else if (x.k === 'dig' && dot >= 0 && i > dot && (exp < 0 || i < exp)) fracMask += x.s;
    else if (x.k === 'comma') {
      if (i < lastDig && i < endInt && intIdx.length) thousands = true;
      else if (intIdx.length && i > 0 && (i === lastDig + 1 || t[i - 1].k === 'comma') || (dot >= 0 && i === dot - 1)) v /= 1000;
    }
  });
  let e10 = 0;
  if (exp >= 0 && v !== 0) {
    const w = Math.max(1, intMask.length);
    e10 = digits15(v).exp;
    e10 = intMask.includes('#') || intMask.length > 1 ? Math.floor(e10 / w) * w : e10;
    let scaled = Number(v.toExponential(14).replace(/e.*/, '')) * 10 ** (digits15(v).exp - e10);
    if (Number(fixedDigits(scaled, fracMask.length).int) >= 10 ** w) { e10 += w; scaled /= 10 ** w; }
    v = scaled;
  }
  const { int, frac } = fixedDigits(v, fracMask.length);
  const intOut = fillInt(intMask, int);
  if (thousands) {
    const flat = intOut.join('');
    let seen = 0;
    const need = flat.replace(/^\s+/, '').length;
    for (let i = intOut.length - 1; i >= 0; i--) {
      let s = '';
      for (let j = intOut[i].length - 1; j >= 0; j--) {
        s = intOut[i][j] + s;
        seen++;
        if (seen % 3 === 0 && seen < need) s = ',' + s;
      }
      intOut[i] = s;
    }
  }
  let fracOut = '';
  let keep = false;
  for (let i = fracMask.length - 1; i >= 0; i--) {
    if (fracMask[i] === '0' || frac[i] !== '0') keep = true;
    fracOut = (keep ? frac[i] : fracMask[i] === '?' ? ' ' : '') + fracOut;
  }
  let out = '', ip = 0, fp = 0;
  t.forEach((x, i) => {
    switch (x.k) {
      case 'lit': out += x.s; break;
      case 'gen': out += generalCell(v); break;
      case 'pct': out += '%'; break;
      case 'dot': out += '.'; break;
      case 'dig':
        if (i < endInt) { out += intOut.slice(ip, ip + x.s.length).join(''); ip += x.s.length; }
        else if (dot >= 0 && (exp < 0 || i < exp)) { out += fracOut.slice(fp, fp + x.s.length); fp += x.s.length; }
        break;
      case 'exp': out += 'E' + (e10 < 0 ? '-' : x.s[1] === '+' ? '+' : '') + pad(Math.abs(e10), x.s.length - 2); break;
      default: break;
    }
  });
  return out;
}

function fractionText(sec: Section, v: number, slash: number): string {
  const t = sec.toks;
  const den = t[slash + 1] as { s: string };
  const numIdx = slash - 1;
  const whole = t.findIndex((x, i) => x.k === 'dig' && i < numIdx);
  const ip = whole >= 0 ? Math.floor(v) : 0;
  const frac = v - ip;
  const fixed = /^\d+$/.test(den.s) && !/^0+$/.test(den.s) ? Number(den.s) : 0;
  let [n, d] = fixed ? [Math.round(frac * fixed), fixed] : approxFraction(frac, 10 ** den.s.length - 1);
  let w = ip;
  if (whole >= 0 && n === d) { w++; n = 0; d = fixed || 1; }
  let out = '';
  const hide = whole >= 0 && n === 0;
  t.forEach((x, i) => {
    if (x.k === 'lit') out += x.s;
    else if (i === whole) out += w === 0 && !hide && !(x as { s: string }).s.includes('0') ? '' : String(w);
    else if (i === numIdx && x.k === 'dig') out += hide ? ' '.repeat(x.s.length) : String(n).padStart(x.s.length, ' ');
    else if (i === slash) out += hide ? ' ' : '/';
    else if (i === slash + 1) out += hide ? ' '.repeat(den.s.length) : String(d).padEnd(den.s.length, ' ');
    else if (x.k === 'pct') out += '%';
  });
  return out;
}

export function formatValue(v: Scalar, code: string): Formatted {
  if (v === null) return { text: '', color: null };
  if (v instanceof CellError) return { text: v.code, color: null };
  if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', color: null };
  const secs = sections(code || 'General');
  if (typeof v === 'string') {
    const sec = secs.length > 3 ? secs[3] : secs.find(s => s.toks.some(t => t.k === 'text'));
    if (!sec) return { text: v, color: null };
    return { text: sec.toks.map(t => (t.k === 'text' ? v : t.k === 'lit' ? t.s : '')).join(''), color: sec.color };
  }
  const { sec, abs } = pick(secs, v);
  if (!sec) return { text: '########', color: null };
  if (sec.isDate) {
    const s = dateText(sec, v);
    return { text: s ?? '########', color: sec.color };
  }
  if (!sec.numeric && sec.toks.some(t => t.k === 'text')) return { text: sec.toks.map(t => (t.k === 'text' ? generalCell(v) : t.k === 'lit' ? t.s : '')).join(''), color: sec.color };
  let text = numberText(sec, v);
  if (v < 0 && !abs) {
    const shown = /[1-9]/.test(text) || sec.toks.some(t => t.k === 'gen');
    if (shown && sec.numeric) text = '-' + text;
  }
  return { text, color: sec.color };
}

/** True when the code shows a date or time, used for input echo and axis labels. */
export const isDateFormat = (code: string): boolean => sections(code)[0].isDate;
