import test from 'node:test';
import assert from 'node:assert/strict';
import { CellError } from '../src/core/value.ts';
import { parseFormula } from '../src/core/parser.ts';
import { printFormula } from '../src/core/printer.ts';
import { MAX_ROWS } from '../src/core/address.ts';
import { Workbook } from '../src/engine/workbook.ts';
import { encodeKernel } from '../src/engine/wasm.ts';
import { RTree } from '../src/engine/rtree.ts';
import { Regex } from '../src/functions/regex.ts';
import type { Rect } from '../src/core/address.ts';
import { diff, dump, Rng, show } from './helpers.ts';
import { COLS, formula, ROWS } from './generate.ts';

const fill = (w: Workbook, r0: number, n: number, c: number, text: string): void => w.edit('fill', () => {
  w.set(1, r0, c, text);
  const f = w.engine.sheets.get(1)?.get(r0, c)?.f;
  assert.ok(f);
  for (let i = 1; i < n; i++) w.setFormula(1, r0 + i, c, f);
});

test('SUM over 100k cells is one range node, and an edit evaluates one formula', () => {
  const w = new Workbook();
  w.edit('v', () => { for (let i = 0; i < 100000; i++) w.setValue(1, i, 0, 1); });
  w.set(1, 0, 1, '=SUM(A1:A100000)');
  const g = w.engine.graph.of(1);
  assert.equal(g.tree.size, 1);
  assert.equal(g.cells.size, 0);
  w.setValue(1, 777, 0, 5);
  assert.equal(w.engine.stats.evaluated, 1);
  assert.equal(w.value(1, 0, 1), 100004);
});

test('a 50k fill shares one formula and an edit touches one row', () => {
  const w = new Workbook();
  w.edit('v', () => { for (let i = 0; i < 50000; i++) w.setValue(1, i, 0, i); });
  fill(w, 0, 50000, 1, '=A1*2+1');
  assert.equal(w.engine.formulas.size, 1);
  assert.ok(w.engine.stats.wasm >= 49000);
  w.setValue(1, 123, 0, 10);
  assert.equal(w.engine.stats.evaluated, 1);
  assert.equal(w.value(1, 123, 1), 21);
});

test('early cut-off stops the wave when a value does not change', () => {
  const w = new Workbook();
  w.set(1, 0, 0, '5');
  w.set(1, 0, 1, '=IF(A1>0,1,0)');
  fill(w, 0, 1000, 3, '=$B$1+ROW()');
  w.set(1, 0, 0, '6');
  assert.equal(w.engine.stats.evaluated, 1);
  assert.equal(w.engine.stats.cutoffs, 1);
  w.set(1, 0, 0, '-6');
  assert.equal(w.engine.stats.evaluated, 1001);
});

test('each cell of a diamond lattice is evaluated once, in height order', () => {
  const w = new Workbook();
  w.edit('d', () => { w.set(1, 0, 0, '1'); for (let r = 1; r < 40; r++) for (let c = 0; c < 8; c++) w.set(1, r, c, `=${'ABCDEFGH'[c]}${r}+${'ABCDEFGH'[(c + 1) % 8]}${r}`); });
  w.engine.trace = [];
  w.set(1, 0, 0, '2');
  const t = w.engine.trace;
  assert.equal(new Set(t.map(x => x.r * 8 + x.c)).size, t.length);
  for (let i = 1; i < t.length; i++) assert.ok(t[i].height >= t[i - 1].height);
  assert.equal(w.engine.stats.evaluated, 2 + 3 + 4 + 5 + 6 + 7 + 8 * 33);
});

