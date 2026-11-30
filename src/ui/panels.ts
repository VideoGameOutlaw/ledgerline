/** The side panel: recalculation visualiser, dependencies, functions, names, rules, what-if and pivots. */
import { a1, colName, parseRect, rectA1 } from '../core/address.ts';
import { CellError, toText } from '../core/value.ts';
import { FUNCTIONS } from '../engine/context.ts';
import type { Wave } from '../engine/engine.ts';
import type { CompareOp, CondRule, Validation } from '../engine/meta.ts';
import { internStyle } from '../engine/style.ts';
import { goalSeek, solveModel, type Model } from '../tools/whatif.ts';
import type { App } from './app.ts';
import { button, h } from './dom.ts';

export type PanelId = 'recalc' | 'deps' | 'functions' | 'names' | 'cond' | 'valid' | 'goal' | 'solver' | 'pivot' | 'filter';
const TITLES: Record<PanelId, string> = { recalc: 'Recalculation', deps: 'Dependencies', functions: 'Functions', names: 'Names and tables', cond: 'Conditional format', valid: 'Validation', goal: 'Goal seek', solver: 'Solver', pivot: 'Pivot table', filter: 'Filter' };
/** Panels that redraw when the selection moves; forms keep what was typed. */
const LIVE: PanelId[] = ['recalc', 'deps'];

export class Panels {
  private readonly app: App;
  private readonly root: HTMLElement;
  private id: PanelId | null = null;
  private wavePaper: HTMLCanvasElement | null = null;
  wave: { steps: Wave[]; at: number } = { steps: [], at: 0 };

  constructor(app: App, root: HTMLElement) { this.app = app; this.root = root; }

  show(id: PanelId): void {
    if (this.id === id) { this.close(); return; }
    this.id = id;
    this.app.watchWave = id === 'recalc';
    this.app.showDeps = id === 'deps';
    this.app.book.engine.trace = id === 'recalc' ? [] : null;
    this.root.hidden = false;
    this.build();
    this.app.refresh();
  }
  close(): void { this.id = null; this.root.hidden = true; this.app.watchWave = false; this.app.showDeps = false; this.app.book.engine.trace = null; this.app.grid.glows = []; this.app.refresh(); this.app.focusGrid(); }
  refresh(): void {
    if (!this.id) return;
    if (this.id === 'recalc') this.app.book.engine.trace ??= [];
    if (LIVE.includes(this.id)) this.build();
  }

  private build(): void {
    const id = this.id;
    if (!id) return;
    const body: Record<PanelId, () => (Node | string)[]> = { recalc: () => this.recalc(), deps: () => this.deps(), functions: () => this.functions(), names: () => this.names(), cond: () => this.cond(), valid: () => this.valid(), goal: () => this.goal(), solver: () => this.solver(), pivot: () => this.pivot(), filter: () => this.filter() };
    this.root.replaceChildren(h('h2', {}, TITLES[id], button('Close', 'Close the panel', () => this.close())), ...body[id]());
    this.root.setAttribute('aria-label', TITLES[id]);
  }
  private field(label: string, value: string): { row: HTMLElement; get(): string; input: HTMLInputElement } { const input = h('input', { type: 'text', value, spellcheck: 'false' }); return { row: h('label', {}, label, input), get: () => input.value.trim(), input }; }
  private choice(label: string, options: [string, string][]): { row: HTMLElement; get(): string } { const s = h('select', {}, ...options.map(([v, t]) => h('option', { value: v }, t))); return { row: h('label', {}, label, s), get: () => s.value }; }
  private act(label: string, f: (say: (t: string) => void) => void, out: HTMLElement): HTMLButtonElement { const b = button(label, label, () => { out.textContent = ''; try { f(t => { out.textContent = t; }); } catch (e) { out.textContent = e instanceof Error ? e.message : String(e); } }); b.classList.add('act'); return b; }
  private sel(): string { return rectA1(this.app.grid.sel); }

