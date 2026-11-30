/** ZIP container reading and writing (stored and deflated entries, no encryption, no ZIP64). */
import { crc32, deflate, inflate } from './deflate.ts';

export type Files = Map<string, Uint8Array>;

export function zip(files: Files): Uint8Array {
  const parts: Uint8Array[] = [], dir: Uint8Array[] = [];
  let off = 0;
  for (const [name, data] of files) {
    const nm = new TextEncoder().encode(name), packed = deflate(data), store = packed.length >= data.length, body = store ? data : packed;
    const head = (sig: number, extra: number): DataView => {
      const v = new DataView(new ArrayBuffer(extra));
      v.setUint32(0, sig, true);
      const o = sig === 0x04034b50 ? 4 : 6;
      if (o === 6) v.setUint16(4, 20, true);
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 4, store ? 0 : 8, true);
      v.setUint16(o + 6, 0, true); v.setUint16(o + 8, 0x5821, true);
      v.setUint32(o + 10, crc32(data), true); v.setUint32(o + 14, body.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, nm.length, true);
      return v;
    };
    const local = head(0x04034b50, 30), central = head(0x02014b50, 46);
    central.setUint32(42, off, true);
    parts.push(new Uint8Array(local.buffer), nm, body);
    dir.push(new Uint8Array(central.buffer), nm);
    off += 30 + nm.length + body.length;
  }
  const size = dir.reduce((s, d) => s + d.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.size, true); end.setUint16(10, files.size, true); end.setUint32(12, size, true); end.setUint32(16, off, true);
  const all = [...parts, ...dir, new Uint8Array(end.buffer)], out = new Uint8Array(off + size + 22);
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

export function unzip(b: Uint8Array): Files {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  const out: Files = new Map();
  let p = v.getUint32(e + 16, true);
  for (let k = v.getUint16(e + 10, true); k > 0; k--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('bad central directory');
    const method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
    const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = b.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error('unsupported compression');
    const data = method === 0 ? raw.slice() : inflate(raw);
    if (crc32(data) !== crc) throw new Error(`checksum mismatch in ${name}`);
    out.set(name, data);
    p += 46 + nl + xl + cl;
  }
  return out;
}