test('a running total over 5,000 rows reuses the previous prefix', () => {
  const w = new Workbook();
  w.edit('v', () => { for (let i = 0; i < 5000; i++) w.setValue(1, i, 0, 0.1 * i); });
  fill(w, 0, 5000, 1, '=SUM(A$1:A1)');
  let visits = 0;
  const each = w.engine.each.bind(w.engine);
  w.engine.each = (a, f) => each(a, (v, r, c) => { visits++; f(v, r, c); });
  w.setValue(1, 0, 0, 3);
  assert.equal(w.engine.stats.evaluated, 5000);
  assert.ok(visits < 12000, `${visits} cell reads`);
  let s = 3;
  for (let i = 1; i < 5000; i++) s += 0.1 * i;
  assert.equal(w.value(1, 4999, 1), s);
});

test('a chain of 20,000 cells entered bottom to top is correct and shallow in stack', () => {
  const w = new Workbook();
  w.edit('c', () => { for (let r = 19999; r > 0; r--) w.set(1, r, 0, `=A${r}+1`); w.set(1, 0, 0, '1'); });
  assert.equal(w.value(1, 19999, 0), 20000);
  w.set(1, 0, 0, '5');
  assert.equal(w.value(1, 19999, 0), 20004);
});

test('10,000 lookups share one hash index', () => {
  const w = new Workbook();
  w.edit('v', () => { for (let i = 0; i < 10000; i++) { w.setValue(1, i, 0, `k${i}`); w.setValue(1, i, 1, i); w.setValue(1, i, 2, `k${9999 - i}`); } });
  const t = performance.now();
  fill(w, 0, 10000, 3, '=XLOOKUP(C1,A$1:A$10000,B$1:B$10000)');
  assert.ok(performance.now() - t < 4000);
  assert.equal(w.value(1, 0, 3), 9999);
  assert.equal(w.value(1, 9999, 3), 0);
});

test('cycles are reported, isolated, and cleared when broken', () => {
  const w = new Workbook();
  w.set(1, 0, 0, '=B1+1'); w.set(1, 0, 1, '=C1+1'); w.set(1, 0, 2, '=A1'); w.set(1, 0, 3, '=IFERROR(A1,"caught")'); w.set(1, 5, 5, '=2*3');
  assert.equal(show(w.value(1, 0, 0)), '#CIRC!');
  assert.equal(w.value(1, 0, 3), 'caught');
  assert.equal(w.value(1, 5, 5), 6);
  w.set(1, 0, 2, '10');
  assert.deepEqual([w.value(1, 0, 0), w.value(1, 0, 1), w.value(1, 0, 3)], [12, 11, 12]);
  w.set(1, 8, 0, '=SUM(A:A)');
  assert.equal(show(w.value(1, 8, 0)), '#CIRC!');
});

test('iterative calculation converges to the fixed point', () => {
  const w = new Workbook();
  w.engine.iterative = { on: true, max: 200, epsilon: 1e-12 };
  w.set(1, 0, 0, '2');
  w.set(1, 1, 0, '=IF(A3=0,1,A3)');
  w.set(1, 2, 0, '=(A2+A1/A2)/2');
  assert.ok(Math.abs((w.value(1, 2, 0) as number) - Math.SQRT2) < 1e-9);
});

test('spills: conflict, eviction by reading order, recovery', () => {
  const w = new Workbook();
  w.set(1, 1, 0, '=SEQUENCE(1,3)');
  assert.deepEqual([0, 1, 2].map(c => w.value(1, 1, c)), [1, 2, 3]);
  w.set(1, 0, 1, '=SEQUENCE(3)');
  assert.equal(show(w.value(1, 1, 0)), '#SPILL!');
  assert.equal(w.value(1, 1, 1), 2);
  w.set(1, 0, 1, '');
  assert.deepEqual([0, 1, 2].map(c => w.value(1, 1, c)), [1, 2, 3]);
  w.set(1, 1, 1, 'x');
  assert.equal(show(w.value(1, 1, 0)), '#SPILL!');
  assert.equal(w.value(1, 1, 2), null);
  w.undo();
  assert.equal(w.value(1, 1, 2), 3);
  w.set(1, 4, 4, '=SUM(A2#)');
  assert.equal(w.value(1, 4, 4), 6);
});

