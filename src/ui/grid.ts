/** The canvas grid: draws only visible cells, in four panes when rows or columns are frozen. */
import { colName, MAX_COLS, MAX_ROWS, type Rect } from '../core/address.ts';
import { CellError } from '../core/value.ts';
import { formatValue } from '../core/format.ts';
import { generalCell } from '../core/decimal.ts';
import type { Workbook } from '../engine/workbook.ts';
import { RuleCache } from '../tools/rules.ts';
import { HEAD_H, HEAD_W, newAxes, type Axis } from './layout.ts';

export interface Mark { sheet: number; rect: Rect; color: string }
export interface Arrow { from: { r: number; c: number }; to: { r: number; c: number }; color: string }
export interface Glow { r: number; c: number; level: number; changed: boolean }

const SERIF = 'Georgia, Gelasio, "Iowan Old Style", "Palatino Linotype", "DejaVu Serif", serif';
const INK = '#1c211d', RULE = '#dbe5d6', RULE_HEAVY = '#b4c9b2', HEAD = '#eef3e6', BLUE = '#1d3f78', RED = '#a02626';

export class Grid {
  readonly canvas: HTMLCanvasElement;
  readonly rows: Axis;
  readonly cols: Axis;
  readonly rules = new RuleCache();
  private readonly g: CanvasRenderingContext2D;
  book: Workbook;
  sheet = 1;
  x = 0;
  y = 0;
  w = 0;
  h = 0;
  sel: Rect = { r1: 0, c1: 0, r2: 0, c2: 0 };
  active = { r: 0, c: 0 };
  marks: Mark[] = [];
  arrows: Arrow[] = [];
  glows: Glow[] = [];
  dash: Rect | null = null;
  fillTo: Rect | null = null;
  editing = false;
  frameMs = 0;
  private dirty = false;
  private layoutVersion = '';
  onDraw: (() => void) | null = null;
  private clips = new Map<string, string>();

  constructor(box: HTMLElement, book: Workbook) {
    this.book = book;
    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('aria-hidden', 'true');
    box.prepend(this.canvas);
    const g = this.canvas.getContext('2d', { alpha: false });
    if (!g) throw new Error('Canvas 2D is not available');
    this.g = g;
    const axes = newAxes();
    this.rows = axes.rows;
    this.cols = axes.cols;
  }

  resize(w: number, h: number): void {
    const d = Math.min(3, window.devicePixelRatio || 1);
    this.w = w; this.h = h;
    this.canvas.width = Math.round(w * d); this.canvas.height = Math.round(h * d);
    this.canvas.style.width = `${w}px`; this.canvas.style.height = `${h}px`;
    this.g.setTransform(d, 0, 0, d, 0, 0);
    this.paint();
  }

  relayout(): void {
    const m = this.book.meta(this.sheet), hid = this.book.engine.hidden.get(this.sheet) ?? null;
    const key = `${this.sheet}|${JSON.stringify(m.colW)}|${JSON.stringify(m.rowH)}|${hid ? [...hid].join() : ''}`;
    if (key === this.layoutVersion) return;
    this.layoutVersion = key;
    this.rows.set(m.rowH, hid);
    this.cols.set(m.colW, null);
  }

  get frozenW(): number { return this.cols.offset(this.book.meta(this.sheet).frozenCols); }
  get frozenH(): number { return this.rows.offset(this.book.meta(this.sheet).frozenRows); }

  scrollTo(x: number, y: number): void {
    const nx = Math.max(0, Math.min(x, this.cols.total - this.frozenW - 60)), ny = Math.max(0, Math.min(y, this.rows.total - this.frozenH - 60));
    if (nx === this.x && ny === this.y) return;
    this.x = nx; this.y = ny;
    this.paint();
  }
  /** Scrolls the least amount that shows a cell. */
  reveal(r: number, c: number): void {
    if (this.w === 0) return;
    const m = this.book.meta(this.sheet);
    let { x, y } = this;
    if (c >= m.frozenCols) { const a = this.cols.offset(c) - this.frozenW, b = a + this.cols.size(c), room = this.w - HEAD_W - this.frozenW - 14; if (a < x) x = a; else if (b > x + room) x = Math.min(a, b - room); }
    if (r >= m.frozenRows) { const a = this.rows.offset(r) - this.frozenH, b = a + this.rows.size(r), room = this.h - HEAD_H - this.frozenH - 14; if (a < y) y = a; else if (b > y + room) y = Math.min(a, b - room); }
    this.scrollTo(x, y);
  }

