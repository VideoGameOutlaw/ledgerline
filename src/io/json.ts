/** The native file format: one JSON object with every sheet's inputs, styles and settings. */
import { colIndex, a1 } from '../core/address.ts';
import { errorFromCode, CellError, type Scalar } from '../core/value.ts';
import type { Table } from '../engine/engine.ts';
import { newMeta, type SheetMeta } from '../engine/meta.ts';
import { internStyle, type Style } from '../engine/style.ts';
import { Workbook } from '../engine/workbook.ts';

type Cell = { v?: number | string | boolean; e?: string; f?: string; s?: number };
export interface BookJson { ledgerline: 1; sheets: { name: string; cells: Record<string, Cell>; meta: SheetMeta }[]; styles: Style[]; names: { name: string; text: string }[]; tables: (Omit<Table, 'sheet'> & { sheet: string })[]; iterative?: Workbook['engine']['iterative'] }

export function toJson(w: Workbook): BookJson {
  const styles: Style[] = [], ids = new Map<Style, number>();
  const out: BookJson = { ledgerline: 1, sheets: [], styles, names: [], tables: [], iterative: w.engine.iterative };
  for (const id of w.order) {
    const cells: Record<string, Cell> = {};
    w.engine.sheets.get(id)?.eachCell(c => {
      if (!c.hasContent && !c.style) return;
      const j: Cell = {};
      if (c.f) j.f = w.input(id, c.r, c.c);
      else if (c.raw instanceof CellError) j.e = c.raw.code;
      else if (c.raw !== null) j.v = c.raw;
      if (c.style) { let k = ids.get(c.style); if (k === undefined) { k = styles.length; styles.push(c.style); ids.set(c.style, k); } j.s = k; }
      cells[a1(c.r, c.c)] = j;
    });
    out.sheets.push({ name: w.engine.sheetName(id), cells, meta: w.meta(id) });
  }
  for (const n of w.engine.names.values()) out.names.push({ name: n.name, text: '=' + w.engine.print(n.node, 0, 0) });
  for (const t of w.engine.tables.values()) out.tables.push({ ...t, sheet: w.engine.sheetName(t.sheet) });
  return out;
}

export function fromJson(j: BookJson): Workbook {
  if (j.ledgerline !== 1) throw new Error('Not a Ledgerline file');
  const w = new Workbook(null);
  for (const s of j.sheets) w.engine.addSheet(s.name);
  if (j.iterative) w.engine.iterative = { ...j.iterative };
  for (const t of j.tables) { const id = w.engine.sheetByName(t.sheet); if (id !== null) w.engine.tables.set(t.name.toLowerCase(), { ...t, sheet: id }); }
  w.edit('Open', () => {
    for (const n of j.names) w.defineName(n.name, n.text);
    j.sheets.forEach((s, i) => {
      const id = w.order[i];
      w.metas.set(id, { ...newMeta(), ...structuredClone(s.meta) });
      for (const [at, c] of Object.entries(s.cells)) {
        const m = /^([A-Z]+)(\d+)$/.exec(at);
        if (!m) continue;
        const r = Number(m[2]) - 1, col = colIndex(m[1]);
        if (c.f) w.set(id, r, col, c.f);
        else { const v: Scalar = c.e ? (errorFromCode(c.e) ?? null) : (c.v ?? null); if (v !== null) w.setValue(id, r, col, v); }
        if (c.s !== undefined) { const cell = w.engine.sheets.get(id)?.ensure(r, col); if (cell) cell.style = internStyle(j.styles[c.s]); }
      }
    });
  });
  for (const id of w.order) { const f = w.meta(id).filter; if (f) w.setFilter(id, f.area, f.cols); }
  w.clearHistory();
  return w;
}
