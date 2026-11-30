/**
 * Compiles numeric fill formulas to WebAssembly with a hand-written encoder. A kernel
 * reads packed f64 columns, one per distinct reference, and writes one f64 per row.
 * Every intermediate is folded into an accumulator as x*0, so any overflow, division
 * by zero or domain error makes that row NaN; such rows are re-evaluated by closures,
 * which produce the exact error value.
 */
import type { BinOp, Node, RefPart } from '../core/ast.ts';

export const BATCH = 1024;

export interface KernelInput { sheet: number | null; p: RefPart }
export interface Kernel {
  inputs: KernelInput[];
  /** Blank inputs may be read as zero (false when MIN or MAX would skip them). */
  blankIsZero: boolean;
  run(n: number): void;
  input(k: number): Float64Array;
  output: Float64Array;
  bytes: number;
}

const uleb = (n: number): number[] => { const out: number[] = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; out.push(b); } while (n); return out; };
const sleb = (n: number): number[] => { const out: number[] = []; for (;;) { const b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && b & 64)) { out.push(b); return out; } out.push(b | 128); } };
const f64 = (n: number): number[] => [...new Uint8Array(new Float64Array([n]).buffer)];
const vec = (items: number[][]): number[] => [...uleb(items.length), ...items.flat()];
const section = (id: number, body: number[]): number[] => [id, ...uleb(body.length), ...body];
const name = (s: string): number[] => { const b = [...new TextEncoder().encode(s)]; return [...uleb(b.length), ...b]; };

const I32 = 0x7f, F64 = 0x7c;
const IMPORTS = ['pow', 'sin', 'cos', 'tan', 'exp', 'ln', 'log10', 'atan'] as const;
type Import = (typeof IMPORTS)[number];
const HOST: Record<Import, (a: number, b: number) => number> = {
  pow: (a, b) => (a === 0 && b <= 0 ? NaN : a ** b), sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp,
  ln: a => (a > 0 ? Math.log(a) : NaN), log10: a => (a > 0 ? Math.log10(a) : NaN), atan: Math.atan,
};
const UNARY: Record<string, Import> = { SIN: 'sin', COS: 'cos', TAN: 'tan', EXP: 'exp', LN: 'ln', LOG10: 'log10', ATAN: 'atan' };

// Locals: 0 param n (i32), 1 i (i32 byte offset), 2 acc (f64), 3 temp (f64)
const ACC = 2, T = 3;

class Emitter {
  inputs: KernelInput[] = [];
  strict = false;
  ops = 0;
  private keys = new Map<string, number>();

  ref(n: Extract<Node, { t: 'ref' }>): number[] {
    const k = `${n.sheet}|${n.p.r},${n.p.c},${n.p.ra},${n.p.ca}`;
    let i = this.keys.get(k);
    if (i === undefined) { i = this.inputs.length; this.keys.set(k, i); this.inputs.push({ sheet: n.sheet, p: n.p }); }
    return [0x20, 1, 0x2b, 3, ...uleb(i * BATCH * 8)];
  }

  /** Records the value on the stack in the error accumulator and leaves it there. */
  private guard(code: number[]): number[] { return [...code, 0x22, T, 0x44, ...f64(0), 0xa2, 0x20, ACC, 0xa0, 0x21, ACC, 0x20, T]; }

  num(n: Node): number[] | null {
    switch (n.t) {
      case 'lit': return typeof n.v === 'number' ? [0x44, ...f64(n.v)] : null;
      case 'ref': return this.ref(n);
      case 'un': {
        if (n.op === '@') return null;
        const x = this.num(n.x);
        if (!x) return null;
        this.ops++;
        return n.op === '-' ? [...x, 0x9a] : n.op === '%' ? this.guard([...x, 0x44, ...f64(100), 0xa3]) : x;
      }
      case 'bin': {
        const code: Partial<Record<BinOp, number[]>> = { '+': [0xa0], '-': [0xa1], '*': [0xa2], '/': [0xa3], '^': [0x10, 0] };
        const op = code[n.op];
        if (!op) return null;
        const a = this.num(n.a), b = a && this.num(n.b);
        if (!a || !b) return null;
        this.ops++;
        return this.guard([...a, ...b, ...op]);
      }
      case 'call': return this.call(n);
      default: return null;
    }
  }