  colX(c: number): number { return HEAD_W + this.cols.offset(c) - (c < this.book.meta(this.sheet).frozenCols ? 0 : this.x); }
  rowY(r: number): number { return HEAD_H + this.rows.offset(r) - (r < this.book.meta(this.sheet).frozenRows ? 0 : this.y); }
  colAt(px: number): number { const p = px - HEAD_W; return this.cols.at(Math.max(0, p < this.frozenW ? p : p + this.x)); }
  rowAt(py: number): number { const p = py - HEAD_H; return this.rows.at(Math.max(0, p < this.frozenH ? p : p + this.y)); }
  cellBox(r: number, c: number): { x: number; y: number; w: number; h: number } { return { x: this.colX(c), y: this.rowY(r), w: this.cols.size(c), h: this.rows.size(r) }; }

  paint(): void {
    if (this.dirty) return;
    this.dirty = true;
    requestAnimationFrame(() => { this.dirty = false; this.draw(); this.onDraw?.(); });
  }

  draw(): void {
    const t0 = performance.now(), g = this.g, m = this.book.meta(this.sheet);
    this.relayout();
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#fcfcf6';
    g.fillRect(0, 0, this.w, this.h);
    const fx = HEAD_W + this.frozenW, fy = HEAD_H + this.frozenH;
    const c0 = this.cols.at(this.x + this.frozenW), r0 = this.rows.at(this.y + this.frozenH);
    const c1 = Math.min(MAX_COLS - 1, this.cols.at(this.x + this.w - HEAD_W)), r1 = Math.min(MAX_ROWS - 1, this.rows.at(this.y + this.h - HEAD_H));
    this.pane(r0, r1, c0, c1, fx, fy, this.w, this.h);
    if (m.frozenRows) this.pane(0, m.frozenRows - 1, c0, c1, fx, HEAD_H, this.w, fy);
    if (m.frozenCols) this.pane(r0, r1, 0, m.frozenCols - 1, HEAD_W, fy, fx, this.h);
    if (m.frozenRows && m.frozenCols) this.pane(0, m.frozenRows - 1, 0, m.frozenCols - 1, HEAD_W, HEAD_H, fx, fy);
    g.fillStyle = '#8fae92';
    if (m.frozenRows) g.fillRect(HEAD_W, fy - 1, this.w, 1);
    if (m.frozenCols) g.fillRect(fx - 1, HEAD_H, 1, this.h);
    this.headers(c0, c1, r0, r1);
    this.drawArrows();
    this.bars();
    this.frameMs = performance.now() - t0;
  }

  private pane(r0: number, r1: number, c0: number, c1: number, x1: number, y1: number, x2: number, y2: number): void {
    const g = this.g, w = this.book, m = w.meta(this.sheet), sh = w.engine.sheets.get(this.sheet);
    if (!sh || x2 <= x1 || y2 <= y1) return;
    g.save();
    g.beginPath(); g.rect(x1, y1, x2 - x1, y2 - y1); g.clip();
    // Ruled paper: a faint band on every other row, hairlines below each.
    const xs: number[] = [], ys: number[] = [];
    for (let c = c0; c <= c1 + 1; c++) xs.push(Math.round(this.colX(c0) + this.cols.offset(c) - this.cols.offset(c0)));
    for (let r = r0; r <= r1 + 1; r++) ys.push(Math.round(this.rowY(r0) + this.rows.offset(r) - this.rows.offset(r0)));
    if (m.gridlines) {
      g.fillStyle = '#f4f8ee';
      for (let r = r0; r <= r1; r++) if (r % 2) g.fillRect(x1, ys[r - r0], x2 - x1, ys[r - r0 + 1] - ys[r - r0]);
    }
    for (let r = r0; r <= r1; r++) {
      if (ys[r - r0 + 1] === ys[r - r0]) continue;
      for (let c = c0; c <= c1; c++) {
        const look = m.cf.length ? this.rules.look(w, this.sheet, r, c) : null, cell = sh.get(r, c);
        const fill = look?.style.fill ?? look?.fill ?? cell?.style?.fill;
        const x = xs[c - c0], y = ys[r - r0], cw = xs[c - c0 + 1] - x, ch = ys[r - r0 + 1] - y;
        if (fill) { g.fillStyle = fill; g.fillRect(x, y, cw, ch); }
        if (look?.bar) { g.fillStyle = look.bar.color; g.fillRect(x + 1, y + 2, Math.max(0, (cw - 2) * look.bar.frac), ch - 4); }
      }
    }
    if (m.gridlines) {
      g.fillStyle = RULE;
      for (let r = r0; r <= r1; r++) g.fillRect(x1, ys[r - r0 + 1] - 1, x2 - x1, 1);
      for (let c = c0; c <= c1; c++) g.fillRect(xs[c - c0 + 1] - 1, y1, 1, y2 - y1);
    }
    for (const b of this.glows) {
      if (b.r < r0 || b.r > r1 || b.c < c0 || b.c > c1) continue;
      g.globalAlpha = b.level;
      g.fillStyle = b.changed ? '#e0a63a' : '#9fb4c9';
      g.fillRect(xs[b.c - c0], ys[b.r - r0], xs[b.c - c0 + 1] - xs[b.c - c0], ys[b.r - r0 + 1] - ys[b.r - r0]);
      g.globalAlpha = 1;
    }
    const s = this.sel;
    if (s.r1 <= r1 && s.r2 >= r0 && s.c1 <= c1 && s.c2 >= c0 && (s.r1 !== s.r2 || s.c1 !== s.c2)) {
      const a = this.clipRect(s, r0, r1, c0, c1, xs, ys);
      g.fillStyle = 'rgba(29,63,120,0.10)';
      g.fillRect(a.x, a.y, a.w, a.h);
    }
    // Text may run into empty neighbours, so start a few columns early.
    for (let r = r0; r <= r1; r++) {
      if (ys[r - r0 + 1] === ys[r - r0]) continue;
      for (let c = Math.max(0, c0 - 24); c <= c1; c++) this.cellText(r, c, r0, c0, c1, xs, ys, x2);
    }
    for (const k of this.marks) if (k.sheet === this.sheet) this.outline(k.rect, r0, r1, c0, c1, xs, ys, k.color, 1.5, true);
    this.selection(r0, r1, c0, c1, xs, ys);
    g.restore();
  }