  private recalc(): (Node | string)[] {
    const e = this.app.book.engine, st = e.stats, row = (k: string, v: string): HTMLElement => h('tr', {}, h('td', {}, k), h('td', {}, v)), n = (v: number): string => v.toLocaleString('en');
    let formulas = 0, ranges = 0, edges = 0;
    for (const s of e.sheets.values()) s.eachCell(c => { if (c.f) formulas++; });
    for (const g of e.graph.sheets.values()) { ranges += g.byId.size; edges += g.cells.size; }
    this.wavePaper = h('canvas', { role: 'img', 'aria-label': 'Cells evaluated at each height of the last recalculation', style: 'height:150px' });
    const iter = h('input', { type: 'checkbox', change: () => { e.iterative = { ...e.iterative, on: iter.checked }; e.recalcAll(); this.app.book.version++; this.app.refresh(); } });
    iter.checked = e.iterative.on;
    const again = button('Recalculate all', 'Evaluate every formula', () => { e.recalcAll(); this.app.book.version++; this.app.grid.glows = []; this.replay(); });
    const replay = button('Replay wave', 'Play the last recalculation again', () => this.replay());
    again.classList.add('act'); replay.classList.add('act');
    queueMicrotask(() => this.drawWave(1));
    return [h('p', {}, 'Amber cells were evaluated and changed; blue cells were evaluated and stayed the same, so the wave stops there.'), this.wavePaper,
      h('table', {}, row('Evaluated', n(st.evaluated)), row('Changed', n(st.changed)), row('Cut off, unchanged', n(st.cutoffs)), row('By WebAssembly', n(st.wasm)), row('Time', `${st.ms.toFixed(2)} ms`)),
      h('h3', {}, 'Graph'), h('table', {}, row('Formula cells', n(formulas)), row('Distinct formulas', n(e.formulas.size)), row('Cell edges', n(edges)), row('Range nodes', n(ranges)), row('Last frame', `${this.app.grid.frameMs.toFixed(1)} ms`)),
      again, replay, h('label', { style: 'grid-template-columns:20px 1fr;margin-top:12px' }, iter, 'Iterate circular references')];
  }
  private replay(): void {
    const e = this.app.book.engine;
    if (!e.trace?.length) e.trace = this.wave.steps.slice();
    this.app.playWave();
    this.build();
  }

  /** Bars of evaluated cells per height, with the part the wave has passed in full ink. */
  drawWave(p: number): void {
    const cv = this.wavePaper;
    if (!cv?.isConnected) return;
    const W = cv.clientWidth, H = 150, d = Math.min(3, window.devicePixelRatio || 1), g = cv.getContext('2d');
    if (!g) return;
    if (cv.width !== Math.round(W * d)) { cv.width = Math.round(W * d); cv.height = H * d; }
    g.setTransform(d, 0, 0, d, 0, 0);
    g.fillStyle = '#fcfcf6'; g.fillRect(0, 0, W, H);
    const steps = this.wave.steps;
    g.font = '12px Georgia, serif'; g.fillStyle = '#5d6b5f'; g.textAlign = 'left';
    if (!steps.length) { g.fillText('Change a cell to see its wave', 12, H / 2); return; }
    const lo = Math.min(...steps.slice(0, 5000).map(s => s.height)), hi = Math.max(...steps.slice(-5000).map(s => s.height)), bins = Math.min(hi - lo + 1, 60);
    const a = new Array<number>(bins).fill(0), b = new Array<number>(bins).fill(0), of = (h_: number): number => Math.min(bins - 1, Math.floor(((h_ - lo) / (hi - lo + 1)) * bins));
    for (const s of steps) { if (s.changed) a[of(s.height)]++; else b[of(s.height)]++; }
    const top = Math.max(...a.map((v, i) => v + b[i])), bw = Math.min(26, (W - 24) / bins);
    a.forEach((v, i) => {
      const x = 12 + i * bw, k = (H - 46) / top, passed = i / bins <= p;
      g.globalAlpha = passed ? 1 : 0.25;
      g.fillStyle = '#d99a2b'; g.fillRect(x, H - 24 - v * k, Math.max(1, bw - 1), v * k);
      g.fillStyle = '#8ba3bd'; g.fillRect(x, H - 24 - (v + b[i]) * k, Math.max(1, bw - 1), b[i] * k);
    });
    g.globalAlpha = 1;
    g.fillStyle = '#b4c9b2'; g.fillRect(12, H - 24, W - 24, 1);
    g.fillStyle = '#5d6b5f';
    g.fillText(`height ${lo}`, 12, H - 8);
    g.textAlign = 'right'; g.fillText(`height ${hi}`, W - 12, H - 8);
    g.textAlign = 'left'; g.fillText(`${top} cells at the widest height`, 12, 14);
  }

