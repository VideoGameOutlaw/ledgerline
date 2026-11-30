import { a1 } from '../src/core/address.ts';
import { Workbook } from '../src/engine/workbook.ts';
import type { Rng } from './helpers.ts';

export const ROWS = 14, COLS = 8;

function ref(g: Rng): string {
  const s = (d: string): string => (g.int(4) === 0 ? '$' : d);
  const cell = a1(g.int(ROWS), g.int(COLS)).replace(/^([A-Z])(\d+)$/, (_, c: string, r: string) => `${s('')}${c}${s('')}${r}`);
  return (g.int(8) === 0 ? 'Other!' : '') + cell;
}
function area(g: Rng): string {
  const k = g.int(12);
  if (k === 0) return 'Other!B:C';
  if (k === 1) return '$A:$A';
  const r = g.int(ROWS), c = g.int(COLS);
  return (g.int(8) === 0 ? 'Other!' : '') + `${a1(r, c)}:${a1(Math.min(ROWS, r + g.int(6)), Math.min(COLS, c + g.int(3)))}`;
}
function expr(g: Rng, d: number): string {
  if (d <= 0) return g.pick([() => ref(g), () => String(g.int(20)), () => ref(g), () => '"t' + g.int(3) + '"'])();
  const e = (): string => expr(g, d - 1);
  return g.pick([
    () => `${e()}+${e()}`, () => `${e()}*${e()}`, () => `(${e()}-${e()})/${e()}`, () => `-${ref(g)}^2`, () => `${e()}&${e()}`, () => `${e()}%`,
    () => `IF(${e()}>${e()},${e()},${e()})`, () => `SUM(${area(g)})`, () => `SUM(${area(g)},${e()})`, () => `COUNT(${area(g)})`, () => `MAX(${area(g)})`,
    () => `IFERROR(${e()},${e()})`, () => `INDEX(${area(g)},${1 + g.int(3)},1)`, () => `MATCH(${e()},${a1(g.int(4), g.int(COLS)).replace(/(\w)(\d+)/, '$1$2:$19')},0)`,
    () => `LET(x,${e()},x+x*2)`, () => `SUMIF(${area(g)},">3")`, () => `ROW()+COLUMN()`, () => `ROWS(${area(g)})`, () => `Rate*${e()}`, () => `MIN(${ref(g)},${ref(g)})`, () => `ABS(${e()})`,
    () => `SUMPRODUCT(${area(g)})`, () => `OFFSET(${ref(g)},${g.int(2)},${g.int(2)})`, () => `SUM(INDIRECT("${a1(g.int(ROWS), g.int(COLS))}:${a1(g.int(ROWS), g.int(COLS))}"))`, () => `INDIRECT("B"&${1 + g.int(9)})`, () => `SUM(${a1(g.int(4), g.int(COLS))}:INDEX(${area(g)},1+${g.int(2)},1))`, () => `COUNTIF(${area(g)},">"&${ref(g)})`, () => `SUMPRODUCT(--(${area(g)}>2))`,
  ])();
}
export function formula(g: Rng): string {
  const k = g.int(14);
  if (k === 0) return `=SEQUENCE(${1 + g.int(3)},${1 + g.int(2)},${expr(g, 1)})`;
  if (k === 1) return `=${area(g).replace(/.*:\$?[A-Z]+$/, 'A1:A3')}*2`;
  if (k === 2) return `=SUM(${a1(g.int(ROWS), g.int(COLS))}#)`;
  return '=' + expr(g, 1 + g.int(2));
}

export function randomEdit(w: Workbook, g: Rng): void {
  const s = g.pick(w.order), r = g.int(ROWS), c = g.int(COLS), k = g.int(100);
  if (k < 45) w.set(s, r, c, String(g.int(30) - 5));
  else if (k < 70) w.set(s, r, c, formula(g));
  else if (k < 76) w.clear(s, { r1: r, c1: c, r2: r + g.int(3), c2: c + g.int(2) });
  else if (k < 79) w.insertRows(s, r, 1 + g.int(2));
  else if (k < 82) w.deleteRows(s, r, 1 + g.int(2));
  else if (k < 84) w.insertCols(s, c, 1);
  else if (k < 86) w.deleteCols(s, c, 1);
  else if (k < 88) w.insertCells(s, { r1: r, c1: c, r2: r + 1, c2: c + g.int(2) }, g.pick(['down', 'right']));
  else if (k < 90) w.deleteCells(s, { r1: r, c1: c, r2: r + 1, c2: c + g.int(2) }, g.pick(['up', 'left']));
  else if (k < 92) w.moveRange(s, { r1: r, c1: c, r2: r + g.int(3), c2: c + g.int(2) }, g.pick(w.order), g.int(ROWS), g.int(COLS));
  else if (k < 93) w.moveRows(s, r, 1, g.int(ROWS));
  else if (k < 94) w.sort(s, { r1: r, c1: 0, r2: r + 3, c2: COLS - 1 }, [{ col: c, desc: g.int(2) === 0 }]);
  else if (k < 95) w.defineName('Rate', g.pick(['=3', '=Sheet1!$A$1', '=SUM(Other!$A$1:$A$3)']));
  else if (k < 97) w.copyCell({ sheet: s, r, c }, s, g.int(ROWS), g.int(COLS));
  else if (k < 99) w.undo();
  else w.redo();
}

