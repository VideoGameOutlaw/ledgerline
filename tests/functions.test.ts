import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CellError, type Scalar } from '../src/core/value.ts';
import { FUNCTIONS } from '../src/engine/context.ts';
import '../src/functions/index.ts';
import { calc } from './helpers.ts';

type Want = number | string | boolean | { e: string } | Want[][];
interface Case { f: string; v: Want; data: (string | number | null)[][] | null; tol: number }
const cases = JSON.parse(readFileSync(new URL('./reference.json', import.meta.url), 'utf8')) as Case[];

function match(got: Scalar, want: Want, tol: number): boolean {
  if (typeof want === 'number') return typeof got === 'number' && (got === want || Math.abs(got - want) <= tol * Math.max(1, Math.abs(want)));
  if (typeof want === 'object' && 'e' in want) return got instanceof CellError && got.code === want.e;
  return got === want;
}
function same(got: Scalar | Scalar[][], want: Want, tol: number): boolean {
  if (Array.isArray(want)) return Array.isArray(got) && got.length === want.length && want.every((row, r) => row.length === got[r].length && row.every((v, c) => match(got[r][c], v, tol)));
  return !Array.isArray(got) && match(got, want, tol);
}

for (const mode of ['auto', 'interpreter'] as const) {
  test(`${cases.length} reference values computed in Python (${mode})`, () => {
    const bad: string[] = [];
    for (const c of cases) { const got = calc(c.f, c.data ?? [], mode); if (!same(got, c.v, c.tol)) bad.push(`${c.f} gave ${JSON.stringify(got)}, reference ${JSON.stringify(c.v)}`); }
    assert.equal(bad.length, 0, '\n' + bad.join('\n'));
  });
}

test('every function has a reference case or a property test', () => {
  const text = cases.map(c => c.f).join('\n');
  const property = new Set(['RAND', 'RANDBETWEEN', 'RANDARRAY', 'NOW', 'TODAY']);
  const missing = [...FUNCTIONS.keys()].filter(n => !property.has(n) && !new RegExp(`(?<![A-Z0-9.])${n.replace(/\./g, '\\.')}[(,)]`).test(text));
  assert.deepEqual(missing, []);
  assert.ok(FUNCTIONS.size >= 340, String(FUNCTIONS.size));
});

test('random and clock functions', () => {
  const m = calc('=RANDARRAY(50,4,2,9,TRUE)') as number[][];
  assert.equal(m.length * m[0].length, 200);
  assert.ok(m.flat().every(v => Number.isInteger(v) && v >= 2 && v <= 9) && new Set(m.flat()).size === 8);
  const r = calc('=RAND()') as number, b = calc('=RANDBETWEEN(3,3)');
  assert.ok(r >= 0 && r < 1);
  assert.equal(b, 3);
  const now = calc('=NOW()') as number;
  assert.ok(Math.abs(now - 45351.5) < 0.6);
  assert.equal(calc('=TODAY()'), Math.floor(now));
});