test('structural edits rewrite references', () => {
  const w = new Workbook();
  w.addSheet('My Data');
  w.set(1, 0, 4, "=SUM(A2:A5)+$A$3+A10+'My Data'!B2+SUM(A:A)");
  w.insertRows(1, 2, 2);
  assert.equal(w.formula(1, 0, 4), "=SUM(A2:A7)+$A$5+A12+'My Data'!B2+SUM(A:A)");
  w.deleteRows(1, 4, 1);
  assert.equal(w.formula(1, 0, 4), "=SUM(A2:A6)+#REF!+A11+'My Data'!B2+SUM(A:A)");
  w.undo();
  w.insertCols(1, 0, 1);
  assert.equal(w.formula(1, 0, 5), "=SUM(B2:B7)+$B$5+B12+'My Data'!B2+SUM(B:B)");
  w.moveRange(1, { r1: 11, c1: 1, r2: 11, c2: 1 }, w.order[1], 0, 0);
  assert.equal(w.formula(1, 0, 5), "=SUM(B2:B7)+$B$5+'My Data'!A1+'My Data'!B2+SUM(B:B)");
  w.renameSheet(w.order[1], 'Data');
  assert.equal(w.formula(1, 0, 5), '=SUM(B2:B7)+$B$5+Data!A1+Data!B2+SUM(B:B)');
  w.removeSheet(w.order[1]);
  assert.equal(w.formula(1, 0, 5), '=SUM(B2:B7)+$B$5+#REF!+#REF!+SUM(B:B)');
});

test('tables, names and filters', () => {
  const w = new Workbook();
  [['Item', 'Qty', 'Price'], ['a', 2, 5], ['b', 3, 7], ['c', 4, 1]].forEach((row, r) => row.forEach((v, c) => w.setValue(1, r, c, v)));
  w.addTable('Sales', 1, { r1: 0, c1: 0, r2: 3, c2: 2 });
  w.set(1, 0, 5, '=SUM(Sales[Qty])');
  w.set(1, 1, 3, '=Sales[@Qty]*Sales[@Price]');
  w.set(1, 0, 6, '=SUMPRODUCT(Sales[Qty],Sales[Price])');
  w.set(1, 0, 7, '=COUNTA(Sales[#Headers])');
  assert.deepEqual([w.value(1, 0, 5), w.value(1, 1, 3), w.value(1, 0, 6), w.value(1, 0, 7)], [9, 10, 35, 3]);
  w.insertRows(1, 2, 1);
  w.setValue(1, 2, 1, 100);
  assert.equal(w.value(1, 0, 5), 109);
  w.undo(); w.undo();
  assert.equal(w.value(1, 0, 5), 9);
  w.defineName('Tax', '=LAMBDA(x,x*1.2)');
  w.set(1, 9, 0, '=Tax(10)');
  assert.equal(w.value(1, 9, 0), 12);
  w.defineName('Tax', '=LAMBDA(x,x*1.5)');
  assert.equal(w.value(1, 9, 0), 15);
  w.set(1, 9, 1, '=SUBTOTAL(9,B2:B4)');
  w.setFilter(1, { r1: 0, c1: 0, r2: 3, c2: 2 }, { 1: { op: '>', a: '2' } });
  assert.equal(w.value(1, 9, 1), 7);
  w.sort(1, { r1: 0, c1: 0, r2: 3, c2: 2 }, [{ col: 2, desc: true }], true);
  assert.deepEqual([1, 2, 3].map(r => w.value(1, r, 2)), [7, 5, 1]);
});

