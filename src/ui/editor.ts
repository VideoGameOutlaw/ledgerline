/** Formula editing shared by the formula bar and the in-cell box: colouring, reference marks, completion and argument help. */
import { a1, parseRect, rectA1, type Rect } from '../core/address.ts';
import { tokenize, type Token } from '../core/parser.ts';
import { FUNCTIONS } from '../engine/context.ts';
import type { Workbook } from '../engine/workbook.ts';
import type { Mark } from './grid.ts';

const COLORS = ['#1d3f78', '#8a2f3c', '#2f5d4a', '#a5641c', '#6b5a8a', '#2f7180'];
const esc = (s: string): string => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);

export interface Painted { html: string; marks: Mark[] }

/** Colours formula text and lists the rectangles it mentions. */
export function paintFormula(text: string, book: Workbook, sheet: number): Painted {
  if (!text.startsWith('=')) return { html: esc(text) + '​', marks: [] };
  let toks: Token[];
  try { toks = tokenize(text.slice(1), false, true); } catch { return { html: esc(text), marks: [] }; }
  const marks: Mark[] = [], seen = new Map<string, string>();
  let html = '<span style="color:#5d6b5f">=</span>', at = 0, on: number | null = null;
  toks.forEach((t, i) => {
    html += esc(text.slice(1 + at, 1 + t.pos));
    const src = esc(text.slice(1 + t.pos, 1 + t.end));
    at = t.end;
    if (t.k === 'sheet') { on = book.engine.sheetByName(t.s); html += `<span style="color:#5d6b5f">${src}</span>`; return; }
    if (t.k === 'ref') {
      const prev = toks[i - 1], next = toks[i + 1], far = toks[i + 2];
      let rect = parseRect(t.s);
      const joined = prev?.k === 'op' && prev.s === ':' && toks[i - 2]?.k === 'ref';
      const key = (on ?? sheet) + (joined ? toks[i - 2].s + ':' + t.s : next?.s === ':' && far?.k === 'ref' ? t.s + ':' + far.s : t.s);
      if (next?.s === ':' && far?.k === 'ref') rect = parseRect(`${t.s}:${far.s}`);
      let color = seen.get(key);
      if (!color) { color = COLORS[seen.size % COLORS.length]; seen.set(key, color); }
      if (rect && !joined) marks.push({ sheet: on ?? sheet, rect, color });
      html += `<span style="color:${color}">${src}</span>`;
      if (next?.s !== ':') on = null;
      return;
    }
    if (t.k === 'op' && t.s === ':') { html += src; return; }
    on = null;
    const style = t.k === 'func' ? 'color:#1c211d;font-weight:bold' : t.k === 'str' ? 'color:#2f5d4a' : t.k === 'num' || t.k === 'bool' ? 'color:#8a4a1c' : t.k === 'err' ? 'color:#a02626' : t.k === 'table' || t.k === 'name' ? 'color:#6b5a8a' : '';
    html += style ? `<span style="${style}">${src}</span>` : src;
  });
  html += esc(text.slice(1 + at));
  return { html: html + '​', marks };
}

interface View { box: HTMLElement; pre: HTMLElement; area: HTMLTextAreaElement }

export class Editor {
  readonly bar: View;
  readonly cell: View;
  private readonly pop: HTMLElement;
  private items: string[] = [];
  private pick = 0;
  private inserted: { from: number; to: number } | null = null;
  active = false;
  view: View;
  book: Workbook;
  sheet: () => number;
  onChange: (marks: Mark[]) => void = () => undefined;
  onCommit: (move: 'down' | 'up' | 'right' | 'left' | 'stay' | 'fill') => void = () => undefined;
  onCancel: () => void = () => undefined;
  onStart: () => void = () => undefined;
  /** In point mode an arrow key moves the reference being inserted. */
  onPoint: (key: string, shift: boolean) => void = () => undefined;