  private deps(): (Node | string)[] {
    const app = this.app, e = app.book.engine, { r, c } = app.grid.active, cell = e.sheets.get(app.sheet)?.get(r, c);
    const go = (sheet: number, r1: number, c1: number, text: string): HTMLElement => h('div', {}, h('button', { class: 'link', type: 'button', click: () => { if (sheet !== app.sheet) app.goSheet(sheet); const q = parseRect(text.split('!').pop() ?? ''); app.select(q ?? { r1, c1, r2: r1, c2: c1 }); } }, text));
    const name = (s: number): string => (s === app.sheet ? '' : e.sheetName(s) + '!');
    const pre = cell ? e.precedents(cell) : [], dep = e.dependents(app.sheet, r, c);
    return [h('p', {}, `${a1(r, c)} shows ${app.describe(r, c) || 'nothing'}${cell?.f ? `, at height ${cell.height}` : ''}${cell?.anchor ? `, spilled from ${a1(cell.anchor.r, cell.anchor.c)}` : ''}${cell?.scc ? ', on a circular reference' : ''}.`),
      ...(cell?.f ? [h('h3', {}, 'R1C1'), h('p', {}, '=' + e.print(cell.f.ast, r, c, true)), h('p', {}, `Shared by ${cell.f.users.toLocaleString('en')} cell${cell.f.users > 1 ? 's' : ''}.`)] : []),
      h('h3', {}, 'Reads'), ...(pre.length ? pre.map(a => go(a.sheet, a.r1, a.c1, name(a.sheet) + rectA1(a))) : [h('p', {}, 'No other cells')]),
      h('h3', {}, `Read by${dep.length > 40 ? ` ${dep.length.toLocaleString('en')} cells` : ''}`), ...(dep.length ? dep.slice(0, 40).map(d => go(d.sheet, d.r, d.c, name(d.sheet) + a1(d.r, d.c))) : [h('p', {}, 'No other cells')])];
  }

