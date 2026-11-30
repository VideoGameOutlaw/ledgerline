/** Entry point. */
import type { Scalar } from '../core/value.ts';
import { ERR } from '../core/value.ts';
import { raw } from '../engine/context.ts';
import { App } from './app.ts';

// An asynchronous function: the cell reads #BUSY! until the worker answers.
raw('Async', 'PRIMECOUNT(limit)', 'Counts primes up to a limit on a background worker', (a, x) => { const n = Math.floor(x.num(a[0])); return n > 2e8 ? ERR.NUM : x.host.asyncCall('PRIMECOUNT', [n], x); });

const root = document.getElementById('app');
if (root) {
  const app = new App(root);
  let worker: Worker | null = null, next = 0;
  const waiting = new Map<number, (v: Scalar) => void>();
  const primes = (args: Scalar[]): Promise<Scalar> => new Promise(done => {
    if (!worker) { worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }); worker.onmessage = (e: MessageEvent<{ id: number; value: number }>) => { waiting.get(e.data.id)?.(e.data.value); waiting.delete(e.data.id); }; }
    waiting.set(++next, done);
    worker.postMessage({ id: next, n: args[0] });
  });
  const use = app.use.bind(app);
  app.book.engine.asyncFns.set('PRIMECOUNT', primes);
  app.use = (book, at) => { book.engine.asyncFns.set('PRIMECOUNT', primes); use(book, at); };
  const want = location.hash.slice(1);
  if (want) app.open(want);
  app.focusGrid();
  (window as unknown as { ledgerline: App }).ledgerline = app;
}
