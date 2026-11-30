/**
 * Decimal-aware rounding and display. A double is first read as its 15 significant
 * decimal digits, the precision a spreadsheet shows, and rounded half away from zero
 * on that digit string, so 1.005 to two places is 1.01 and not 1.00.
 */
export interface Digits { digits: string; exp: number }

/** |x| = d.ddd... x 10^exp with 15 digits. */
export function digits15(x: number): Digits {
  const [m, e] = Math.abs(x).toExponential(14).split('e');
  return { digits: m.replace('.', ''), exp: Number(e) };
}

function increment(s: string): string {
  let i = s.length - 1;
  let out = '';
  while (i >= 0 && s[i] === '9') { out = '0' + out; i--; }
  return i < 0 ? '1' + out : s.slice(0, i) + String(Number(s[i]) + 1) + out;
}

/** Digits of |x| with exactly `places` fraction digits (places may be negative). */
export function fixedDigits(x: number, places: number): { int: string; frac: string } {
  const { digits, exp } = digits15(x);
  const cut = exp + 1 + places;
  let all: string;
  if (cut < 0) all = '0';
  else if (cut >= digits.length) all = digits + '0'.repeat(cut - digits.length);
  else {
    all = digits.slice(0, cut) || '0';
    if (digits[cut] >= '5') all = increment(all);
  }
  if (places < 0) { all = all + '0'.repeat(-places); places = 0; }
  all = all.padStart(places + 1, '0');
  const int = all.slice(0, all.length - places).replace(/^0+(?=\d)/, '');
  return { int, frac: places ? all.slice(all.length - places) : '' };
}

export function roundTo(x: number, places: number): number {
  if (x === 0 || places > 300) return x;
  const { int, frac } = fixedDigits(x, Math.trunc(places));
  return Number((x < 0 ? '-' : '') + int + (frac ? '.' + frac : '')) + 0;
}

/** Truncation toward zero at `places` decimals, on the 15-digit reading. */
export function truncTo(x: number, places: number): number {
  const { digits, exp } = digits15(x);
  const cut = exp + 1 + Math.trunc(places);
  if (cut <= 0) return 0;
  if (cut >= digits.length) return x;
  return (Number(digits.slice(0, cut) + 'e' + (exp + 1 - cut)) * (x < 0 ? -1 : 1)) + 0;
}

export function roundUpTo(x: number, places: number): number {
  const t = truncTo(x, places);
  const { digits, exp } = digits15(x);
  const cut = exp + 1 + Math.trunc(places);
  if (x === 0 || (cut >= 0 && !/[1-9]/.test(digits.slice(cut)))) return t;
  const step = Number('1e' + -Math.trunc(places));
  return roundTo(t + (x < 0 ? -step : step), places);
}

/** Text form used by & and by text functions: up to 15 digits, exponent outside 1E-10..1E21. */
export function generalText(x: number): string {
  if (x === 0) return '0';
  const { digits, exp } = digits15(x);
  const d = digits.replace(/0+$/, '');
  const sign = x < 0 ? '-' : '';
  if (exp >= 21 || exp < -10) {
    const a = Math.abs(exp);
    return `${sign}${d[0]}${d.length > 1 ? '.' + d.slice(1) : ''}E${exp < 0 ? '-' : '+'}${a < 10 ? '0' + a : a}`;
  }
  if (exp < 0) return sign + '0.' + '0'.repeat(-exp - 1) + d;
  if (d.length <= exp + 1) return sign + d + '0'.repeat(exp + 1 - d.length);
  return sign + d.slice(0, exp + 1) + '.' + d.slice(exp + 1);
}

/** The General cell format: at most `width` characters of significance (11 in a default cell). */
export function generalCell(x: number, width = 11): string {
  const full = generalText(x);
  if (full.length <= width) return full;
  const { exp } = digits15(x);
  const sign = x < 0 ? 1 : 0;
  if (exp >= -5 && exp < width - sign) {
    const places = Math.max(0, width - sign - Math.max(exp, 0) - 2);
    const t = fixedDigits(x, places);
    const frac = t.frac.replace(/0+$/, '');
    return (x < 0 ? '-' : '') + t.int + (frac ? '.' + frac : '');
  }
  const mant = Math.abs(x).toExponential(Math.max(0, width - sign - 6)).split('e');
  const m = mant[0].includes('.') ? mant[0].replace(/0+$/, '').replace(/\.$/, '') : mant[0];
  const e = Number(mant[1]);
  return `${x < 0 ? '-' : ''}${m}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
}
