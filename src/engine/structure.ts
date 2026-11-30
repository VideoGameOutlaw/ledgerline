/** Structural edits: where cells go, and how references follow them. */
import { MAX_COLS, MAX_ROWS, type Rect } from '../core/address.ts';
import { mapNode, type Node, type RefPart } from '../core/ast.ts';
import { ERR } from '../core/value.ts';

export type StructOp =
  | { k: 'insertRows' | 'deleteRows'; sheet: number; at: number; n: number; c1: number; c2: number }
  | { k: 'insertCols' | 'deleteCols'; sheet: number; at: number; n: number; r1: number; r2: number }
  | { k: 'move'; sheet: number; src: Rect; toSheet: number; r: number; c: number }
  | { k: 'dropSheet'; sheet: number };

export interface Pos { sheet: number; r: number; c: number }

const inside = (a: Rect, b: Rect): boolean => a.r1 >= b.r1 && a.r2 <= b.r2 && a.c1 >= b.c1 && a.c2 <= b.c2;
const destOf = (op: Extract<StructOp, { k: 'move' }>): Rect => ({ r1: op.r, c1: op.c, r2: op.r + op.src.r2 - op.src.r1, c2: op.c + op.src.c2 - op.src.c1 });

/** New rectangle for an area, or null when it was deleted. Full columns and rows ignore edits along their length. */
export function mapRect(op: StructOp, sheet: number, a: Rect): { sheet: number; rect: Rect } | null {
  const keep = { sheet, rect: a };
  switch (op.k) {
    case 'dropSheet': return sheet === op.sheet ? null : keep;
    case 'move': {
      if (sheet === op.sheet && inside(a, op.src)) {
        const dr = op.r - op.src.r1, dc = op.c - op.src.c1;
        return { sheet: op.toSheet, rect: { r1: a.r1 + dr, r2: a.r2 + dr, c1: a.c1 + dc, c2: a.c2 + dc } };
      }
      return sheet === op.toSheet && inside(a, destOf(op)) ? null : keep;
    }
    case 'insertRows': case 'deleteRows': {
      if (sheet !== op.sheet || a.c1 < op.c1 || a.c2 > op.c2 || (a.r1 === 0 && a.r2 === MAX_ROWS - 1)) return keep;
      const s = span(op.k === 'insertRows', a.r1, a.r2, op.at, op.n, MAX_ROWS);
      return s && { sheet, rect: { ...a, r1: s[0], r2: s[1] } };
    }
    case 'insertCols': case 'deleteCols': {
      if (sheet !== op.sheet || a.r1 < op.r1 || a.r2 > op.r2 || (a.c1 === 0 && a.c2 === MAX_COLS - 1)) return keep;
      const s = span(op.k === 'insertCols', a.c1, a.c2, op.at, op.n, MAX_COLS);
      return s && { sheet, rect: { ...a, c1: s[0], c2: s[1] } };
    }
  }
}

function span(insert: boolean, lo: number, hi: number, at: number, n: number, max: number): [number, number] | null {
  if (insert) {
    const a = lo >= at ? lo + n : lo, b = Math.min(max - 1, hi >= at ? hi + n : hi);
    return a >= max ? null : [a, b];
  }
  const end = at + n;
  const a = lo >= end ? lo - n : lo >= at ? at : lo;
  const b = hi >= end ? hi - n : hi >= at ? at - 1 : hi;
  return a > b ? null : [a, b];
}

export function mapCell(op: StructOp, p: Pos): Pos | null {
  if (op.k === 'move') {
    const one = { r1: p.r, c1: p.c, r2: p.r, c2: p.c };
    const m = mapRect(op, p.sheet, one);
    return m && { sheet: m.sheet, r: m.rect.r1, c: m.rect.c1 };
  }
  const m = mapRect(op, p.sheet, { r1: p.r, c1: p.c, r2: p.r, c2: p.c });
  return m && { sheet: m.sheet, r: m.rect.r1, c: m.rect.c1 };
}

/** Rewrites every reference of a formula that moves from `from` to `to`. */
export function rewrite(ast: Node, op: StructOp, from: Pos, to: Pos): Node {
  const fix = (n: Node): Node => {
    if (n.t === 'ref') {
      const r = n.p.ra ? n.p.r : n.p.r + from.r, c = n.p.ca ? n.p.c : n.p.c + from.c;
      if (r < 0 || c < 0 || r >= MAX_ROWS || c >= MAX_COLS) return { t: 'lit', v: ERR.REF };
      const m = mapRect(op, n.sheet ?? from.sheet, { r1: r, c1: c, r2: r, c2: c });
      if (!m) return { t: 'lit', v: ERR.REF };
      const sheet = n.sheet === null && m.sheet === to.sheet ? null : m.sheet;
      return { t: 'ref', sheet, p: part(n.p, m.rect.r1, m.rect.c1) };
    }
    if (n.t === 'area') {
      const r1 = n.a.ra ? n.a.r : n.a.r + from.r, c1 = n.a.ca ? n.a.c : n.a.c + from.c, r2 = n.b.ra ? n.b.r : n.b.r + from.r, c2 = n.b.ca ? n.b.c : n.b.c + from.c;
      const flipR = r1 > r2, flipC = c1 > c2;
      const box = { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
      if (box.r1 < 0 || box.c1 < 0 || box.r2 >= MAX_ROWS || box.c2 >= MAX_COLS) return { t: 'lit', v: ERR.REF };
      const m = mapRect(op, n.sheet ?? from.sheet, box);
      if (!m) return { t: 'lit', v: ERR.REF };
      const b = m.rect;
      const sheet = n.sheet === null && m.sheet === to.sheet ? null : m.sheet;
      return { ...n, sheet, a: part(n.a, flipR ? b.r2 : b.r1, flipC ? b.c2 : b.c1), b: part(n.b, flipR ? b.r1 : b.r2, flipC ? b.c1 : b.c2) };
    }
    return n;
  };
  const part = (p: RefPart, r: number, c: number): RefPart => ({ r: p.ra ? r : r - to.r, c: p.ca ? c : c - to.c, ra: p.ra, ca: p.ca });
  return mapNode(ast, fix);
}
