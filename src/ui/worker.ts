/** Background worker for asynchronous functions. */
function primeCount(n: number): number {
  if (n < 2) return 0;
  const sieve = new Uint8Array(Math.floor((n + 1) / 2));
  let count = 1;
  for (let i = 1; 2 * i + 1 <= n; i++) {
    if (sieve[i]) continue;
    count++;
    const p = 2 * i + 1;
    for (let j = (p * p - 1) >> 1; j < sieve.length && p * p <= n; j += p) sieve[j] = 1;
  }
  return count;
}
interface Ask { id: number; n: number }
const scope = self as unknown as { onmessage: (e: MessageEvent<Ask>) => void; postMessage(m: { id: number; value: number }): void };
scope.onmessage = e => scope.postMessage({ id: e.data.id, value: primeCount(e.data.n) });
