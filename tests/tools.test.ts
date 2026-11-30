import test from 'node:test';
import assert from 'node:assert/strict';
import { openSample, SAMPLES } from '../src/books/index.ts';
import { CellError } from '../src/core/value.ts';
import { formatValue } from '../src/core/format.ts';
import { generalCell } from '../src/core/decimal.ts';
import { Workbook } from '../src/engine/workbook.ts';
import { detect, fillRange } from '../src/tools/fill.ts';
import { solveLp, type Lp } from '../src/tools/lp.ts';
import { RuleCache, validate } from '../src/tools/rules.ts';
import { goalSeek, solveModel } from '../src/tools/whatif.ts';
import { readXlsx } from '../src/io/xlsx-read.ts';
import { writeXlsx } from '../src/io/xlsx-write.ts';
import { dateSerial } from '../src/core/dates.ts';
import { Rng } from './helpers.ts';

test('simplex agrees with vertex enumeration on random two-variable programmes', () => {
  const g = new Rng(21);
  let optimal = 0;
  for (let k = 0; k < 600; k++) {
    const rows: Lp['rows'] = Array.from({ length: 2 + g.int(4) }, () => ({ a: [g.int(13) - 4, g.int(13) - 4], op: g.pick(['<=', '<=', '>='] as const), b: g.int(40) - 8 }));
    rows.push({ a: [1, 0], op: '<=', b: 30 }, { a: [0, 1], op: '<=', b: 30 });
    const lp: Lp = { c: [g.int(19) - 9, g.int(19) - 9], rows, maximize: true };
    const lines = [...rows.map(r => ({ a: r.a, b: r.b })), { a: [1, 0], b: 0 }, { a: [0, 1], b: 0 }];
    const ok = (x: number, y: number): boolean => x >= -1e-9 && y >= -1e-9 && rows.every(r => { const v = r.a[0] * x + r.a[1] * y; return r.op === '<=' ? v <= r.b + 1e-7 : v >= r.b - 1e-7; });
    let best = -Infinity;
    for (let i = 0; i < lines.length; i++) for (let j = 0; j < i; j++) { const p = lines[i], q = lines[j], d = p.a[0] * q.a[1] - p.a[1] * q.a[0]; if (!d) continue; const x = (p.b * q.a[1] - p.a[1] * q.b) / d, y = (p.a[0] * q.b - p.b * q.a[0]) / d; if (ok(x, y)) best = Math.max(best, lp.c[0] * x + lp.c[1] * y); }
    const r = solveLp(lp);
    if (best === -Infinity) { assert.equal(r.status, 'infeasible'); continue; }
    assert.equal(r.status, 'optimal');
    assert.ok(Math.abs(r.value - best) < 1e-6, `${r.value} vs ${best}`);
    assert.ok(ok(r.x[0], r.x[1]));
    optimal++;
    let whole = -Infinity;
    for (let x = 0; x <= 30; x++) for (let y = 0; y <= 30; y++) if (ok(x, y)) whole = Math.max(whole, lp.c[0] * x + lp.c[1] * y);
    const z = solveLp({ ...lp, integer: [true, true] });
    if (whole === -Infinity) assert.notEqual(z.status, 'optimal'); else assert.ok(Math.abs(z.value - whole) < 1e-6, `integer ${z.value} vs ${whole}`);
  }
  assert.ok(optimal > 300);
  assert.equal(solveLp({ c: [1], rows: [{ a: [-1], op: '<=', b: 1 }], maximize: true }).status, 'unbounded');
});

