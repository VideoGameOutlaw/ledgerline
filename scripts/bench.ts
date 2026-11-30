/** Timings quoted in the README: node scripts/bench.ts */
import { Workbook } from '../src/engine/workbook.ts';

const N = 100_000;
const time = (label: string, f: () => void): void => { const t = performance.now(); f(); console.log(`${label}: ${(performance.now() - t).toFixed(0)} ms`); };
const w = new Workbook();
w.edit('values', () => { for (let i = 0; i < N; i++) w.setValue(1, i, 0, i * 0.5 + 1); });
w.set(1, 0, 1, '=IF(A1>100,SQRT(A1)*3+A1^2/7,-A1%)+MAX(A1,5)');
const f = w.engine.sheets.get(1)?.get(0, 1)?.f;
if (!f) throw new Error('no formula');
time('fill 100,000 formulas (parse once, link, evaluate)', () => w.edit('fill', () => { for (let i = 1; i < N; i++) w.setFormula(1, i, 1, f); }));
for (const mode of ['interpreter', 'closures', 'auto'] as const) {
  w.engine.mode = mode;
  w.engine.recalcAll();
  time(`recalculate 100,000 formulas, ${mode === 'auto' ? 'WebAssembly' : mode}`, () => { w.engine.recalcAll(); });
}
w.set(1, 0, 3, '=SUM(A1:A100000)');
w.set(1, 1, 3, '=SUM(B:B)');
time('edit one input under two 100,000-cell sums', () => w.setValue(1, 500, 0, 3));
console.log(`  formulas evaluated: ${w.engine.stats.evaluated}`);
w.edit('chain', () => { w.setValue(1, 0, 5, 1); w.set(1, 1, 5, '=F1+1'); const g = w.engine.sheets.get(1)?.get(1, 5)?.f; if (g) for (let i = 2; i < N; i++) w.setFormula(1, i, 5, g); });
time('edit the head of a 100,000-cell chain', () => w.setValue(1, 0, 5, 2));
time('insert a row above 300,000 cells', () => w.insertRows(1, 100, 1));
console.log(`  formulas evaluated: ${w.engine.stats.evaluated}`);