  constructor(bar: HTMLElement, cell: HTMLElement, book: Workbook, sheet: () => number) {
    const make = (box: HTMLElement, label: string): View => {
      const pre = document.createElement('pre'), area = document.createElement('textarea');
      pre.setAttribute('aria-hidden', 'true');
      area.spellcheck = false; area.rows = 1;
      area.setAttribute('aria-label', label);
      area.setAttribute('autocapitalize', 'off'); area.setAttribute('autocomplete', 'off');
      box.append(pre, area);
      return { box, pre, area };
    };
    this.bar = make(bar, 'Formula bar');
    this.cell = make(cell, 'Cell editor');
    this.view = this.bar;
    this.book = book;
    this.sheet = sheet;
    this.pop = document.createElement('div');
    this.pop.className = 'ac'; this.pop.hidden = true; this.pop.setAttribute('role', 'listbox');
    document.body.append(this.pop);
    for (const v of [this.bar, this.cell]) {
      v.area.addEventListener('focus', () => { this.view = v; if (!this.active) { this.active = true; this.onStart(); } });
      v.area.addEventListener('input', () => { this.inserted = null; this.set(v.area.value); this.suggest(); });
      v.area.addEventListener('keydown', e => this.key(e));
      v.area.addEventListener('click', () => { this.inserted = null; this.suggest(); });
      v.area.addEventListener('blur', () => { setTimeout(() => { if (document.activeElement !== this.view.area) this.pop.hidden = true; }, 150); });
    }
  }

  get text(): string { return this.bar.area.value; }
  set(text: string): void {
    const p = paintFormula(text, this.book, this.sheet());
    for (const v of [this.bar, this.cell]) { if (v.area.value !== text) v.area.value = text; v.pre.innerHTML = p.html; }
    this.onChange(p.marks);
  }
  begin(where: 'bar' | 'cell', text: string): void {
    this.active = true;
    this.inserted = null;
    this.set(text);
    this.view = where === 'bar' ? this.bar : this.cell;
    this.view.area.focus();
    this.view.area.setSelectionRange(text.length, text.length);
    this.onStart();
    this.suggest();
  }
  end(): void { this.active = false; this.pop.hidden = true; this.inserted = null; }

  /** True when a click on the grid should insert a reference. */
  get pointing(): boolean {
    if (!this.active || !this.text.startsWith('=')) return false;
    if (this.inserted) return true;
    return /[=+\-*/^&<>(,;:{ ]$/.test(this.text.slice(0, this.view.area.selectionStart));
  }
  insertRef(rect: Rect, prefix: string): void {
    const a = this.view.area, at = this.inserted ?? { from: a.selectionStart, to: a.selectionEnd }, ref = prefix + rectA1(rect);
    const t = this.text.slice(0, at.from) + ref + this.text.slice(at.to);
    this.inserted = { from: at.from, to: at.from + ref.length };
    this.set(t);
    a.focus();
    a.setSelectionRange(this.inserted.to, this.inserted.to);
    this.suggest();
  }

  private key(e: KeyboardEvent): void {
    const open = !this.pop.hidden && this.items.length > 0;
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); this.pick = (this.pick + (e.key === 'ArrowDown' ? 1 : -1) + this.items.length) % this.items.length; this.render(null); return; }
    if (open && (e.key === 'Tab' || e.key === 'Enter')) { e.preventDefault(); this.accept(this.items[this.pick]); return; }
    if (e.key === 'Escape') { e.preventDefault(); if (open) { this.pop.hidden = true; this.items = []; } else this.onCancel(); return; }
    if (e.key === 'Enter' && !e.altKey) { e.preventDefault(); this.onCommit(e.ctrlKey || e.metaKey ? 'fill' : e.shiftKey ? 'up' : 'down'); return; }
    if (e.key === 'Enter') { e.preventDefault(); document.execCommand('insertText', false, '\n'); return; }
    if (e.key === 'Tab') { e.preventDefault(); this.onCommit(e.shiftKey ? 'left' : 'right'); return; }
    if (e.key === 'F4') { e.preventDefault(); this.cycle(); return; }
    if (e.key.startsWith('Arrow') && this.view === this.cell && this.pointing) { e.preventDefault(); this.onPoint(e.key, e.shiftKey); return; }
    if (e.key.startsWith('Arrow')) this.inserted = null;
  }

  /** F4: A1, $A$1, A$1, $A1. */
  private cycle(): void {
    const a = this.view.area, pos = a.selectionStart;
    if (!this.text.startsWith('=')) return;
    for (const t of tokenize(this.text.slice(1), false, true)) {
      if (t.k !== 'ref' || pos < t.pos + 1 || pos > t.end + 1) continue;
      const m = /^(\$?)([A-Za-z]+)(\$?)(\d+)$/.exec(t.s);
      if (!m) return;
      const k = ((m[1] ? 2 : 0) + (m[3] ? 1 : 0)), [c, r] = k === 0 ? ['$', '$'] : k === 3 ? ['', '$'] : k === 1 ? ['$', ''] : ['', ''];
      const ref = c + m[2] + r + m[4];
      this.set(this.text.slice(0, t.pos + 1) + ref + this.text.slice(t.end + 1));
      a.setSelectionRange(t.pos + 1 + ref.length, t.pos + 1 + ref.length);
      return;
    }
  }

