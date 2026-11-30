import test from 'node:test';
import assert from 'node:assert/strict';
import { a1 } from '../src/core/address.ts';
import { Workbook } from '../src/engine/workbook.ts';
import { COLS, formula, randomEdit, ROWS } from './generate.ts';
import { diff, dump, retype, Rng } from './helpers.ts';

test('incremental recalculation equals typing the final book from scratch, across random edit sequences', () => {
  let edits = 0, checks = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const g = new Rng(seed * 7919);
    const w = new Workbook();
    w.addSheet('Other');
    w.defineName('Rate', '=2');
    for (let i = 0; i < 60; i++) {
      randomEdit(w, g);
      edits++;
      if (i % 6 === 5) {
        const full = retype(w, g, i % 12 === 5 ? 'closures' : 'interpreter');
        const d = diff(dump(w), dump(full));
        checks++;
        if (d.length) {
          const cells = d.map(x => x.split(':')[0]).map(x => { const [id, rc] = x.split('!'), [r, c] = rc.split(',').map(Number); return `${id}!${a1(r, c)} ${w.input(Number(id), r, c)}`; });
          assert.fail(`seed ${seed} step ${i}\n${d.join('\n')}\n${cells.join('\n')}`);
        }
      }
    }
  }
  assert.equal(edits, 18000);
  assert.ok(checks === 3000);
});

test('undo returns to the exact starting state and redo to the final one', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const g = new Rng(seed * 104729);
    const w = new Workbook();
    w.addSheet('Other');
    w.defineName('Rate', '=2');
    for (let i = 0; i < 20; i++) w.set(1, g.int(ROWS), g.int(COLS), formula(g));
    w.clearHistory();
    const texts = (): string => { const out: string[] = []; for (const id of w.order) w.engine.sheets.get(id)?.eachCell(c => { if (c.hasContent) out.push(`${id}!${c.r},${c.c}=${w.input(id, c.r, c.c)}`); }); return out.sort().join('\n'); };
    const start = [texts(), dump(w)] as const;
    for (let i = 0; i < 30; i++) randomEditNoUndo(w, g);
    const end = [texts(), dump(w)] as const;
    while (w.undo() !== null) { /* unwind */ }
    assert.equal(texts(), start[0], `seed ${seed}`);
    assert.deepEqual(diff(dump(w), start[1]), [], `seed ${seed}`);
    while (w.redo() !== null) { /* replay */ }
    assert.equal(texts(), end[0], `seed ${seed}`);
    assert.deepEqual(diff(dump(w), end[1]), [], `seed ${seed}`);
  }
});

function randomEditNoUndo(w: Workbook, g: Rng): void {
  const undo = w.undo, redo = w.redo;
  w.undo = () => null;
  w.redo = () => null;
  try { randomEdit(w, g); } finally { w.undo = undo; w.redo = redo; }
}
