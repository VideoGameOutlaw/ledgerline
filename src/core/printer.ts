/** Prints a syntax tree back to A1 or R1C1 text with the fewest parentheses that preserve its shape. */
import { colName, MAX_COLS, MAX_ROWS, quoteSheet } from './address.ts';
import { BIN_PREC, type Node, type RefPart } from './ast.ts';
import { CellError, type Scalar } from './value.ts';

export interface PrintEnv {
  row: number;
  col: number;
  r1c1?: boolean;
  sheetName(id: number): string;
  /** Hook used by the XLSX writer to add compatibility prefixes. */
  fnName?(name: string): string;
  /** Names that need a prefix because they are LET/LAMBDA parameters in this scope. */
  param?(name: string): string;
}

export function literal(v: Scalar): string {
  if (typeof v === 'string') return `"${v.replace(/"/g, '""')}"`;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof CellError) return v.code;
  if (v === null) return '0';
  return String(v).toUpperCase();
}

export function printFormula(n: Node, env: PrintEnv): string {
  const inGrid = (p: RefPart): boolean => {
    const r = p.ra ? p.r : p.r + env.row, c = p.ca ? p.c : p.c + env.col;
    return r >= 0 && r < MAX_ROWS && c >= 0 && c < MAX_COLS;
  };
  const rowR1 = (p: RefPart): string => (p.ra ? `R${p.r + 1}` : p.r === 0 ? 'R' : `R[${p.r}]`);
  const colR1 = (p: RefPart): string => (p.ca ? `C${p.c + 1}` : p.c === 0 ? 'C' : `C[${p.c}]`);
  const colA = (p: RefPart): string => (p.ca ? '$' : '') + colName(p.ca ? p.c : p.c + env.col);
  const rowA = (p: RefPart): string => (p.ra ? '$' : '') + ((p.ra ? p.r : p.r + env.row) + 1);
  const part = (p: RefPart): string => (env.r1c1 ? rowR1(p) + colR1(p) : colA(p) + rowA(p));
  const sheet = (id: number | null): string => (id === null ? '' : quoteSheet(env.sheetName(id)) + '!');
  const col = (s: string): string => s.replace(/['[\]#@]/g, "'$&");
  const params: string[] = [];
  const go = (x: Node, min: number): string => {
    switch (x.t) {
      case 'lit': return typeof x.v === 'number' && x.v < 0 && min >= 5 ? `(${literal(x.v)})` : literal(x.v);
      case 'ref': return inGrid(x.p) ? sheet(x.sheet) + part(x.p) : '#REF!';
      case 'area': {
        if (!inGrid(x.a) || !inGrid(x.b)) return '#REF!';
        const s = sheet(x.sheet);
        if (x.kind === 'cols') return s + (env.r1c1 ? (colR1(x.a) === colR1(x.b) ? colR1(x.a) : `${colR1(x.a)}:${colR1(x.b)}`) : `${colA(x.a)}:${colA(x.b)}`);
        if (x.kind === 'rows') return s + (env.r1c1 ? (rowR1(x.a) === rowR1(x.b) ? rowR1(x.a) : `${rowR1(x.a)}:${rowR1(x.b)}`) : `${rowA(x.a)}:${rowA(x.b)}`);
        return `${s}${part(x.a)}:${part(x.b)}`;
      }
      case 'spill': return go(x.x, 10) + '#';
      case 'name': return params.includes(x.name.toLowerCase()) ? (env.param?.(x.name) ?? x.name) : x.name;
      case 'table': {
        const tag = { data: '', headers: '#Headers', all: '#All', totals: '#Totals', row: '@' }[x.item];
        if (x.from === null) return `${x.table}[${tag}]`;
        if (x.to === null && x.item === 'data') return `${x.table}[${col(x.from)}]`;
        const span = x.to === null ? `[${col(x.from)}]` : `[${col(x.from)}]:[${col(x.to)}]`;
        if (x.item === 'row') return `${x.table}[@${span}]`;
        return `${x.table}[${tag ? `[${tag}],` : ''}${span}]`;
      }
      case 'bin': {
        const prec = BIN_PREC[x.op];
        const s = x.op === ':' ? `${go(x.a, 8)}:${go(x.b, 9)}` : `${go(x.a, prec - 1)}${x.op}${go(x.b, prec)}`;
        return prec <= min ? `(${s})` : s;
      }
      case 'un': {
        if (x.op === '%') { const s = go(x.x, 6) + '%'; return min > 6 ? `(${s})` : s; }
        const s = x.op + go(x.x, 7);
        return min >= 7 ? `(${s})` : s;
      }
      case 'call': {
        const lc = x.name === 'LET' || x.name === 'LAMBDA';
        const before = params.length;
        const out: string[] = [];
        if (lc) x.args.forEach((a, i) => { if (a.t === 'name' && i < x.args.length - 1 && (x.name === 'LAMBDA' || i % 2 === 0)) params.push(a.name.toLowerCase()); });
        for (const a of x.args) out.push(go(a, 0));
        params.length = before;
        return `${env.fnName?.(x.name) ?? x.name}(${out.join(',')})`;
      }
      case 'apply': return `${x.f.t === 'bin' || x.f.t === 'un' ? `(${go(x.f, 0)})` : go(x.f, 10)}(${x.args.map(a => go(a, 0)).join(',')})`;
      case 'array': return `{${x.rows.map(r => r.map(literal).join(',')).join(';')}}`;
      case 'missing': return '';
    }
  };
  return go(n, 0);
}
