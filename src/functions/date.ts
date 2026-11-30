import { dateSerial, daysInMonth, isLeap, MAX_SERIAL, serialHms, serialYmd, weekday0 } from '../core/dates.ts';
import { parseNumberText } from '../core/input.ts';
import { CellError, ERR, toNumber, type Scalar, type Value } from '../core/value.ts';
import { fn, raw, type EvalCtx } from '../engine/context.ts';

const G = 'Date';
const ok = (n: number): number => { if (n < 0 || n >= MAX_SERIAL + 1) throw ERR.NUM; return n; };
const day = (n: number): number => Math.floor(ok(n));
fn(G, 'DATE(year,month,day)', 'nnn', 'Serial date; years below 1900 have 1900 added', (y, m, d) => { y = Math.trunc(y); if (y < 0 || y > 9999) return ERR.NUM; return ok(dateSerial(y < 1900 ? y + 1900 : y, Math.trunc(m), Math.trunc(d))); });
fn(G, 'TIME(hour,minute,second)', 'nnn', 'Serial time', (h, m, s) => { const t = Math.trunc(h) * 3600 + Math.trunc(m) * 60 + Math.trunc(s); return t < 0 ? ERR.NUM : (t % 86400) / 86400; });
fn(G, 'YEAR(serial_number)', 'n', 'Year', n => serialYmd(day(n)).y);
fn(G, 'MONTH(serial_number)', 'n', 'Month', n => serialYmd(day(n)).m);
fn(G, 'DAY(serial_number)', 'n', 'Day of the month', n => serialYmd(day(n)).d);
fn(G, 'HOUR(serial_number)', 'n', 'Hour', n => serialHms(ok(n)).h);
fn(G, 'MINUTE(serial_number)', 'n', 'Minute', n => serialHms(ok(n)).mi);
fn(G, 'SECOND(serial_number)', 'n', 'Second', n => serialHms(ok(n)).s);
raw(G, 'TODAY()', 'Current date', (_, x) => Math.floor(serialNow(x)), { volatile: true });
raw(G, 'NOW()', 'Current date and time', (_, x) => serialNow(x), { volatile: true });
const serialNow = (x: EvalCtx): number => { const t = new Date(x.host.now); return dateSerial(t.getFullYear(), t.getMonth() + 1, t.getDate()) + (t.getHours() * 3600 + t.getMinutes() * 60 + t.getSeconds()) / 86400; };
fn(G, 'DATEVALUE(date_text)', 's', 'Serial date from text', s => { const p = parseNumberText(s); return p?.format && /[yd]/.test(p.format) ? Math.floor(p.value) : ERR.VALUE; });
fn(G, 'TIMEVALUE(time_text)', 's', 'Serial time from text', s => { const p = parseNumberText(s); return p?.format && /h/.test(p.format) ? p.value - Math.floor(p.value) : p?.format && /[yd]/.test(p.format) ? 0 : ERR.VALUE; });
fn(G, 'WEEKDAY(serial_number,[return_type])', 'nn?', 'Day of the week', (n, t = 1) => {
  const w = weekday0(day(n));
  if (t === 1 || t === 17) return w + 1;
  if (t === 2 || t === 11) return ((w + 6) % 7) + 1;
  if (t === 3) return (w + 6) % 7;
  return t >= 12 && t <= 16 ? ((w - (t - 10) + 7) % 7) + 1 : ERR.NUM;
});
function isoWeek(n: number): number { const thu = n - ((weekday0(n) + 6) % 7) + 3; return Math.floor((thu - dateSerial(serialYmd(thu).y, 1, 1)) / 7) + 1; }
fn(G, 'ISOWEEKNUM(date)', 'n', 'ISO week number', n => isoWeek(day(n)));
fn(G, 'WEEKNUM(serial_number,[return_type])', 'nn?', 'Week of the year', (n, t = 1) => {
  const d = day(n);
  if (t === 21) return isoWeek(d);
  const start = t === 1 || t === 17 ? 0 : t === 2 || t === 11 ? 1 : t >= 12 && t <= 16 ? t - 10 : -1;
  if (start < 0) return ERR.NUM;
  const jan = dateSerial(serialYmd(d).y, 1, 1);
  return Math.floor((d - jan + ((weekday0(jan) - start + 7) % 7)) / 7) + 1;
});
const addMonths = (n: number, k: number, end: boolean): number => { const { y, m, d } = serialYmd(day(n)); const t = y * 12 + m - 1 + Math.trunc(k), yy = Math.floor(t / 12), mm = (t % 12) + 1, last = daysInMonth(yy, mm); return ok(dateSerial(yy, mm, end ? last : Math.min(d, last))); };
fn(G, 'EDATE(start_date,months)', 'nn', 'Date a number of months away', (n, k) => addMonths(n, k, false));
fn(G, 'EOMONTH(start_date,months)', 'nn', 'Last day of a month', (n, k) => addMonths(n, k, true));
fn(G, 'DAYS(end_date,start_date)', 'nn', 'Days between dates', (a, b) => day(a) - day(b));
function days360(a: number, b: number, euro: boolean): number {
  const p = serialYmd(a), q = serialYmd(b);
  let d1 = p.d, d2 = q.d;
  if (euro) { d1 = Math.min(d1, 30); d2 = Math.min(d2, 30); return (q.y - p.y) * 360 + (q.m - p.m) * 30 + d2 - d1; }
  const endFeb = (y: number, m: number, d: number): boolean => m === 2 && d === daysInMonth(y, m);
  if (endFeb(p.y, p.m, p.d)) d1 = 30;
  if (d1 === 31) d1 = 30;
  let m2 = q.m, y2 = q.y;
  if (d2 === 31) { if (d1 < 30) { d2 = 1; m2++; if (m2 > 12) { m2 = 1; y2++; } } else d2 = 30; }
  return (y2 - p.y) * 360 + (m2 - p.m) * 30 + d2 - d1;
}
fn(G, 'DAYS360(start_date,end_date,[method])', 'nnb?', 'Days on a 360-day year', (a, b, e = false) => days360(day(a), day(b), e));
/** Year fraction under the five day-count bases. */
function yearFrac(s: number, e: number, basis: number): number {
  if (s > e) [s, e] = [e, s];
  const p = serialYmd(s), q = serialYmd(e);
  switch (basis) {
    case 0: {
      let d1 = p.d, d2 = q.d;
      const feb = (v: typeof p): boolean => v.m === 2 && v.d === daysInMonth(v.y, 2);
      if (feb(p) && feb(q)) d2 = 30;
      if (feb(p)) d1 = 30;
      if (d2 === 31 && d1 >= 30) d2 = 30;
      if (d1 === 31) d1 = 30;
      return ((q.y - p.y) * 360 + (q.m - p.m) * 30 + d2 - d1) / 360;
    }
    case 1: {
      if (s === e) return 0;
      const within = q.y === p.y || (q.y === p.y + 1 && (p.m > q.m || (p.m === q.m && p.d >= q.d)));
      let len: number;
      if (within) {
        if (p.y === q.y) len = isLeap(p.y) ? 366 : 365;
        else { const feb29 = isLeap(p.y) ? dateSerial(p.y, 2, 29) : isLeap(q.y) ? dateSerial(q.y, 2, 29) : 0; len = feb29 >= s && feb29 <= e && feb29 > 0 ? 366 : 365; }
      } else { let t = 0; for (let y = p.y; y <= q.y; y++) t += isLeap(y) ? 366 : 365; len = t / (q.y - p.y + 1); }
      return (e - s) / len;
    }
    case 2: return (e - s) / 360;
    case 3: return (e - s) / 365;
    case 4: return days360(s, e, true) / 360;
    default: throw ERR.NUM;
  }
}
fn(G, 'YEARFRAC(start_date,end_date,[basis])', 'nnn?', 'Fraction of a year between dates', (a, b, t = 0) => yearFrac(day(a), day(b), Math.trunc(t)));
fn(G, 'DATEDIF(start_date,end_date,unit)', 'nns', 'Difference in y, m, d, ym, yd or md', (a, b, u) => {
  a = day(a); b = day(b);
  if (a > b) return ERR.NUM;
  const p = serialYmd(a), q = serialYmd(b), months = (q.y - p.y) * 12 + q.m - p.m - (q.d < p.d ? 1 : 0);
  switch (u.toLowerCase()) {
    case 'd': return b - a;
    case 'm': return months;
    case 'y': return Math.floor(months / 12);
    case 'ym': return months % 12;
    case 'md': return q.d >= p.d ? q.d - p.d : b - dateSerial(q.y, q.m - 1, p.d);
    case 'yd': { const y = q.m > p.m || (q.m === p.m && q.d >= p.d) ? q.y : q.y - 1; return b - dateSerial(y, p.m, p.d); }
    default: return ERR.NUM;
  }
});
function weekendMask(v: Scalar | undefined): boolean[] {
  // Index 0 is Monday.
  const m = [false, false, false, false, false, false, false];
  if (v === undefined || v === null) { m[5] = m[6] = true; return m; }
  if (typeof v === 'string') { if (!/^[01]{7}$/.test(v) || v === '1111111') throw ERR.VALUE; return [...v].map(c => c === '1'); }
  const n = Math.trunc(toNumber(v));
  if (n >= 1 && n <= 7) { m[(n + 4) % 7] = m[(n + 5) % 7] = true; return m; }
  if (n >= 11 && n <= 17) { m[(n + 2) % 7] = true; return m; }
  throw ERR.NUM;
}
function holidays(v: Value, x: EvalCtx): Set<number> { const s = new Set<number>(); if (v !== undefined) for (const h of x.toMatrix(v).data) { if (h instanceof CellError) throw h; if (h !== null && h !== '') s.add(day(toNumber(h))); } return s; }
const off = (d: number, m: boolean[], h: Set<number>): boolean => m[(weekday0(d) + 6) % 7] || h.has(d);
function workday(start: number, k: number, m: boolean[], h: Set<number>): number { let d = day(start), n = Math.abs(Math.trunc(k)); const s = k < 0 ? -1 : 1; while (n > 0) { d += s; ok(d); if (!off(d, m, h)) n--; } return d; }
function network(a: number, b: number, m: boolean[], h: Set<number>): number { a = day(a); b = day(b); const s = a <= b ? 1 : -1, lo = Math.min(a, b), hi = Math.max(a, b); let n = 0; for (let d = lo; d <= hi; d++) if (!off(d, m, h)) n++; return n * s; }
raw(G, 'WORKDAY(start_date,days,[holidays])', 'Date a number of working days away', (a, x) => workday(x.num(a[0]), x.num(a[1]), weekendMask(undefined), holidays(a[2], x)));
raw(G, 'WORKDAY.INTL(start_date,days,[weekend],[holidays])', 'Working days with custom weekends', (a, x) => workday(x.num(a[0]), x.num(a[1]), weekendMask(a[2] === undefined ? undefined : x.scalar(a[2])), holidays(a[3], x)));
raw(G, 'NETWORKDAYS(start_date,end_date,[holidays])', 'Working days between dates, inclusive', (a, x) => network(x.num(a[0]), x.num(a[1]), weekendMask(undefined), holidays(a[2], x)));
raw(G, 'NETWORKDAYS.INTL(start_date,end_date,[weekend],[holidays])', 'Working days with custom weekends', (a, x) => network(x.num(a[0]), x.num(a[1]), weekendMask(a[2] === undefined ? undefined : x.scalar(a[2])), holidays(a[3], x)));