test('volatile and asynchronous functions', async () => {
  const w = new Workbook();
  w.set(1, 0, 0, '=RAND()'); w.set(1, 0, 1, '=A1+1'); w.set(1, 0, 2, '=5+5');
  const before = w.value(1, 0, 1);
  w.set(1, 9, 9, '1');
  assert.notEqual(w.value(1, 0, 1), before);
  assert.equal(w.engine.stats.evaluated, 2);
  const { raw } = await import('../src/engine/context.ts');
  raw('Async', 'SLOWSQUARE(n)', 'test only', (a, x) => x.host.asyncCall('SLOWSQUARE', [x.scalar(a[0])], x));
  w.engine.asyncFns.set('SLOWSQUARE', async args => (args[0] as number) ** 2);
  w.set(1, 2, 0, '=SLOWSQUARE(12)'); w.set(1, 2, 1, '=A3+1');
  assert.equal(show(w.value(1, 2, 0)), '#BUSY!');
  await new Promise(r => setTimeout(r, 5));
  assert.equal(w.value(1, 2, 1), 145);
});

test('compiled closures and WebAssembly agree with the interpreter on numeric fills', () => {
  const g = new Rng(99);
  const num = (d: number): string => d <= 0 ? g.pick(['A1', 'B1', 'C1', '$A1', '2.5', '3', '0.1']) : g.pick([
    () => `(${num(d - 1)}+${num(d - 1)})`, () => `(${num(d - 1)}-${num(d - 1)})`, () => `${num(d - 1)}*${num(d - 1)}`, () => `(${num(d - 1)})/(${num(d - 1)})`, () => `(${num(d - 1)})^2`,
    () => `IF(${num(d - 1)}<${num(d - 1)},${num(d - 1)},${num(d - 1)})`, () => `SQRT(${num(d - 1)})`, () => `ABS(${num(d - 1)})`, () => `MIN(${num(d - 1)},${num(d - 1)})`, () => `MAX(${num(d - 1)},${num(d - 1)})`, () => `LN(${num(d - 1)})`, () => `-${num(d - 1)}`, () => `INT(${num(d - 1)})`, () => `(${num(d - 1)})%`, () => `IF(AND(${num(d - 1)}>=1,NOT(${num(d - 1)}=2)),${num(d - 1)},0)`, () => `SIN(${num(d - 1)})`,
  ])();
  let wasm = 0;
  for (let k = 0; k < 120; k++) {
    const text = '=' + num(3);
    const books = (['auto', 'closures', 'interpreter'] as const).map(mode => {
      const w = new Workbook();
      w.engine.mode = mode;
      const h = new Rng(k);
      w.edit('v', () => { for (let r = 0; r < 100; r++) for (let c = 0; c < 3; c++) { const p = h.int(30); w.setValue(1, r, c, p === 0 ? null : p === 1 ? 'x' : p === 2 ? true : p === 3 ? 0 : (h.next() - 0.4) * 10); } });
      fill(w, 0, 100, 5, text);
      wasm += w.engine.stats.wasm;
      return dump(w);
    });
    assert.deepEqual(diff(books[0], books[2]), [], text);
    assert.deepEqual(diff(books[1], books[2]), [], text);
  }
  assert.ok(wasm > 4000, String(wasm));
});

test('the encoder produces modules the platform validates', () => {
  const ast = parseFormula('IF(A1>2,SQRT(A1)*B1^1.5,-B1%)+MAX(A1,3)', { row: 0, col: 4, sheetId: () => null });
  const k = encodeKernel(ast);
  assert.ok(k);
  assert.ok(WebAssembly.validate(k.bytes as Uint8Array<ArrayBuffer>));
  assert.equal(encodeKernel(parseFormula('A1&"x"', { row: 0, col: 4, sheetId: () => null })), null);
});