  private cellText(r: number, c: number, r0: number, c0: number, c1: number, xs: number[], ys: number[], clipX: number): void {
    const g = this.g, sh = this.book.engine.sheets.get(this.sheet), cell = sh?.get(r, c);
    if (!sh || !cell) return;
    const style = cell.style, y = ys[r - r0], ch = ys[r - r0 + 1] - y;
    const x = c >= c0 ? xs[c - c0] : Math.round(this.colX(c)), cw = this.cols.size(c);
    if (style && c >= c0) { g.fillStyle = INK; if (style.top) g.fillRect(x, y - 1, cw, 1); if (style.bottom) g.fillRect(x, y + ch - 1, cw, 1); }
    const v = cell.v;
    if (v === null || (c < c0 && typeof v !== 'string')) return;
    const look = this.book.meta(this.sheet).cf.length ? this.rules.look(this.book, this.sheet, r, c)?.style : undefined;
    const fmt = style?.fmt ?? 'General';
    const numeric = typeof v === 'number';
    const f = formatValue(v, fmt);
    let text = f.text;
    if (text === '') return;
    const italic = look?.italic ?? style?.italic, bold = look?.bold ?? style?.bold;
    g.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}14px ${SERIF}`;
    const color = look?.color ?? style?.color ?? (f.color === 'red' ? RED : f.color === 'blue' ? BLUE : f.color && f.color !== 'black' ? f.color : null);
    g.fillStyle = v instanceof CellError ? RED : (color ?? (numeric && v < 0 ? RED : INK));
    const align = style?.align ?? (numeric ? 'right' : typeof v === 'boolean' || v instanceof CellError ? 'center' : 'left');
    let width = g.measureText(text).width;
    const room = cw - Math.min(10, cw * 0.2), base = y + Math.round(ch / 2) + 5;
    if (width > room && typeof v !== 'string') {
      if (numeric && fmt === 'General') { for (let d = 10; d > 3 && width > room; d--) { text = generalCell(v, d); width = g.measureText(text).width; } }
      if (width > room && !(v instanceof CellError)) { text = '#'.repeat(Math.max(1, Math.floor(room / g.measureText('#').width))); width = g.measureText(text).width; }
    }
    if (width > room && typeof v === 'string') {
      // Overflow into blank cells on the open side, then clip with an ellipsis.
      let right = x + cw;
      if (align === 'left') for (let k = c + 1; k < c + 64 && right < x + width + 10; k++) { if ((sh.get(r, k)?.v ?? null) !== null) break; right += this.cols.size(k); }
      const max = Math.min(right, clipX + 400) - x - 8;
      if (width > max) text = this.clip(text, g.font, max);
      g.textAlign = 'left';
      g.fillText(text, x + 5, base);
      return;
    }
    if (c < c0 || c > c1) return;
    if (cw < 50 && align === 'right' && width > cw - 10) { g.textAlign = 'center'; g.fillText(text, x + cw / 2, base); return; }
    g.textAlign = align;
    g.fillText(text, align === 'right' ? x + cw - 5 : align === 'center' ? x + cw / 2 : x + 5, base);
  }

  private clip(text: string, font: string, max: number): string {
    const key = `${font}|${max}|${text}`;
    let s = this.clips.get(key);
    if (s === undefined) {
      let lo = 0, hi = text.length;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.g.measureText(text.slice(0, m) + '…').width <= max) lo = m; else hi = m - 1; }
      s = lo > 0 ? text.slice(0, lo).trimEnd() + '…' : '';
      if (this.clips.size > 4000) this.clips.clear();
      this.clips.set(key, s);
    }
    return s;
  }

  private clipRect(a: Rect, r0: number, r1: number, c0: number, c1: number, xs: number[], ys: number[]): { x: number; y: number; w: number; h: number } {
    const x = a.c1 < c0 ? xs[0] - 4 : xs[a.c1 - c0], y = a.r1 < r0 ? ys[0] - 4 : ys[a.r1 - r0];
    const X = a.c2 > c1 ? xs[xs.length - 1] + 4 : xs[a.c2 - c0 + 1], Y = a.r2 > r1 ? ys[ys.length - 1] + 4 : ys[a.r2 - r0 + 1];
    return { x, y, w: X - x, h: Y - y };
  }
  private outline(a: Rect, r0: number, r1: number, c0: number, c1: number, xs: number[], ys: number[], color: string, lw: number, wash = false, dash = false): void {
    if (a.r1 > r1 || a.r2 < r0 || a.c1 > c1 || a.c2 < c0) return;
    const b = this.clipRect(a, r0, r1, c0, c1, xs, ys), g = this.g;
    if (wash) { g.globalAlpha = 0.1; g.fillStyle = color; g.fillRect(b.x, b.y, b.w, b.h); g.globalAlpha = 1; }
    g.strokeStyle = color; g.lineWidth = lw;
    g.setLineDash(dash ? [5, 4] : []);
    g.strokeRect(b.x - 0.5, b.y - 0.5, b.w, b.h);
    g.setLineDash([]);
  }
  private selection(r0: number, r1: number, c0: number, c1: number, xs: number[], ys: number[]): void {
    const g = this.g, s = this.sel;
    if (this.dash) this.outline(this.dash, r0, r1, c0, c1, xs, ys, BLUE, 1.5, false, true);
    if (this.fillTo) this.outline(this.fillTo, r0, r1, c0, c1, xs, ys, '#3f6b57', 1.5, false, true);
    if (s.r1 > r1 || s.r2 < r0 || s.c1 > c1 || s.c2 < c0) return;
    this.outline(s, r0, r1, c0, c1, xs, ys, BLUE, 2);
    if (s.r1 !== s.r2 || s.c1 !== s.c2) this.outline({ r1: this.active.r, c1: this.active.c, r2: this.active.r, c2: this.active.c }, r0, r1, c0, c1, xs, ys, BLUE, 1);
    if (!this.editing && s.r2 <= r1 && s.c2 <= c1 && s.r2 >= r0 && s.c2 >= c0) {
      const b = this.clipRect(s, r0, r1, c0, c1, xs, ys);
      g.fillStyle = '#fcfcf6'; g.fillRect(b.x + b.w - 5, b.y + b.h - 5, 8, 8);
      g.fillStyle = BLUE; g.fillRect(b.x + b.w - 4, b.y + b.h - 4, 6, 6);
    }
  }

  private headers(c0: number, c1: number, r0: number, r1: number): void {
    const g = this.g, m = this.book.meta(this.sheet), s = this.sel;
    g.fillStyle = HEAD;
    g.fillRect(0, 0, this.w, HEAD_H); g.fillRect(0, 0, HEAD_W, this.h);
    g.font = `12px ${SERIF}`;
    g.textAlign = 'center';
    const col = (c: number, clip: number): void => {
      const x = Math.round(this.colX(c)), cw = this.cols.size(c);
      g.save(); g.beginPath(); g.rect(clip, 0, this.w - clip, HEAD_H); g.clip();
      const on = c >= s.c1 && c <= s.c2;
      if (on) { g.fillStyle = '#d5e0ee'; g.fillRect(x, 0, cw, HEAD_H); }
      g.fillStyle = on ? BLUE : '#4d5a4f';
      if (cw > 14) g.fillText(colName(c), x + cw / 2, 16);
      g.fillStyle = RULE_HEAVY; g.fillRect(x + cw - 1, 4, 1, HEAD_H - 8);
      g.restore();
    };
    for (let c = 0; c < m.frozenCols; c++) col(c, HEAD_W);
    for (let c = Math.max(c0, m.frozenCols); c <= c1; c++) col(c, HEAD_W + this.frozenW);
    const row = (r: number, clip: number): void => {
      const y = Math.round(this.rowY(r)), rh = this.rows.size(r);
      if (rh === 0 || y + rh < clip) return;
      const on = r >= s.r1 && r <= s.r2;
      if (on) { g.fillStyle = '#d5e0ee'; g.fillRect(0, Math.max(clip, y), HEAD_W, y + rh - Math.max(clip, y)); }
      if (y < clip - 4) return;
      g.fillStyle = on ? BLUE : '#4d5a4f';
      if (rh > 11) g.fillText(String(r + 1), HEAD_W / 2 - 1, y + Math.round(rh / 2) + 4);
    };
    for (let r = 0; r < m.frozenRows; r++) row(r, HEAD_H);
    for (let r = Math.max(r0, m.frozenRows); r <= r1; r++) row(r, HEAD_H + this.frozenH);
    g.fillStyle = HEAD; g.fillRect(0, 0, HEAD_W, HEAD_H);
    g.fillStyle = RULE_HEAVY; g.fillRect(0, HEAD_H - 1, this.w, 1);
    // The double red margin line of a ledger page.
    g.fillStyle = '#c98f8f'; g.fillRect(HEAD_W - 4, 0, 1, this.h); g.fillRect(HEAD_W - 1, 0, 1, this.h);
  }

  private drawArrows(): void {
    const g = this.g;
    g.save();
    g.beginPath(); g.rect(HEAD_W, HEAD_H, this.w, this.h); g.clip();
    for (const a of this.arrows) {
      const p = this.cellBox(a.from.r, a.from.c), q = this.cellBox(a.to.r, a.to.c);
      const x1 = p.x + Math.min(p.w / 2, 40), y1 = p.y + p.h / 2, x2 = q.x + Math.min(q.w / 2, 40), y2 = q.y + q.h / 2, d = Math.hypot(x2 - x1, y2 - y1) || 1;
      const nx = -(y2 - y1) / d, ny = (x2 - x1) / d, bend = Math.min(40, d * 0.12), mx = (x1 + x2) / 2 + nx * bend, my = (y1 + y2) / 2 + ny * bend;
      g.strokeStyle = g.fillStyle = a.color; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(x1, y1); g.quadraticCurveTo(mx, my, x2, y2); g.stroke();
      g.beginPath(); g.arc(x1, y1, 3, 0, 7); g.fill();
      const t = Math.atan2(y2 - my, x2 - mx);
      g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - 9 * Math.cos(t - 0.4), y2 - 9 * Math.sin(t - 0.4)); g.lineTo(x2 - 9 * Math.cos(t + 0.4), y2 - 9 * Math.sin(t + 0.4)); g.fill();
    }
    g.restore();
  }

  /** Scroll thumbs, in the last 10 pixels of each edge. */
  thumbs(): { v: { y: number; h: number; max: number }; h: { x: number; w: number; max: number } } {
    const sh = this.book.engine.sheets.get(this.sheet);
    const maxY = Math.max(this.rows.offset(Math.min(MAX_ROWS, (sh?.usedRows ?? 0) + 40)) - this.h / 2, this.y + this.h, this.h), maxX = Math.max(this.cols.offset(Math.min(MAX_COLS, (sh?.usedCols ?? 0) + 8)) - this.w / 2, this.x + this.w, this.w);
    const ph = this.h - HEAD_H - 12, pw = this.w - HEAD_W - 12, vh = Math.max(28, (ph * this.h) / (maxY + this.h)), hw = Math.max(28, (pw * this.w) / (maxX + this.w));
    return { v: { y: HEAD_H + (Math.min(1, this.y / maxY)) * (ph - vh), h: vh, max: maxY }, h: { x: HEAD_W + (Math.min(1, this.x / maxX)) * (pw - hw), w: hw, max: maxX } };
  }
  private bars(): void {
    const g = this.g, t = this.thumbs();
    g.fillStyle = 'rgba(93,107,95,0.35)';
    g.beginPath(); g.roundRect(this.w - 9, t.v.y, 6, t.v.h, 3); g.roundRect(t.h.x, this.h - 9, t.h.w, 6, 3); g.fill();
  }
}