  private call(n: Extract<Node, { t: 'call' }>): number[] | null {
    const a = n.args;
    this.ops++;
    if (n.name === 'IF' && a.length === 3) {
      const c = this.cond(a[0]), x = c && this.num(a[1]), y = x && this.num(a[2]);
      return c && x && y ? [...c, 0x04, F64, ...x, 0x05, ...y, 0x0b] : null;
    }
    if (n.name === 'PI' && a.length === 0) return [0x44, ...f64(Math.PI)];
    if ((n.name === 'MIN' || n.name === 'MAX') && a.length > 0 && a.every(x => x.t !== 'missing')) {
      this.strict = true;
      let out: number[] | null = null;
      for (const x of a) {
        const c = this.num(x);
        if (!c) return null;
        out = out ? [...out, ...c, n.name === 'MIN' ? 0xa4 : 0xa5] : c;
      }
      return out;
    }
    if (n.name === 'POWER' && a.length === 2) return this.num({ t: 'bin', op: '^', a: a[0], b: a[1] });
    if (a.length !== 1) return null;
    const simple: Record<string, number[]> = { ABS: [0x99], SQRT: [0x9f], INT: [0x9c] };
    const op = simple[n.name] ?? (UNARY[n.name] ? [0x10, IMPORTS.indexOf(UNARY[n.name])] : null);
    if (!op) return null;
    const x = this.num(a[0]);
    return x ? this.guard([...x, ...op]) : null;
  }

  cond(n: Node): number[] | null {
    if (n.t === 'lit' && typeof n.v === 'boolean') return [0x41, ...sleb(n.v ? 1 : 0)];
    if (n.t === 'bin') {
      const code: Partial<Record<BinOp, number>> = { '=': 0x61, '<>': 0x62, '<': 0x63, '>': 0x64, '<=': 0x65, '>=': 0x66 };
      const op = code[n.op];
      if (op !== undefined) {
        // Blank compared with a number reads as zero, so packing blanks as 0 is safe here.
        const a = this.num(n.a), b = a && this.num(n.b);
        return a && b ? [...a, ...b, op] : null;
      }
    }
    if (n.t === 'call' && (n.name === 'AND' || n.name === 'OR') && n.args.length > 0) {
      let out: number[] | null = null;
      for (const x of n.args) {
        if (x.t !== 'bin') return null;
        const c = this.cond(x);
        if (!c) return null;
        out = out ? [...out, ...c, n.name === 'AND' ? 0x71 : 0x72] : c;
      }
      return out;
    }
    if (n.t === 'call' && n.name === 'NOT' && n.args.length === 1) { const c = this.cond(n.args[0]); return c ? [...c, 0x45] : null; }
    const v = this.num(n);
    return v ? [...v, 0x44, ...f64(0), 0x62] : null;
  }
}

/** Bytes of a module exporting run(n), or null when the formula is not purely numeric. */
export function encodeKernel(ast: Node): { bytes: Uint8Array; inputs: KernelInput[]; strict: boolean } | null {
  const e = new Emitter();
  const body = e.num(ast);
  if (!body || e.inputs.length === 0 || e.inputs.length > 32 || e.ops < 1) return null;
  const outAt = e.inputs.length * BATCH * 8;
  const code = [
    0x03, 0x40,
    0x44, ...f64(0), 0x21, ACC,
    0x20, 1, ...body, 0x20, ACC, 0xa0, 0x39, 3, ...uleb(outAt),
    0x20, 1, 0x41, 8, 0x6a, 0x22, 1,
    0x20, 0, 0x41, 3, 0x74, 0x49, 0x0d, 0,
    0x0b, 0x0b,
  ];
  const func = [...vec([[1, I32], [2, F64]]), ...code];
  const bytes = new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, vec([[0x60, ...vec([[F64], [F64]]), ...vec([[F64]])], [0x60, ...vec([[F64]]), ...vec([[F64]])], [0x60, ...vec([[I32]]), 0]])),
    ...section(2, vec([...IMPORTS.map((s, i) => [...name('m'), ...name(s), 0, i === 0 ? 0 : 1]), [...name('m'), ...name('mem'), 2, 0, 1]])),
    ...section(3, vec([[2]])),
    ...section(7, vec([[...name('run'), 0, IMPORTS.length]])),
    ...section(10, vec([[...uleb(func.length), ...func]])),
  ]);
  return { bytes, inputs: e.inputs, strict: e.strict };
}

let memory: WebAssembly.Memory | null = null;

export function makeKernel(ast: Node): Kernel | null {
  const enc = encodeKernel(ast);
  if (!enc || typeof WebAssembly === 'undefined') return null;
  memory ??= new WebAssembly.Memory({ initial: Math.ceil((33 * BATCH * 8) / 65536), maximum: 64 });
  const mem = memory;
  try {
    const inst = new WebAssembly.Instance(new WebAssembly.Module(enc.bytes as Uint8Array<ArrayBuffer>), { m: { ...HOST, mem } });
    return {
      inputs: enc.inputs,
      blankIsZero: !enc.strict,
      run: inst.exports['run'] as (n: number) => void,
      input: k => new Float64Array(mem.buffer, k * BATCH * 8, BATCH),
      output: new Float64Array(mem.buffer, enc.inputs.length * BATCH * 8, BATCH),
      bytes: enc.bytes.length,
    };
  } catch {
    return null;
  }
}
