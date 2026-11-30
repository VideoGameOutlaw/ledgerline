import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { internStyle } from '../src/engine/style.ts';
import { Workbook } from '../src/engine/workbook.ts';
import { exportRect, importCsv, parseCsv, sniff, writeCsv } from '../src/io/csv.ts';
import { deflate, inflate } from '../src/io/deflate.ts';
import { fromJson, toJson, type BookJson } from '../src/io/json.ts';
import { readXlsx } from '../src/io/xlsx-read.ts';
import { writeXlsx } from '../src/io/xlsx-write.ts';
import { randomEdit } from './generate.ts';
import { diff, dump, Rng } from './helpers.ts';

test('deflate and inflate agree with zlib in both directions', () => {
  const g = new Rng(3);
  for (let k = 0; k < 60; k++) {
    const n = k === 0 ? 0 : g.int(k < 50 ? 3000 : 120000), alpha = 1 + g.int(k % 3 === 0 ? 256 : 12);
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = i > 50 && g.int(3) === 0 ? b[i - 1 - g.int(50)] : g.int(alpha);
    const z = deflate(b);
    assert.deepEqual(new Uint8Array(inflateRawSync(z)), b);
    assert.deepEqual(inflate(z), b);
    assert.deepEqual(inflate(new Uint8Array(deflateRawSync(b, { level: g.int(10) }))), b);
  }
  assert.throws(() => inflate(new Uint8Array([7, 1, 2])));
});

const inputs = (w: Workbook): string[] => { const out: string[] = []; for (const id of w.order) w.engine.sheets.get(id)?.eachCell(c => { if (c.hasContent || c.style) out.push(`${w.engine.sheetName(id)}!${c.r},${c.c} ${w.input(id, c.r, c.c)} ${JSON.stringify(c.style)}`); }); return out.sort(); };

function richBook(seed: number): Workbook {
  const g = new Rng(seed * 613), w = new Workbook();
  w.addSheet('Other');
  w.defineName('Rate', '=2');
  for (let i = 0; i < 40; i++) randomEdit(w, g);
  w.edit('style', () => {
    for (let i = 0; i < 12; i++) w.setStyle(w.order[g.int(2)], { r1: g.int(9), c1: g.int(6), r2: 9, c2: 6 }, g.pick([{ bold: true }, { fmt: '#,##0.00;[Red]-#,##0.00' }, { color: '#aa1122', italic: true }, { fill: '#ddeecc', align: 'center' as const }, { fmt: '0.0%', top: true }, { fmt: 'yyyy-mm-dd' }]));
    w.set(1, 20, 0, "'=not a formula");
    w.set(1, 21, 0, '=LET(x,A1:A3,y,SEQUENCE(2),IFERROR(SUM(FILTER(x,x>0))+MAP(y,LAMBDA(q,q*2)),y))');
    w.set(1, 24, 0, '=XLOOKUP("a",{"a","b"},{1,2})&"<&>"');
  });
  return w;
}
test('XLSX round trip preserves inputs, values and styles over random books', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const w = richBook(seed);
    const v = readXlsx(writeXlsx(w));
    assert.deepEqual(inputs(v), inputs(w), `seed ${seed}`);
    const remap = (d: Map<string, string>, x: Workbook): Map<string, string> => new Map([...d].map(([k, t]) => [k.replace(/^(\d+)/, (_, id: string) => x.engine.sheetName(Number(id))), t]));
    assert.deepEqual(diff(remap(dump(v), v), remap(dump(w), w)), [], `seed ${seed}`);
  }
});