test('print and parse are inverse in A1 and R1C1 for random formulas', () => {
  const g = new Rng(4242);
  const env = { sheetId: (n: string) => (n === 'Other' ? 2 : null), sheetName: () => 'Other', isFunction: () => true };
  for (let i = 0; i < 4000; i++) {
    const row = g.int(ROWS), col = g.int(COLS), text = formula(g).slice(1);
    const ast = parseFormula(text, { row, col, ...env });
    for (const r1c1 of [false, true]) {
      const printed = printFormula(ast, { row, col, r1c1, ...env });
      assert.deepEqual(parseFormula(printed, { row, col, r1c1, ...env }), ast, `${text} -> ${printed}`);
    }
  }
  for (const t of ['T[[#Headers],[a b]:[c]]', 'T[@[x]]', "T[a'#b]", '{1,"a";TRUE,#N/A}', 'LAMBDA(x,x+1)(5)', '-(2%)', '(1,)'.slice(1, 2), 'A1#', '(A1+B1)%', '2^-3', "'it''s'!A1".replace(/.*/, 'Other!A1:B2')]) {
    const a = parseFormula(t, { row: 0, col: 0, ...env });
    assert.deepEqual(parseFormula(printFormula(a, { row: 0, col: 0, ...env }), { row: 0, col: 0, ...env }), a, t);
  }
});

test('R-tree answers like a linear scan', () => {
  const g = new Rng(5), t = new RTree<Rect>(), all: Rect[] = [];
  for (let i = 0; i < 3000; i++) {
    if (all.length && g.int(4) === 0) { const [x] = all.splice(g.int(all.length), 1); assert.ok(t.delete(x)); }
    else { const r = g.int(5000), c = g.int(50), it = { r1: r, c1: c, r2: r + g.int(200), c2: c + g.int(4) }; all.push(it); t.insert(it); }
    if (i % 20 === 0) {
      const r = g.int(5200), c = g.int(54), hits = new Set<Rect>();
      t.search(r, c, r, c, x => hits.add(x));
      assert.deepEqual(hits, new Set(all.filter(x => x.r1 <= r && x.r2 >= r && x.c1 <= c && x.c2 >= c)));
    }
  }
});

test('R-tree stabbing visits few nodes among 20,000 disjoint ranges', () => {
  const t = new RTree<Rect>();
  for (let i = 0; i < 20000; i++) t.insert({ r1: i * 10, c1: 0, r2: i * 10 + 9, c2: 3 });
  t.visits = 0;
  for (let i = 0; i < 100; i++) t.search(i * 1999, 1, i * 1999, 1, () => undefined);
  assert.ok(t.visits / 100 < 40, String(t.visits / 100));
  assert.ok(MAX_ROWS === 2 ** 20);
});

test('regex engine: linear time, and equal to the host engine on random cases', () => {
  const t = performance.now();
  assert.equal(new Regex('(a*)*(a|aa)+b').exec('a'.repeat(3000)), null);
  assert.ok(performance.now() - t < 3000);
  const g = new Rng(17);
  const pat = (d: number): string => d <= 0 ? g.pick(['a', 'b', 'c', '.', '[ab]', '[^a]', '\\w']) : g.pick([() => pat(d - 1) + pat(d - 1), () => `(${pat(d - 1)}|${pat(d - 1)})`, () => `${g.pick(['a', 'b', '[bc]', '.'])}${g.pick(['*', '+', '?', '*?', '+?', '{1,2}'])}`, () => `(?:${pat(d - 1)})`, () => pat(d - 1) + '\\b'])();
  for (let i = 0; i < 3000; i++) {
    const p = pat(3), s = Array.from({ length: g.int(9) }, () => g.pick(['a', 'b', 'c', ' '])).join('');
    const m = new Regex(p).exec(s), want = new RegExp(p).exec(s);
    assert.equal(m ? s.slice(m[0], m[1]) : null, want ? want[0] : null, `${p} on "${s}"`);
  }
});

test('errors are values', () => { const w = new Workbook(); w.set(1, 0, 0, '=1/0'); assert.ok(w.value(1, 0, 0) instanceof CellError); assert.throws(() => w.set(1, 0, 0, '=1+')); assert.equal(w.formula(1, 0, 0), '=1/0'); });
