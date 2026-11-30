/**
 * Linear-time regular expressions: the pattern compiles to a Thompson program and a
 * Pike machine walks all alternatives in lock step, so no pattern can backtrack
 * exponentially. Captures, lazy quantifiers, classes, anchors and \b are supported;
 * back-references and look-around are not regular and are rejected.
 */
type Set_ = { neg: boolean; ranges: [number, number][] };
type Ast =
  | { k: 'set'; s: Set_ } | { k: 'any' } | { k: 'cat'; xs: Ast[] } | { k: 'alt'; xs: Ast[] }
  | { k: 'rep'; x: Ast; min: number; max: number; lazy: boolean } | { k: 'group'; x: Ast; i: number } | { k: 'assert'; a: '^' | '$' | 'b' | 'B' };
type Inst = { op: 'set'; s: Set_ } | { op: 'any' } | { op: 'split'; a: number; b: number } | { op: 'jmp'; a: number } | { op: 'save'; n: number } | { op: 'assert'; a: '^' | '$' | 'b' | 'B' } | { op: 'match' };

const CLASSES: Record<string, [number, number][]> = { d: [[48, 57]], w: [[48, 57], [65, 90], [95, 95], [97, 122]], s: [[9, 13], [32, 32], [160, 160]] };
const ESC: Record<string, number> = { n: 10, r: 13, t: 9, f: 12, v: 11, 0: 0 };
const MAX_PROGRAM = 20000;

function invert(r: [number, number][]): [number, number][] {
  const s = r.slice().sort((a, b) => a[0] - b[0]), out: [number, number][] = [];
  let next = 0;
  for (const [a, b] of s) { if (a > next) out.push([next, a - 1]); next = Math.max(next, b + 1); }
  if (next <= 0x10ffff) out.push([next, 0x10ffff]);
  return out;
}

export class Regex {
  private prog: Inst[] = [];
  readonly groups: number;
  private readonly fold: boolean;

