/** Formula syntax tree. Reference coordinates are offsets from the host cell unless marked absolute. */
import type { Scalar } from './value.ts';

export interface RefPart { r: number; c: number; ra: boolean; ca: boolean }
/** `sheet` is a sheet id, or null for the host sheet. */
export type Node =
  | { t: 'lit'; v: Scalar }
  | { t: 'ref'; sheet: number | null; p: RefPart }
  | { t: 'area'; sheet: number | null; a: RefPart; b: RefPart; kind: 'cells' | 'cols' | 'rows' }
  | { t: 'spill'; x: Node }
  | { t: 'name'; name: string }
  | { t: 'table'; table: string; item: 'data' | 'headers' | 'all' | 'totals' | 'row'; from: string | null; to: string | null }
  | { t: 'bin'; op: BinOp; a: Node; b: Node }
  | { t: 'un'; op: '-' | '+' | '%' | '@'; x: Node }
  | { t: 'call'; name: string; args: Node[] }
  | { t: 'apply'; f: Node; args: Node[] }
  | { t: 'array'; rows: Scalar[][] }
  | { t: 'missing' };

export type BinOp = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=' | ':';

export const BIN_PREC: Record<BinOp, number> = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5, ':': 9 };

export function children(n: Node): Node[] {
  switch (n.t) {
    case 'bin': return [n.a, n.b];
    case 'un': case 'spill': return [n.x];
    case 'call': return n.args;
    case 'apply': return [n.f, ...n.args];
    default: return [];
  }
}

/** Rebuilds a tree bottom-up; returns the same object where nothing changed. */
export function mapNode(n: Node, f: (n: Node) => Node): Node {
  const many = (xs: Node[]): Node[] => {
    let same = true;
    const out = xs.map(x => { const y = mapNode(x, f); if (y !== x) same = false; return y; });
    return same ? xs : out;
  };
  switch (n.t) {
    case 'bin': { const a = mapNode(n.a, f), b = mapNode(n.b, f); return f(a === n.a && b === n.b ? n : { ...n, a, b }); }
    case 'un': case 'spill': { const x = mapNode(n.x, f); return f(x === n.x ? n : { ...n, x }); }
    case 'call': { const args = many(n.args); return f(args === n.args ? n : { ...n, args }); }
    case 'apply': { const g = mapNode(n.f, f), args = many(n.args); return f(g === n.f && args === n.args ? n : { ...n, f: g, args }); }
    default: return f(n);
  }
}
