/** DEFLATE (RFC 1951) written from scratch: hash-chain LZ77 with dynamic Huffman blocks, and a full inflater. */
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

class BitWriter {
  private buf = new Uint8Array(1024);
  private n = 0;
  private bits = 0;
  private count = 0;
  put(v: number, w: number): void {
    this.bits |= v << this.count;
    this.count += w;
    while (this.count >= 8) { this.byte(this.bits & 255); this.bits >>>= 8; this.count -= 8; }
  }
  private byte(b: number): void {
    if (this.n === this.buf.length) { const big = new Uint8Array(this.n * 2); big.set(this.buf); this.buf = big; }
    this.buf[this.n++] = b;
  }
  done(): Uint8Array { if (this.count > 0) this.byte(this.bits & 255); return this.buf.slice(0, this.n); }
}

/** Length-limited Huffman code lengths by package-merge. */
function codeLengths(freq: number[], max: number): number[] {
  const syms = freq.map((f, i) => ({ f, i })).filter(s => s.f > 0).sort((a, b) => a.f - b.f);
  const out = new Array<number>(freq.length).fill(0);
  if (syms.length === 0) return out;
  if (syms.length === 1) { out[syms[0].i] = 1; return out; }
  type Pack = { f: number; s: number[] };
  const base: Pack[] = syms.map(s => ({ f: s.f, s: [s.i] }));
  let prev: Pack[] = [];
  for (let l = 0; l < max; l++) {
    const pairs: Pack[] = [];
    for (let i = 0; i + 1 < prev.length; i += 2) pairs.push({ f: prev[i].f + prev[i + 1].f, s: prev[i].s.concat(prev[i + 1].s) });
    prev = [...base, ...pairs].sort((a, b) => a.f - b.f);
  }
  for (const p of prev.slice(0, 2 * syms.length - 2)) for (const s of p.s) out[s]++;
  return out;
}

function codes(lengths: number[]): number[] {
  const count = new Array<number>(16).fill(0), next = new Array<number>(16).fill(0);
  for (const l of lengths) if (l) count[l]++;
  for (let b = 1, c = 0; b < 16; b++) { c = (c + (b > 1 ? count[b - 1] : 0)) << 1; next[b] = c; }
  return lengths.map(l => { if (!l) return 0; let c = next[l]++, r = 0; for (let i = 0; i < l; i++) { r = (r << 1) | (c & 1); c >>= 1; } return r; });
}

const lenCode = (n: number): number => { let i = 28; while (LEN_BASE[i] > n) i--; return i; };
const distCode = (n: number): number => { let i = 29; while (DIST_BASE[i] > n) i--; return i; };

const WINDOW = 32768, BLOCK = 32768;

export function deflate(src: Uint8Array): Uint8Array {
  const w = new BitWriter();
  const head = new Int32Array(65536).fill(-1), prev = new Int32Array(WINDOW).fill(-1);
  const hash = (i: number): number => ((src[i] << 10) ^ (src[i + 1] << 5) ^ src[i + 2]) & 65535;
  const insert = (i: number): void => { if (i + 2 < src.length) { const h = hash(i); prev[i & (WINDOW - 1)] = head[h]; head[h] = i; } };
  let i = 0;
  do {
    const toks: number[] = [];
    const lit = new Array<number>(286).fill(0), dist = new Array<number>(30).fill(0);
    while (i < src.length && toks.length < BLOCK) {
      let best = 0, bestD = 0;
      if (i + 2 < src.length) {
        const maxLen = Math.min(258, src.length - i);
        for (let j = head[hash(i)], chain = 0; j >= 0 && i - j <= WINDOW - 1 && chain < 48; chain++) {
          if (best === 0 || src[j + best] === src[i + best]) {
            let n = 0;
            while (n < maxLen && src[j + n] === src[i + n]) n++;
            if (n > best) { best = n; bestD = i - j; if (n === maxLen) break; }
          }
          const p = prev[j & (WINDOW - 1)];
          if (p >= j) break;
          j = p;
        }
      }
      if (best >= 4 || (best === 3 && bestD < 4096)) {
        toks.push(best | (bestD << 9));
        lit[257 + lenCode(best)]++;
        dist[distCode(bestD)]++;
        for (let k = 0; k < best; k++) insert(i + k);
        i += best;
      } else { toks.push(-1 - src[i]); lit[src[i]]++; insert(i); i++; }
    }
    lit[256] = 1;
    if (!dist.some(d => d > 0)) dist[0] = 1;
    const ll = codeLengths(lit, 15), dl = codeLengths(dist, 15);
    let nl = 286, nd = 30;
    while (nl > 257 && !ll[nl - 1]) nl--;
    while (nd > 1 && !dl[nd - 1]) nd--;
    const seq = [...ll.slice(0, nl), ...dl.slice(0, nd)], rle: [number, number, number][] = [];
    for (let k = 0; k < seq.length;) {
      let n = 1;
      while (k + n < seq.length && seq[k + n] === seq[k]) n++;
      const v = seq[k];
      if (v === 0 && n >= 3) { const m = Math.min(n, 138); rle.push(m < 11 ? [17, m - 3, 3] : [18, m - 11, 7]); k += m; }
      else if (v !== 0 && n >= 4) { rle.push([v, 0, 0]); const m = Math.min(n - 1, 6); rle.push([16, m - 3, 2]); k += m + 1; }
      else { rle.push([v, 0, 0]); k++; }
    }
    const cf = new Array<number>(19).fill(0);
    for (const t of rle) cf[t[0]]++;
    const cl = codeLengths(cf, 7), cc = codes(cl);
    let nc = 19;
    while (nc > 4 && !cl[ORDER[nc - 1]]) nc--;
    w.put(i >= src.length ? 1 : 0, 1);
    w.put(2, 2);
    w.put(nl - 257, 5); w.put(nd - 1, 5); w.put(nc - 4, 4);
    for (let k = 0; k < nc; k++) w.put(cl[ORDER[k]], 3);
    for (const [s, e, b] of rle) { w.put(cc[s], cl[s]); if (b) w.put(e, b); }
    const lc = codes(ll), dc = codes(dl);
    for (const t of toks) {
      if (t < 0) { const s = -1 - t; w.put(lc[s], ll[s]); continue; }
      const n = t & 511, d = t >> 9, a = lenCode(n), b = distCode(d);
      w.put(lc[257 + a], ll[257 + a]); w.put(n - LEN_BASE[a], LEN_EXTRA[a]);
      w.put(dc[b], dl[b]); w.put(d - DIST_BASE[b], DIST_EXTRA[b]);
    }
    w.put(lc[256], ll[256]);
  } while (i < src.length);
  return w.done();
}