test('XLSX settings, tables, rules and validation round trip, and python reads the package', async () => {
  const w = new Workbook('Année <1>');
  [['Item', 'Qty'], ['a', 2], ['b', 3]].forEach((row, r) => row.forEach((v, c) => w.setValue(1, r, c, v)));
  w.addTable('Sales', 1, { r1: 0, c1: 0, r2: 2, c2: 1 });
  w.set(1, 5, 0, '=SUM(Sales[Qty])');
  w.set(1, 6, 0, '=SEQUENCE(2,2)');
  w.set(1, 9, 0, 'tab\there & <there> \u0001 _x0041_');
  w.updateMeta(1, 'm', m => {
    m.frozenRows = 1; m.frozenCols = 2; m.colW[3] = 140; m.rowH[4] = 40;
    m.cf.push({ area: { r1: 0, c1: 0, r2: 5, c2: 1 }, rule: { k: 'cell', op: '>', a: '2', style: internStyle({ color: '#aa0000', fill: '#ffeeee' }) ?? {} } }, { area: { r1: 0, c1: 0, r2: 5, c2: 1 }, rule: { k: 'scale', colors: ['#ffffff', '#00aa00'] } }, { area: { r1: 0, c1: 2, r2: 5, c2: 2 }, rule: { k: 'formula', formula: 'A1>B1', style: internStyle({ bold: true }) ?? {} } });
    m.dv.push({ area: { r1: 0, c1: 4, r2: 9, c2: 4 }, kind: 'list', a: 'yes,no', message: 'Pick one' }, { area: { r1: 0, c1: 5, r2: 9, c2: 5 }, kind: 'whole', op: 'between', a: '1', b: '10' });
  });
  const bytes = writeXlsx(w), v = readXlsx(bytes);
  assert.deepEqual(v.meta(1).cf, w.meta(1).cf);
  assert.deepEqual(v.meta(1).dv, w.meta(1).dv);
  assert.deepEqual([v.meta(1).frozenRows, v.meta(1).frozenCols, v.meta(1).colW[3], v.meta(1).rowH[4]], [1, 2, 140, 40]);
  assert.equal(v.value(1, 5, 0), 5);
  assert.deepEqual(inputs(v), inputs(w));
  const dir = mkdtempSync(join(tmpdir(), 'ledgerline-'));
  try {
    const path = join(dir, 'book.xlsx');
    writeFileSync(path, bytes);
    const out = execFileSync('python3', ['-I', '-c', `
import sys, zipfile, xml.etree.ElementTree as ET
z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
for n in z.namelist(): ET.fromstring(z.read(n))
m = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
s = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
ss = [''.join(t.text for t in si.iter(m+'t')) for si in ET.fromstring(z.read('xl/sharedStrings.xml'))]
for c in s.iter(m+'c'):
    f = c.find(m+'f'); v = c.find(m+'v')
    if c.get('r') in ('A1','B3','A6','A7','B8'): print(c.get('r'), ss[int(v.text)] if c.get('t') == 's' else v.text, f.text if f is not None else '-', (f.get('ref') if f is not None else None) or '-')
print(ET.fromstring(z.read('xl/workbook.xml')).find(m+'sheets')[0].get('name'))
`, path], { encoding: 'utf8' });
    assert.equal(out.trim(), ['A1 Item - -', 'B3 3 - -', 'A6 5 SUM(Sales[Qty]) -', 'A7 1 _xlfn.SEQUENCE(2,2) A7:B8', 'B8 4 - -', 'Année <1>'].join('\n'));
    // A package built by python's zipfile with its own compression must read back too.
    execFileSync('python3', ['-I', '-c', `
import sys, zipfile
a = zipfile.ZipFile(sys.argv[1]); b = zipfile.ZipFile(sys.argv[2], 'w', zipfile.ZIP_DEFLATED, compresslevel=9)
for n in a.namelist(): b.writestr(n, a.read(n))
b.close()`, path, join(dir, 'b.xlsx')]);
    const { readFileSync } = await import('node:fs');
    assert.deepEqual(inputs(readXlsx(new Uint8Array(readFileSync(join(dir, 'b.xlsx'))))), inputs(w));
  } finally { rmSync(dir, { recursive: true }); }
});

test('shared formulas, inline strings and rich text from other writers', async () => {
  const { zip } = await import('../src/io/zip.ts');
  const te = new TextEncoder(), M = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const b = zip(new Map([
    ['xl/workbook.xml', `<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets><x:sheet name="S" sheetId="1" r:id="q"/></x:sheets></x:workbook>`],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="q" Target="/xl/worksheets/s.xml"/></Relationships>'],
    ['xl/sharedStrings.xml', `<sst ${M}><si><r><t>rich </t></r><r><t>text</t></r></si></sst>`],
    ['xl/worksheets/s.xml', `<worksheet ${M}><sheetData><row r="1"><c r="A1"><v>2</v></c><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*$A$1</f><v>0</v></c></row><row r="2"><c r="A2"><v>3</v></c><c r="B2"><f t="shared" si="0"/></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>hi</t></is></c><c r="C3" t="s"><v>0</v></c></row></sheetData></worksheet>`],
  ].map(([k, v]) => [k, te.encode(v)] as [string, Uint8Array])));
  const w = readXlsx(b);
  assert.deepEqual([w.value(1, 0, 1), w.value(1, 1, 1), w.value(1, 2, 0), w.value(1, 2, 2), w.formula(1, 1, 1)], [4, 6, 'hi', 'rich text', '=A2*$A$1']);
});

test('CSV: sniffing, quoting, python agreement', () => {
  assert.equal(sniff('a;b;c\n1,5;2,5;3\n'), ';');
  assert.equal(sniff('a\tb\n1\t2'), '\t');
  assert.deepEqual(parseCsv('a,"b ""q"", x",c\r\n"line\nbreak",,\n'), [['a', 'b "q", x', 'c'], ['line\nbreak', '', '']]);
  const g = new Rng(8), rows = Array.from({ length: 40 }, () => Array.from({ length: 5 }, () => g.pick(['x', '', 'a,b', 'q"q', 'l\nm', ' pad ', '12.5', 'é'])));
  for (const r of rows) r[0] = 'k' + r[0];
  const text = writeCsv(rows);
  assert.deepEqual(parseCsv(text, ','), rows);
  const py = execFileSync('python3', ['-I', '-c', 'import sys,csv,json,io; print(json.dumps(list(csv.reader(io.StringIO(sys.stdin.buffer.read().decode(), newline="")))))'], { input: text, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(py), rows);
  const w = new Workbook();
  importCsv(w, 1, 'n,d\n1.5,2024-02-29\n=1+1,"$2,000"');
  assert.deepEqual(exportRect(w, 1, { r1: 0, c1: 0, r2: 2, c2: 1 }), [['n', 'd'], ['1.5', '2024-02-29'], ['=1+1', '$2,000']]);
});

test('JSON round trip', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const w = new Workbook(), g = new Rng(seed * 11);
    w.addSheet('Other'); w.defineName('Rate', '=2');
    for (let i = 0; i < 40; i++) randomEdit(w, g);
    const v = fromJson(JSON.parse(JSON.stringify(toJson(w))) as BookJson);
    assert.deepEqual(inputs(v), inputs(w));
    assert.deepEqual([...dump(v).values()].sort(), [...dump(w).values()].sort());
  }
});