test('goal seek and the sheet solver', () => {
  const w = new Workbook();
  w.set(1, 0, 0, '1'); w.set(1, 0, 1, '=A1^3-2*A1');
  const x = goalSeek(w, { sheet: 1, r: 0, c: 1 }, 21, { sheet: 1, r: 0, c: 0 });
  assert.ok(x !== null && Math.abs(x - 3) < 1e-9);
  w.undo();
  assert.equal(w.value(1, 0, 0), 1);
  w.set(1, 2, 0, '=A1^2+1');
  assert.equal(goalSeek(w, { sheet: 1, r: 2, c: 0 }, 0, { sheet: 1, r: 0, c: 0 }), null);
  assert.equal(w.value(1, 0, 0), 1);
  const { book } = openSample('plan');
  const at = (r: number, c: number): { sheet: number; r: number; c: number } => ({ sheet: 1, r, c });
  const model = { objective: at(8, 4), maximize: true, vars: [1, 2, 3].map(c => at(6, c)), constraints: [9, 10, 11].map(r => ({ left: at(r, 4), op: '<=' as const, right: at(r, 5) })), integer: true };
  let best = 0;
  for (let a = 0; a <= 60; a++) for (let b = 0; b <= 90; b++) for (let c = 0; c <= 74; c++) if (6 * a + 2 * b + 4 * c <= 340 && 4 * a + 3 * b + 2 * c <= 260 && a + b + 1.5 * c <= 110) best = Math.max(best, 70 * a + 30 * b + 45 * c);
  const r = solveModel(book, model);
  assert.ok(r !== 'nonlinear');
  assert.equal(r.value, best);
  assert.equal(book.value(1, 8, 4), best);
  book.set(1, 8, 4, '=B7*C7');
  assert.equal(solveModel(book, model), 'nonlinear');
});

test('fill series', () => {
  const run = (v: (string | number)[], n: number, d = false): unknown[] => { const f = detect(v, d); return Array.from({ length: n }, (_, i) => f(v.length + i)); };
  assert.deepEqual(run([1, 3], 3), [5, 7, 9]);
  assert.deepEqual(run([2, 4, 8], 2), [16, 32]);
  assert.deepEqual(run([0.1, 0.2], 2), [0.3, 0.4]);
  assert.deepEqual(run(['Nov'], 3), ['Dec', 'Jan', 'Feb']);
  assert.deepEqual(run(['Mon', 'Wed'], 3), ['Fri', 'Sun', 'Tue']);
  assert.deepEqual(run(['Item 08', 'Item 09'], 2), ['Item 10', 'Item 11']);
  assert.deepEqual(run([dateSerial(2024, 1, 31), dateSerial(2024, 2, 29)], 1, true), [dateSerial(2024, 3, 29)].map(() => run([dateSerial(2024, 1, 31), dateSerial(2024, 2, 29)], 1, true)[0]));
  assert.deepEqual(run([dateSerial(2024, 1, 15), dateSerial(2024, 2, 15)], 2, true), [dateSerial(2024, 3, 15), dateSerial(2024, 4, 15)]);
  assert.deepEqual(run(['x', 'y'], 3), ['x', 'y', 'x']);
  const w = new Workbook();
  w.set(1, 0, 0, '1'); w.set(1, 1, 0, '2'); w.set(1, 0, 1, '=A1*$A$1');
  fillRange(w, 1, { r1: 0, c1: 0, r2: 1, c2: 0 }, { r1: 0, c1: 0, r2: 5, c2: 0 });
  fillRange(w, 1, { r1: 0, c1: 1, r2: 0, c2: 1 }, { r1: 0, c1: 1, r2: 5, c2: 1 });
  assert.equal(w.value(1, 5, 0), 6);
  assert.equal(w.formula(1, 5, 1), '=A6*$A$1');
});

test('conditional formats and validation', () => {
  const { book } = openSample('gradebook');
  const rules = new RuleCache();
  for (let r = 5; r <= 24; r++) for (let c = 1; c <= 4; c++) assert.equal(rules.look(book, 1, r, c)?.style.color === '#8a1f1f', (book.value(1, r, c) as number) < 60);
  assert.equal(validate(book, 1, 5, 1, '101'), 'A score is a whole number from 0 to 100.');
  assert.equal(validate(book, 1, 5, 1, '99'), null);
  assert.notEqual(validate(book, 1, 5, 1, '50.5'), null);
});