  private suggest(): void {
    this.items = [];
    this.pick = 0;
    const a = this.view.area, before = this.text.slice(1, a.selectionStart);
    if (!this.active || !this.text.startsWith('=')) { this.pop.hidden = true; return; }
    const word = /(?:^|[^A-Za-z0-9_.$"!])([A-Za-z][A-Za-z0-9_.]*)$/.exec(before);
    if (word) {
      const q = word[1].toUpperCase();
      const names = [...FUNCTIONS.keys(), 'LET', 'LAMBDA', ...[...this.book.engine.names.values()].map(n => n.name), ...[...this.book.engine.tables.values()].map(t => t.name + '[')];
      this.items = names.filter(n => n.toUpperCase().startsWith(q) && n.toUpperCase() !== q).sort((x, y) => x.length - y.length || (x < y ? -1 : 1)).slice(0, 8);
    }
    this.render(this.items.length ? null : this.argument(before));
  }

  /** Which function and argument the caret is in. */
  private argument(before: string): { name: string; arg: number } | null {
    const stack: { name: string; arg: number }[] = [];
    for (const t of tokenize(before, false, true)) {
      if (t.k === 'func') stack.push({ name: t.s.toUpperCase(), arg: -1 });
      else if (t.k === 'open') { const s = stack.at(-1); if (s && s.arg < 0) s.arg = 0; else stack.push({ name: '', arg: 0 }); }
      else if (t.k === 'close') stack.pop();
      else if (t.k === 'comma') { const s = stack.at(-1); if (s) s.arg++; }
    }
    const s = stack.at(-1);
    return s && s.name && s.arg >= 0 ? s : null;
  }

  private render(help: { name: string; arg: number } | null): void {
    this.pop.textContent = '';
    if (!this.items.length && !help) { this.pop.hidden = true; return; }
    this.items.forEach((n, i) => {
      const d = document.createElement('div'), s = document.createElement('small');
      d.setAttribute('role', 'option'); d.setAttribute('aria-selected', String(i === this.pick));
      d.textContent = n; s.textContent = FUNCTIONS.get(n)?.help ?? '';
      d.append(s);
      d.addEventListener('pointerdown', e => { e.preventDefault(); this.accept(n); });
      this.pop.append(d);
    });
    if (help) {
      const d = FUNCTIONS.get(help.name), p = document.createElement('p');
      const sig = d?.sig ?? (help.name === 'LET' ? 'LET(name1,value1,...,calculation)' : help.name === 'LAMBDA' ? 'LAMBDA([parameter],...,calculation)' : '');
      if (!sig) { this.pop.hidden = true; return; }
      const open = sig.indexOf('('), parts = sig.slice(open + 1, -1).split(',');
      p.append(sig.slice(0, open + 1));
      parts.forEach((q, i) => { const hot = i === help.arg || (help.arg >= parts.length && i === parts.length - 1); const el = document.createElement(hot ? 'b' : 'span'); el.textContent = q; p.append(i ? ', ' : '', el); });
      p.append(')');
      this.pop.append(p);
      if (d) { const t = document.createElement('p'); t.style.color = '#5d6b5f'; t.textContent = d.help; this.pop.append(t); }
    }
    this.pop.hidden = false;
    const b = this.view.box.getBoundingClientRect();
    this.pop.style.left = `${Math.max(6, Math.min(b.left, window.innerWidth - this.pop.offsetWidth - 6))}px`;
    const below = b.bottom + 3 + this.pop.offsetHeight < window.innerHeight;
    this.pop.style.top = `${below ? b.bottom + 3 : Math.max(4, b.top - this.pop.offsetHeight - 3)}px`;
  }

  private accept(n: string): void {
    const a = this.view.area, pos = a.selectionStart, start = this.text.slice(0, pos).replace(/[A-Za-z][A-Za-z0-9_.]*$/, '').length;
    const ins = FUNCTIONS.has(n) || n === 'LET' || n === 'LAMBDA' ? n + '(' : n;
    const has = this.text[pos] === '(' && ins.endsWith('(');
    this.set(this.text.slice(0, start) + (has ? n : ins) + this.text.slice(pos));
    const at = start + ins.length;
    a.focus();
    a.setSelectionRange(at, at);
    this.suggest();
  }
}

export const describeCell = (r: number, c: number, text: string): string => `${a1(r, c)} ${text || 'blank'}`;
