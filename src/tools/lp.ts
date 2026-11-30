/** Two-phase primal simplex with Bland's rule, and branch and bound on top of it. */
export interface Lp { c: number[]; rows: { a: number[]; op: '<=' | '>=' | '='; b: number }[]; maximize: boolean; integer?: boolean[] }
export interface LpResult { status: 'optimal' | 'infeasible' | 'unbounded' | 'limit'; x: number[]; value: number; nodes: number; pivots: number }

const EPS = 1e-9;

function simplex(lp: Lp): { status: LpResult['status']; x: number[]; value: number; pivots: number } {
  const n = lp.c.length, rows = lp.rows.map(r => (r.b < 0 ? { a: r.a.map(v => -v), b: -r.b, op: r.op === '<=' ? '>=' as const : r.op === '>=' ? '<=' as const : r.op } : r));
  const m = rows.length, slack = rows.filter(r => r.op !== '=').length, art = rows.filter(r => r.op !== '<=').length, w = n + slack + art;
  const T: number[][] = [], basis: number[] = [];
  let s = n, t = n + slack, pivots = 0;
  for (const r of rows) {
    const line = new Array<number>(w + 1).fill(0);
    r.a.forEach((v, j) => { line[j] = v; });
    line[w] = r.b;
    if (r.op === '<=') { line[s] = 1; basis.push(s++); } else { if (r.op === '>=') line[s++] = -1; line[t] = 1; basis.push(t++); }
    T.push(line);
  }
  const run = (cost: number[], usable: number): 'optimal' | 'unbounded' | 'limit' => {
    const z = new Array<number>(w + 1).fill(0);
    for (let j = 0; j <= w; j++) { z[j] = j < w ? -cost[j] : 0; for (let i = 0; i < m; i++) z[j] += cost[basis[i]] * T[i][j]; }
    for (let it = 0; it < 20000; it++) {
      // Dantzig's rule while progress is quick, Bland's rule afterwards so that it cannot cycle.
      let e = -1;
      for (let j = 0; j < usable; j++) if (z[j] < -EPS && (e < 0 || (it < 500 && z[j] < z[e]))) e = j;
      if (e < 0) return 'optimal';
      let l = -1;
      for (let i = 0; i < m; i++) if (T[i][e] > EPS && (l < 0 || T[i][w] / T[i][e] < T[l][w] / T[l][e] - 1e-12 || (Math.abs(T[i][w] / T[i][e] - T[l][w] / T[l][e]) <= 1e-12 && basis[i] < basis[l]))) l = i;
      if (l < 0) return 'unbounded';
      pivots++;
      const p = T[l][e], L = T[l];
      for (let j = 0; j <= w; j++) L[j] /= p;
      for (let i = 0; i < m; i++) { const f = T[i][e]; if (i !== l && f !== 0) for (let j = 0; j <= w; j++) T[i][j] -= f * L[j]; }
      const f = z[e];
      for (let j = 0; j <= w; j++) z[j] -= f * L[j];
      basis[l] = e;
    }
    return 'limit';
  };
  const bad = (status: LpResult['status']): { status: LpResult['status']; x: number[]; value: number; pivots: number } => ({ status, x: [], value: NaN, pivots });
  if (art) {
    const cost = new Array<number>(w).fill(0).map((_, j) => (j >= n + slack ? -1 : 0));
    if (run(cost, w) === 'limit') return bad('limit');
    let inf = 0;
    for (let i = 0; i < m; i++) if (basis[i] >= n + slack) inf += T[i][w];
    if (inf > 1e-7) return bad('infeasible');
    for (let i = 0; i < m; i++) {
      if (basis[i] < n + slack) continue;
      const e = T[i].findIndex((v, j) => j < n + slack && Math.abs(v) > EPS);
      if (e < 0) continue;
      const p = T[i][e];
      for (let j = 0; j <= w; j++) T[i][j] /= p;
      for (let k = 0; k < m; k++) { const f = T[k][e]; if (k !== i && f !== 0) for (let j = 0; j <= w; j++) T[k][j] -= f * T[i][j]; }
      basis[i] = e;
    }
  }
  const sign = lp.maximize ? 1 : -1, cost = new Array<number>(w).fill(0);
  lp.c.forEach((v, j) => { cost[j] = sign * v; });
  const r = run(cost, n + slack);
  if (r !== 'optimal') return bad(r);
  const x = new Array<number>(n).fill(0);
  basis.forEach((b, i) => { if (b < n) x[b] = Math.abs(T[i][w]) < EPS ? 0 : T[i][w]; });
  return { status: 'optimal', x, value: lp.c.reduce((q, v, j) => q + v * x[j], 0), pivots };
}

/** Variables are non-negative. Depth-first branch and bound with bound pruning. */
export function solveLp(lp: Lp, limit = 5000): LpResult {
  const root = simplex(lp);
  let pivots = root.pivots, nodes = 1;
  if (root.status !== 'optimal' || !lp.integer?.some(Boolean)) return { ...root, nodes };
  let best: { x: number[]; value: number } | null = null;
  const better = (v: number): boolean => !best || (lp.maximize ? v > best.value + EPS : v < best.value - EPS);
  const stack: { lp: Lp; r: typeof root }[] = [{ lp, r: root }];
  for (let node = stack.pop(); node; node = stack.pop()) {
    const { r } = node;
    if (!better(r.value)) continue;
    let k = -1, gap = 1e-6;
    r.x.forEach((v, j) => { if (lp.integer?.[j]) { const g = Math.abs(v - Math.round(v)); if (g > gap) { gap = g; k = j; } } });
    if (k < 0) { best = { x: r.x.map((v, j) => (lp.integer?.[j] ? Math.round(v) : v)), value: r.value }; continue; }
    const unit = lp.c.map((_, j) => (j === k ? 1 : 0));
    for (const row of [{ a: unit, op: '>=' as const, b: Math.ceil(r.x[k]) }, { a: unit, op: '<=' as const, b: Math.floor(r.x[k]) }]) {
      if (nodes >= limit) break;
      const sub = { ...node.lp, rows: [...node.lp.rows, row] }, q = simplex(sub);
      nodes++;
      pivots += q.pivots;
      if (q.status === 'optimal' && better(q.value)) stack.push({ lp: sub, r: q });
    }
  }
  if (!best) return { status: nodes >= limit ? 'limit' : 'infeasible', x: [], value: NaN, nodes, pivots };
  const b: { x: number[]; value: number } = best;
  return { status: nodes >= limit ? 'limit' : 'optimal', x: b.x, value: lp.c.reduce((q, v, j) => q + v * b.x[j], 0), nodes, pivots };
}