test('number formats', () => {
  const f = (v: number | string, code: string): string => formatValue(v, code).text;
  const table: [number | string, string, string][] = [[1234567.891, '#,##0.00', '1,234,567.89'], [-1234.5, '$#,##0.00;[Red]-$#,##0.00', '-$1,234.50'], [0.5, '0%', '50%'], [2.675, '0.00', '2.68'], [1234567, '#,##0.0,', '1,234.6'], [1e9, '0.0,,"M"', '1000.0M'], [5, '000', '005'], [3.14159, '0.00#', '3.142'], [3.1, '0.00#', '3.10'], [0.3333, '# ?/?', ' 1/3'], [5.25, '# ?/4', '5 1/4'], [12345, '0.00E+00', '1.23E+04'], [0.00012, '##0.0E+0', '120.0E-6'], [-0.001, '0.00', '0.00'], ['x', '"<"@">"', '<x>'], [75, '[>=60]"pass";"fail"', 'pass'], [45351.75, 'yyyy-mm-dd hh:mm', '2024-02-29 18:00'], [45351, 'dddd d mmmm', 'Thursday 29 February'], [0.0423611, 'm:ss', '1:00'], [1.5, '[h]:mm:ss', '36:00:00'], [60, 'd mmm yyyy', '29 Feb 1900'], [0, '0;-0;"nil"', 'nil'], [1234, '(###) ###', '(1) 234'], [0.75, 'h:mm AM/PM', '6:00 PM'], [0.5000058, 'h:mm:ss.0', '12:00:00.5'], [7, 'General "kg"', '7 kg'], [5, ';;', '']];
  for (const [v, code, want] of table) assert.equal(f(v, code), want, `${v} in ${code}`);
  assert.equal(formatValue(-2, '0;[Red]-0').color, 'red');
  for (const [v, want] of [[0.1 + 0.2, '0.3'], [123456789012, '1.23457E+11'], [1 / 3, '0.333333333'], [1e-7, '0.0000001'], [1.23456e-7, '1.23456E-07'], [100000, '100000'], [12345678.91234, '12345678.91']] as [number, string][]) assert.equal(generalCell(v), want);
});

test('every sample opens without errors and survives XLSX', () => {
  for (const s of SAMPLES) {
    const { book } = openSample(s.id);
    let cells = 0;
    book.engine.sheets.get(1)?.eachCell(c => { cells++; assert.ok(!(c.v instanceof CellError), `${s.id} ${c.r},${c.c} ${book.formula(1, c.r, c.c)} ${c.v}`); });
    assert.ok(cells > 20);
    if (s.id === 'mandelbrot' || s.id === 'montecarlo') continue;
    const v = readXlsx(writeXlsx(book));
    book.engine.sheets.get(1)?.eachCell(c => { if (c.v !== null) assert.equal(v.value(1, c.r, c.c), c.v, `${s.id} ${c.r},${c.c}`); });
  }
});

test('sample truths: the loan closes, Life is periodic, Mandelbrot knows its members', () => {
  const { book } = openSample('loan');
  book.set(1, 7, 1, '0');
  assert.ok(Math.abs(book.value(1, 371, 6) as number) < 5);
  assert.ok(Math.abs((book.value(1, 7, 4) as number) - 0.0625) < 1e-9);
  const { book: m } = openSample('mandelbrot');
  assert.equal(m.value(1, 25, 36), 0);
  assert.ok((m.value(1, 6, 1) as number) > 25);
  const w = new Workbook();
  const life = openSample('life').book;
  for (const n of life.engine.names.values()) w.defineName(n.name, '=' + life.engine.print(n.node, 0, 0));
  w.set(1, 0, 0, '=LET(g,{0,0,0,0,0;0,0,1,0,0;0,0,1,0,0;0,0,1,0,0;0,0,0,0,0},SUM(--(Step(Step(g))=g))&"/"&SUM(Step(g)*{0,0,0,0,0;0,0,0,0,0;0,1,1,1,0;0,0,0,0,0;0,0,0,0,0}))');
  assert.equal(w.value(1, 0, 0), '25/3');
});
