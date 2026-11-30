/** Special functions behind the distributions. */
export function gcd(a: number, b: number): number { while (b) { const t = a % b; a = b; b = t; } return a; }

const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];

export function lgamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  if (x > 20) {
    // Stirling series: relative error far below 1e-15 here.
    const i = 1 / x, i2 = i * i;
    return (x - 0.5) * Math.log(x) - x + 0.91893853320467274178 + i * (1 / 12 - i2 * (1 / 360 - i2 * (1 / 1260 - i2 * (1 / 1680 - i2 * (1 / 1188)))));
  }
  const y = x - 1, t = y + 7.5;
  let s = LANCZOS[0];
  for (let i = 1; i < 9; i++) s += LANCZOS[i] / (y + i);
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(s);
}

export function gamma(x: number): number {
  if (Number.isInteger(x) && x > 0 && x < 172) { let p = 1; for (let i = 2; i < x; i++) p *= i; return p; }
  if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  if (x > 20) return Math.exp(lgamma(x));
  const y = x - 1, t = y + 7.5;
  let s = LANCZOS[0];
  for (let i = 1; i < 9; i++) s += LANCZOS[i] / (y + i);
  return Math.sqrt(2 * Math.PI) * t ** (y + 0.5) * Math.exp(-t) * s;
}

/** Regularised lower incomplete gamma P(a, x) and its complement. */
export function gammaPQ(a: number, x: number): [number, number] {
  if (x <= 0) return [0, 1];
  const front = Math.exp(-x + a * Math.log(x) - lgamma(a));
  if (x < a + 1) {
    let term = 1 / a, sum = term;
    for (let n = 1; n < 5000; n++) { term *= x / (a + n); sum += term; if (Math.abs(term) < Math.abs(sum) * 1e-17) break; }
    return [sum * front, 1 - sum * front];
  }
  let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 5000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return [1 - front * h, front * h];
}

export function erf(x: number): number { return x < 0 ? -erf(-x) : x === 0 ? 0 : gammaPQ(0.5, x * x)[0]; }
export function erfc(x: number): number { return x < 0 ? 2 - erfc(-x) : x === 0 ? 1 : gammaPQ(0.5, x * x)[1]; }

/** Regularised incomplete beta I_x(a, b). */
export function betaI(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaI(1 - x, b, a);
  const front = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log1p(-x)) / a;
  let c = 1, d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < 1e-300 ? 1e-300 : d);
  let h = d;
  for (let m = 1; m < 2000; m++) {
    let aa = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return front * h;
}

export const normCdf = (z: number): number => 0.5 * erfc(-z / Math.SQRT2);
export const normPdf = (z: number): number => Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);

/** Inverse normal: Acklam's rational start, polished with Halley steps. */
export function normInv(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (p > 0.5) return -normInv(1 - p);
  let x: number;
  if (p < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else {
    const q = p - 0.5, r = q * q;
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  for (let i = 0; i < 2; i++) {
    const e = normCdf(x) - p, u = e / normPdf(x);
    x -= u / (1 + (x * u) / 2);
  }
  return x;
}

/** Root of a monotone increasing cdf by bracketing then bisection with secant steps. */
export function invertCdf(cdf: (x: number) => number, p: number, lo: number, hi: number): number {
  if (!Number.isFinite(hi)) { hi = Number.isFinite(lo) ? lo + 1 : 1; let step = 1; while (cdf(hi) < p && hi < 1e300) { step *= 2; hi += step; } }
  if (!Number.isFinite(lo)) { lo = Math.min(hi - 1, -1); let step = 1; while (cdf(lo) > p && lo > -1e300) { step *= 2; lo -= step; } }
  let fl = cdf(lo) - p, fh = cdf(hi) - p;
  for (let i = 0; i < 400 && hi - lo > 1e-16 * Math.max(Math.abs(lo), Math.abs(hi)); i++) {
    let m = i % 3 === 2 || fh === fl ? (lo + hi) / 2 : lo - (fl * (hi - lo)) / (fh - fl);
    if (!(m > lo && m < hi)) m = (lo + hi) / 2;
    if (m === lo || m === hi) break;
    const f = cdf(m) - p;
    if (f === 0) return m;
    if (f < 0) { lo = m; fl = f; } else { hi = m; fh = f; }
  }
  return Math.abs(fl) < Math.abs(fh) ? lo : hi;
}