  private functions(): (Node | string)[] {
    const q = h('input', { type: 'text', placeholder: 'Search', 'aria-label': 'Search functions' }), list = h('div');
    const fill = (): void => {
      const t = q.value.toLowerCase(), by = new Map<string, HTMLElement[]>();
      for (const d of [...FUNCTIONS.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (t && !d.name.toLowerCase().includes(t) && !d.help.toLowerCase().includes(t)) continue;
        const el = h('p', {}, h('b', {}, d.sig), h('br'), d.help);
        const g = by.get(d.group);
        if (g) g.push(el); else by.set(d.group, [el]);
      }
      list.replaceChildren(...[...by].sort((a, b) => (a[0] < b[0] ? -1 : 1)).flatMap(([g, els]) => [h('h3', {}, g), ...els]));
    };
    q.addEventListener('input', fill);
    fill();
    return [h('p', {}, `${FUNCTIONS.size} functions, with LET and LAMBDA built into the language.`), q, list];
  }

  private names(): (Node | string)[] {
    const { book, sheet } = this.app, e = book.engine, out = h('p', { class: 'say' }), n = this.field('Name', ''), f = this.field('Refers to', `=${e.sheetName(sheet)}!${this.sel()}`);
    return [n.row, f.row, this.act('Define', () => { book.defineName(n.get(), f.get().startsWith('=') ? f.get() : '=' + f.get()); this.build(); }, out), out,
      h('table', {}, ...[...e.names.values()].map(x => h('tr', {}, h('td', {}, x.name, h('br'), h('small', {}, '=' + e.print(x.node, 0, 0))), h('td', {}, button('Delete', `Delete ${x.name}`, () => { book.defineName(x.name, null); this.build(); }))))),
      ...(e.tables.size ? [h('h3', {}, 'Tables'), ...[...e.tables.values()].map(t => h('p', {}, h('b', {}, t.name), ` ${e.sheetName(t.sheet)}!${rectA1(t)}: ${t.columns.join(', ')}`))] : [])];
  }

  private cond(): (Node | string)[] {
    const { book, sheet } = this.app, out = h('p', { class: 'say' }), area = this.field('Cells', this.sel()), kind = this.choice('Rule', [['>', 'greater than'], ['<', 'less than'], ['=', 'equal to'], ['between', 'between'], ['formula', 'formula is true'], ['top', 'top n'], ['duplicate', 'duplicates'], ['scale', 'colour scale'], ['bar', 'data bars']]), a = this.field('Value', '0'), b = this.field('And', '');
    const list = book.meta(sheet).cf;
    return [area.row, kind.row, a.row, b.row, this.act('Add rule', () => {
      const rect = parseRect(area.get()), k = kind.get(), style = internStyle({ fill: '#f3dcd3', color: '#8a1f1f' }) ?? {};
      if (!rect) throw new Error('Cells must be a range such as A1:B9');
      const rule: CondRule = k === 'formula' ? { k: 'formula', formula: a.get().replace(/^=/, ''), style } : k === 'top' ? { k: 'top', n: Number(a.get()) || 10, style } : k === 'duplicate' ? { k: 'duplicate', style } : k === 'scale' ? { k: 'scale', colors: ['#fcfcf6', '#8fb79a'] } : k === 'bar' ? { k: 'bar', color: '#b9cfae' } : { k: 'cell', op: k as CompareOp, a: a.get(), ...(b.get() ? { b: b.get() } : {}), style };
      book.updateMeta(sheet, 'Conditional format', m => { m.cf.push({ area: rect, rule }); });
      this.build();
    }, out), out, h('table', {}, ...list.map((x, i) => h('tr', {}, h('td', {}, `${rectA1(x.area)}: ${x.rule.k}`), h('td', {}, button('Delete', 'Delete this rule', () => { book.updateMeta(sheet, 'Delete rule', m => { m.cf.splice(i, 1); }); this.build(); })))))];
  }

  private valid(): (Node | string)[] {
    const { book, sheet } = this.app, out = h('p', { class: 'say' }), area = this.field('Cells', this.sel()), kind = this.choice('Allow', [['list', 'list'], ['whole', 'whole number'], ['decimal', 'number'], ['date', 'date'], ['textLength', 'text length'], ['custom', 'formula']]), op = this.choice('That is', [['between', 'between'], ['>', 'greater than'], ['<', 'less than'], ['>=', 'at least'], ['<=', 'at most'], ['=', 'equal to'], ['<>', 'not equal to']]), a = this.field('First', 'yes,no'), b = this.field('Second', ''), msg = this.field('Message', '');
    return [h('p', {}, 'A list is either words with commas or a reference such as =A1:A9.'), area.row, kind.row, op.row, a.row, b.row, msg.row, this.act('Add rule', () => {
      const rect = parseRect(area.get()), k = kind.get() as Validation['kind'];
      if (!rect) throw new Error('Cells must be a range such as A1:B9');
      book.updateMeta(sheet, 'Validation', m => { m.dv.push({ area: rect, kind: k, a: a.get(), ...(k !== 'list' && k !== 'custom' ? { op: op.get() as CompareOp } : {}), ...(b.get() ? { b: b.get() } : {}), ...(msg.get() ? { message: msg.get() } : {}) }); });
      this.build();
    }, out), out, h('table', {}, ...book.meta(sheet).dv.map((x, i) => h('tr', {}, h('td', {}, `${rectA1(x.area)}: ${x.kind} ${x.a}`), h('td', {}, button('Delete', 'Delete this rule', () => { book.updateMeta(sheet, 'Delete rule', m => { m.dv.splice(i, 1); }); this.build(); })))))];
  }

  private at(text: string): { sheet: number; r: number; c: number } { const q = parseRect(text); if (!q) throw new Error(`${text || 'Blank'} is not a cell`); return { sheet: this.app.sheet, r: q.r1, c: q.c1 }; }
  private goal(): (Node | string)[] {
    const out = h('p', { class: 'say', 'aria-live': 'polite' }), { r, c } = this.app.grid.active, t = this.field('Set cell', a1(r, c)), g = this.field('To value', '0'), v = this.field('By changing', '');
    return [t.row, g.row, v.row, this.act('Seek', say => { const x = goalSeek(this.app.book, this.at(t.get()), Number(g.get()), this.at(v.get())); say(x === null ? 'No solution found from this starting value.' : `${v.get().toUpperCase()} is now ${x}`); }, out), out];
  }
  private solver(): (Node | string)[] {
    const out = h('p', { class: 'say', 'aria-live': 'polite' }), plan = this.app.book.engine.sheetName(this.app.sheet) === 'Production plan', o = this.field('Objective', plan ? 'E9' : ''), goal = this.choice('Goal', [['max', 'maximise'], ['min', 'minimise']]), v = this.field('Change', plan ? 'B7:D7' : ''), cons = h('textarea', { rows: '4', spellcheck: 'false', 'aria-label': 'Constraints' }), int = h('input', { type: 'checkbox' });
    cons.value = plan ? 'E10<=F10\nE11<=F11\nE12<=F12' : '';
    return [h('p', {}, 'Linear models. Variables are never negative. One constraint per line, such as E10<=F10 or B4>=3.'), o.row, goal.row, v.row, h('h3', {}, 'Constraints'), cons, h('label', { style: 'grid-template-columns:20px 1fr' }, int, 'Whole numbers only'), this.act('Solve', say => {
      const q = parseRect(v.get());
      if (!q) throw new Error('Change must be a range');
      const vars: Model['vars'] = [];
      for (let r = q.r1; r <= q.r2; r++) for (let c = q.c1; c <= q.c2; c++) vars.push({ sheet: this.app.sheet, r, c });
      const constraints = cons.value.split('\n').map(s => s.trim()).filter(Boolean).map(s => { const m = /^([A-Za-z]+\d+)\s*(<=|>=|=)\s*(.+)$/.exec(s); if (!m) throw new Error(`Cannot read constraint ${s}`); const rhs = Number(m[3]); return { left: this.at(m[1]), op: m[2] as '<=' | '>=' | '=', right: Number.isFinite(rhs) ? rhs : this.at(m[3]) }; });
      const r = solveModel(this.app.book, { objective: this.at(o.get()), maximize: goal.get() === 'max', vars, constraints, integer: int.checked });
      say(r === 'nonlinear' ? 'The model is not linear in these cells.' : r.status === 'optimal' ? `Optimal: ${Number(r.value.toPrecision(10))} after ${r.pivots} pivots${r.nodes > 1 ? ` and ${r.nodes} branches` : ''}.` : `The model is ${r.status}.`);
    }, out), out];
  }

  private pivot(): (Node | string)[] {
    const app = this.app, out = h('p', { class: 'say' }), s = app.grid.sel, a = s.r1 === s.r2 ? app.region(s.r1, s.c1) : s, cols: [string, string][] = [];
    for (let c = a.c1; c <= a.c2; c++) { const v = app.book.value(app.sheet, a.r1, c); cols.push([String(c), v === null || v instanceof CellError ? colName(c) : toText(v)]); }
    const rows = this.choice('Rows', cols), across = this.choice('Columns', [['', '(none)'], ...cols]), vals = this.choice('Values', [...cols].reverse()), agg = this.choice('Summarise by', ['SUM', 'COUNT', 'AVERAGE', 'MAX', 'MIN', 'MEDIAN'].map(x => [x, x.toLowerCase()])), to = this.field('Place at', a1(a.r1, a.c2 + 2));
    return [h('p', {}, `Source ${rectA1(a)}. The pivot is a PIVOTBY or GROUPBY formula, so it stays current.`), rows.row, across.row, vals.row, agg.row, to.row, this.act('Insert pivot', () => {
      const col = (c: string): string => `$${colName(Number(c))}$${a.r1 + 1}:$${colName(Number(c))}$${a.r2 + 1}`, at = this.at(to.get());
      app.book.set(app.sheet, at.r, at.c, across.get() ? `=PIVOTBY(${col(rows.get())},${col(across.get())},${col(vals.get())},${agg.get()},1)` : `=GROUPBY(${col(rows.get())},${col(vals.get())},${agg.get()},1)`);
      app.select({ r1: at.r, c1: at.c, r2: at.r, c2: at.c });
    }, out), out];
  }

  private filter(): (Node | string)[] {
    const app = this.app, { book, sheet } = app, { r, c } = app.grid.active, now = book.meta(sheet).filter, area = now?.area ?? app.region(r, c), out = h('p', { class: 'say' });
    const values = new Set<string>();
    for (let q = area.r1 + 1; q <= Math.min(area.r2, area.r1 + 5000); q++) values.add(book.display(sheet, q, c).text);
    const chosen = now?.cols[c]?.values, boxes = [...values].sort().slice(0, 200).map(t => { const i = h('input', { type: 'checkbox' }); i.checked = !chosen || chosen.includes(t); return { t, i, row: h('label', { style: 'grid-template-columns:20px 1fr' }, i, t || '(blank)') }; });
    return [h('p', {}, `Column ${colName(c)} of ${rectA1(area)}.`), this.act('Apply', () => { const on = boxes.filter(b => b.i.checked).map(b => b.t), cols = { ...now?.cols }; if (on.length === boxes.length) delete cols[c]; else cols[c] = { values: on }; book.setFilter(sheet, area, cols); }, out), this.act('All', () => { for (const b of boxes) b.i.checked = true; }, out), this.act('None', () => { for (const b of boxes) b.i.checked = false; }, out), out, ...boxes.map(b => b.row)];
  }
}