interface Huff { count: Uint16Array; symbol: Uint16Array }
function huff(lengths: number[]): Huff {
  const count = new Uint16Array(16), symbol = new Uint16Array(lengths.length), off = new Uint16Array(16);
  for (const l of lengths) count[l]++;
  count[0] = 0;
  for (let i = 1; i < 16; i++) off[i] = off[i - 1] + count[i - 1];
  lengths.forEach((l, s) => { if (l) symbol[off[l]++] = s; });
  return { count, symbol };
}
const FIXED_L = huff([...new Array<number>(144).fill(8), ...new Array<number>(112).fill(9), ...new Array<number>(24).fill(7), ...new Array<number>(8).fill(8)]);
const FIXED_D = huff(new Array<number>(30).fill(5));

export function inflate(src: Uint8Array, limit = 512 * 1024 * 1024): Uint8Array {
  let out = new Uint8Array(Math.max(1024, src.length * 4)), n = 0, p = 0, buf = 0, cnt = 0;
  const bits = (k: number): number => {
    while (cnt < k) { if (p >= src.length) throw new Error('deflate stream ends early'); buf |= src[p++] << cnt; cnt += 8; }
    const v = buf & ((1 << k) - 1);
    buf >>>= k; cnt -= k;
    return v;
  };
  const sym = (h: Huff): number => {
    let code = 0, first = 0, index = 0;
    for (let l = 1; l < 16; l++) { code |= bits(1); const c = h.count[l]; if (code - first < c) return h.symbol[index + code - first]; index += c; first = (first + c) << 1; code <<= 1; }
    throw new Error('bad Huffman code');
  };
  const push = (b: number): void => { if (n === out.length) { if (n >= limit) throw new Error('too large'); const big = new Uint8Array(n * 2); big.set(out); out = big; } out[n++] = b; };
  let last = false;
  while (!last) {
    last = bits(1) === 1;
    const type = bits(2);
    if (type === 0) {
      buf = 0; cnt = 0;
      const len = src[p] | (src[p + 1] << 8), inv = src[p + 2] | (src[p + 3] << 8);
      if (((len ^ inv) & 0xffff) !== 0xffff) throw new Error('bad stored block');
      p += 4;
      for (let k = 0; k < len; k++) push(src[p++]);
      continue;
    }
    if (type === 3) throw new Error('bad block type');
    let lh = FIXED_L, dh = FIXED_D;
    if (type === 2) {
      const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = new Array<number>(19).fill(0);
      for (let k = 0; k < nc; k++) cl[ORDER[k]] = bits(3);
      const ch = huff(cl), ls: number[] = [];
      while (ls.length < nl + nd) {
        const s = sym(ch);
        if (s < 16) ls.push(s);
        else { const v = s === 16 ? (ls.at(-1) ?? 0) : 0, m = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); for (let k = 0; k < m; k++) ls.push(v); }
      }
      lh = huff(ls.slice(0, nl)); dh = huff(ls.slice(nl, nl + nd));
    }
    for (;;) {
      const s = sym(lh);
      if (s < 256) { push(s); continue; }
      if (s === 256) break;
      const len = LEN_BASE[s - 257] + bits(LEN_EXTRA[s - 257]), d = sym(dh), dist = DIST_BASE[d] + bits(DIST_EXTRA[d]);
      if (dist > n) throw new Error('bad distance');
      for (let k = 0; k < len; k++) push(out[n - dist]);
    }
  }
  return out.slice(0, n);
}