  constructor(pattern: string, ignoreCase = false) {
    this.fold = ignoreCase;
    const src = [...pattern];
    let p = 0, groups = 1;
    const fail = (): never => { throw new SyntaxError('bad pattern'); };
    const lit = (ch: string): Ast => { const c = ch.codePointAt(0) as number; return { k: 'set', s: { neg: false, ranges: [[c, c]] } }; };
    const alt = (): Ast => { const xs = [cat()]; while (src[p] === '|') { p++; xs.push(cat()); } return xs.length === 1 ? xs[0] : { k: 'alt', xs }; };
    const cat = (): Ast => { const xs: Ast[] = []; while (p < src.length && src[p] !== '|' && src[p] !== ')') xs.push(repeat()); return { k: 'cat', xs }; };
    const repeat = (): Ast => {
      let x = atom();
      for (;;) {
        let min = 0, max = Infinity;
        const ch = src[p];
        if (ch === '*') p++;
        else if (ch === '+') { min = 1; p++; }
        else if (ch === '?') { max = 1; p++; }
        else if (ch === '{') {
          const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(p).join(''));
          if (!m) return x;
          min = Number(m[1]);
          max = m[2] === undefined ? min : m[3] === '' ? Infinity : Number(m[3]);
          if (max < min || min > 1000 || (max > 1000 && max !== Infinity)) fail();
          p += [...m[0]].length;
        } else return x;
        let lazy = false;
        if (src[p] === '?') { lazy = true; p++; }
        x = { k: 'rep', x, min, max, lazy };
      }
    };
    const atom = (): Ast => {
      const ch = src[p++];
      switch (ch) {
        case '.': return { k: 'any' };
        case '^': case '$': return { k: 'assert', a: ch };
        case '*': case '+': case '?': return fail();
        case '(': {
          let i = -1;
          if (src[p] === '?') { if (src[p + 1] !== ':') fail(); p += 2; } else i = groups++;
          const x = alt();
          if (src[p++] !== ')') fail();
          return i < 0 ? x : { k: 'group', x, i };
        }
        case '[': return { k: 'set', s: klass() };
        case '\\': {
          const e = src[p++] ?? fail();
          if (e === 'b' || e === 'B') return { k: 'assert', a: e };
          if (/[1-9]/.test(e)) fail();
          const c = escaped(e);
          return { k: 'set', s: { neg: false, ranges: c } };
        }
        default: return lit(ch);
      }
    };
    const escaped = (e: string): [number, number][] => {
      const low = e.toLowerCase();
      if (CLASSES[low] && /[dws]/.test(low)) return e === low ? CLASSES[low] : invert(CLASSES[low]);
      if (e === 'x' || e === 'u') { const n = e === 'x' ? 2 : 4, h = src.slice(p, p + n).join(''); if (!new RegExp(`^[0-9a-fA-F]{${n}}$`).test(h)) fail(); p += n; const c = parseInt(h, 16); return [[c, c]]; }
      const c = ESC[e] ?? (/[A-Za-z]/.test(e) ? fail() : (e.codePointAt(0) as number));
      return [[c, c]];
    };
    const klass = (): Set_ => {
      const s: Set_ = { neg: false, ranges: [] };
      if (src[p] === '^') { s.neg = true; p++; }
      let first = true;
      for (;;) {
        if (p >= src.length) fail();
        if (src[p] === ']' && !first) { p++; return s; }
        first = false;
        let a: [number, number][];
        const ch = src[p++];
        a = ch === '\\' ? escaped(src[p++] ?? fail()) : [[ch.codePointAt(0) as number, ch.codePointAt(0) as number]];
        if (src[p] === '-' && src[p + 1] !== undefined && src[p + 1] !== ']' && a.length === 1 && a[0][0] === a[0][1]) {
          p++;
          const h = src[p++];
          const b = h === '\\' ? escaped(src[p++] ?? fail()) : [[h.codePointAt(0) as number, 0]];
          if (b[0][0] < a[0][0]) fail();
          a = [[a[0][0], b[0][0]]];
        }
        s.ranges.push(...a);
      }
    };
    const ast = alt();
    if (p < src.length) fail();
    this.groups = groups;
    this.emit({ k: 'group', x: ast, i: 0 });
    this.prog.push({ op: 'match' });
  }

  private emit(a: Ast): void {
    const P = this.prog;
    if (P.length > MAX_PROGRAM) throw new SyntaxError('pattern too large');
    switch (a.k) {
      case 'set': P.push({ op: 'set', s: a.s }); return;
      case 'any': P.push({ op: 'any' }); return;
      case 'assert': P.push({ op: 'assert', a: a.a }); return;
      case 'cat': for (const x of a.xs) this.emit(x); return;
      case 'group': P.push({ op: 'save', n: a.i * 2 }); this.emit(a.x); P.push({ op: 'save', n: a.i * 2 + 1 }); return;
      case 'alt': {
        const ends: { op: 'jmp'; a: number }[] = [];
        a.xs.forEach((x, i) => {
          if (i === a.xs.length - 1) { this.emit(x); return; }
          const s: Inst = { op: 'split', a: P.length + 1, b: 0 };
          P.push(s);
          this.emit(x);
          const j = { op: 'jmp' as const, a: 0 };
          P.push(j); ends.push(j);
          s.b = P.length;
        });
        for (const j of ends) j.a = P.length;
        return;
      }
      case 'rep': {
        const split = (): { s: Extract<Inst, { op: 'split' }>; at: number } => { const s = { op: 'split' as const, a: 0, b: 0 }; P.push(s); return { s, at: P.length - 1 }; };
        const set = (s: Extract<Inst, { op: 'split' }>, body: number, skip: number): void => { s.a = a.lazy ? skip : body; s.b = a.lazy ? body : skip; };
        for (let i = 0; i < a.min; i++) this.emit(a.x);
        if (a.max === Infinity) { const { s, at } = split(); this.emit(a.x); P.push({ op: 'jmp', a: at }); set(s, at + 1, P.length); return; }
        const open: { s: Extract<Inst, { op: 'split' }>; at: number }[] = [];
        for (let i = a.min; i < a.max; i++) { open.push(split()); this.emit(a.x); }
        for (const o of open) set(o.s, o.at + 1, P.length);
      }
    }
  }

  private has(s: Set_, c: number): boolean {
    const test = (x: number): boolean => { for (const [a, b] of s.ranges) if (x >= a && x <= b) return true; return false; };
    let hit = test(c);
    if (!hit && this.fold) { const ch = String.fromCodePoint(c); hit = test(ch.toLowerCase().codePointAt(0) as number) || test(ch.toUpperCase().codePointAt(0) as number); }
    return hit !== s.neg;
  }

  /** Leftmost match from `start`; offsets are in code units. Null when there is none. */
  exec(text: string, start = 0): (number | undefined)[] | null {
    const P = this.prog;
    type Thread = { pc: number; caps: (number | undefined)[] };
    const word = (i: number): boolean => i >= 0 && i < text.length && /\w/.test(text[i]);
    const mark = new Int32Array(P.length).fill(-1);
    let best: (number | undefined)[] | null = null;
    let now: Thread[] = [];
    const add = (list: Thread[], pc0: number, caps0: (number | undefined)[], i: number, gen: number): void => {
      const stack: Thread[] = [{ pc: pc0, caps: caps0 }];
      for (let t = stack.pop(); t; t = stack.pop()) {
        if (mark[t.pc] === gen) continue;
        mark[t.pc] = gen;
        const q = P[t.pc];
        switch (q.op) {
          case 'jmp': stack.push({ pc: q.a, caps: t.caps }); break;
          case 'split': stack.push({ pc: q.b, caps: t.caps }, { pc: q.a, caps: t.caps }); break;
          case 'save': { const c = t.caps.slice(); c[q.n] = i; stack.push({ pc: t.pc + 1, caps: c }); break; }
          case 'assert': {
            const ok = q.a === '^' ? i === 0 : q.a === '$' ? i === text.length : (word(i - 1) !== word(i)) === (q.a === 'b');
            if (ok) stack.push({ pc: t.pc + 1, caps: t.caps });
            break;
          }
          default: list.push(t);
        }
      }
    };
    let gen = 0;
    for (let i = start; ; ) {
      if (!best) add(now, 0, [], i, gen);
      const c = i < text.length ? (text.codePointAt(i) as number) : -1;
      const step = c > 0xffff ? 2 : 1;
      const next: Thread[] = [];
      gen++;
      for (const t of now) {
        const q = P[t.pc];
        if (q.op === 'match') { best = t.caps; break; }
        if (c < 0) continue;
        if ((q.op === 'any' && c !== 10) || (q.op === 'set' && this.has(q.s, c))) add(next, t.pc + 1, t.caps, i + step, gen);
      }
      now = next;
      if (i >= text.length || (best && now.length === 0)) break;
      i += step;
    }
    return best;
  }

  all(text: string): (number | undefined)[][] {
    const out: (number | undefined)[][] = [];
    for (let i = 0; i <= text.length;) {
      const m = this.exec(text, i);
      if (!m) break;
      out.push(m);
      i = (m[1] as number) > (m[0] as number) ? (m[1] as number) : (m[1] as number) + 1;
    }
    return out;
  }

  replace(text: string, by: string, which = 0): string {
    const ms = this.all(text);
    const pickIndex = which === 0 ? -1 : which > 0 ? which - 1 : ms.length + which;
    let out = '', last = 0;
    ms.forEach((m, k) => {
      if (pickIndex !== -1 && k !== pickIndex) return;
      if (which !== 0 && pickIndex < 0) return;
      out += text.slice(last, m[0]) + by.replace(/\$(\$|\d)/g, (_, d: string) => { if (d === '$') return '$'; const g = Number(d); const a = m[g * 2], b = m[g * 2 + 1]; return a === undefined || b === undefined ? '' : text.slice(a, b); });
      last = m[1] as number;
    });
    return out + text.slice(last);
  }
}
