/** XLSX reader for what the writer produces and for the common parts of files made elsewhere. */
import { MAX_COLS, parseRect, colIndex } from '../core/address.ts';
import { errorFromCode, type Scalar } from '../core/value.ts';
import { newMeta, type CompareOp, type CondRule, type SheetMeta, type Validation } from '../engine/meta.ts';
import { internStyle, type Style } from '../engine/style.ts';
import { Workbook } from '../engine/workbook.ts';
import { kid, kidsOf, parseXml, unescapeCell, type Elem } from './xml.ts';
import { unzip } from './zip.ts';

const BUILTIN: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yyyy h:mm', 37: '#,##0;(#,##0)', 38: '#,##0;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@' };
const OPS: Record<string, CompareOp> = { equal: '=', notEqual: '<>', lessThan: '<', greaterThan: '>', lessThanOrEqual: '<=', greaterThanOrEqual: '>=', between: 'between' };
const rgb = (e: Elem | undefined): string | undefined => (e?.attrs['rgb'] ? '#' + e.attrs['rgb'].slice(-6).toLowerCase() : undefined);

function readStyle(font: Elem | undefined, fill: Elem | undefined, border: Elem | undefined, fmt: string | undefined, align: string | undefined): Style | null {
  const on = (n: string): boolean => { const k = kid(font, n); return k !== undefined && k.attrs['val'] !== '0' && k.attrs['val'] !== 'false'; };
  const p = kid(fill, 'patternFill');
  const s: { -readonly [K in keyof Style]: Style[K] } = {};
  if (fmt && fmt !== 'General') s.fmt = fmt;
  if (on('b')) s.bold = true;
  if (on('i')) s.italic = true;
  const c = rgb(kid(font, 'color'));
  if (c) s.color = c;
  const bg = p?.attrs['patternType'] === 'solid' ? (rgb(kid(p, 'fgColor')) ?? rgb(kid(p, 'bgColor'))) : undefined;
  if (bg) s.fill = bg;
  if (align === 'left' || align === 'center' || align === 'right') s.align = align;
  if (kid(border, 'top')?.attrs['style']) s.top = true;
  if (kid(border, 'bottom')?.attrs['style']) s.bottom = true;
  return internStyle(s);
}

export function readXlsx(bytes: Uint8Array): Workbook {
  const files = unzip(bytes);
  const xml = (p: string): Elem | undefined => { const b = files.get(p); return b && parseXml(new TextDecoder().decode(b)); };
  const rels = (p: string): Map<string, string> => {
    const dir = p.slice(0, p.lastIndexOf('/')), e = xml(`${dir}/_rels/${p.slice(p.lastIndexOf('/') + 1)}.rels`), out = new Map<string, string>();
    for (const r of kidsOf(e, 'Relationship')) {
      const t = r.attrs['Target'] ?? '';
      const parts = (t.startsWith('/') ? t.slice(1) : `${dir}/${t}`).split('/');
      const path: string[] = [];
      for (const s of parts) { if (s === '..') path.pop(); else if (s !== '.') path.push(s); }
      out.set(r.attrs['Id'] ?? '', path.join('/'));
    }
    return out;
  };
  const rootRel = kidsOf(xml('_rels/.rels'), 'Relationship').find(r => r.attrs['Type']?.endsWith('/officeDocument'));
  const bookPath = (rootRel?.attrs['Target'] ?? 'xl/workbook.xml').replace(/^\//, '');
  const book = xml(bookPath);
  if (!book) throw new Error('not a spreadsheet');
  const bookRels = rels(bookPath), base = bookPath.slice(0, bookPath.lastIndexOf('/') + 1);
  const strings = kidsOf(xml(base + 'sharedStrings.xml'), 'si').map(si => unescapeCell([...kidsOf(si, 't'), ...kidsOf(si, 'r').flatMap(r => kidsOf(r, 't'))].map(t => t.text).join('')));
  const st = xml(base + 'styles.xml');
  const fmts = new Map(kidsOf(kid(st, 'numFmts'), 'numFmt').map(f => [Number(f.attrs['numFmtId']), f.attrs['formatCode'] ?? 'General']));
  const fonts = kidsOf(kid(st, 'fonts'), 'font'), fills = kidsOf(kid(st, 'fills'), 'fill'), borders = kidsOf(kid(st, 'borders'), 'border');
  const styles = kidsOf(kid(st, 'cellXfs'), 'xf').map(x => { const id = Number(x.attrs['numFmtId'] ?? 0); return readStyle(fonts[Number(x.attrs['fontId'] ?? 0)], fills[Number(x.attrs['fillId'] ?? 0)], borders[Number(x.attrs['borderId'] ?? 0)], fmts.get(id) ?? BUILTIN[id], kid(x, 'alignment')?.attrs['horizontal']); });
  const dxfs = kidsOf(kid(st, 'dxfs'), 'dxf').map(d => readStyle(kid(d, 'font'), kid(d, 'fill'), kid(d, 'border'), undefined, undefined) ?? {});

  const w = new Workbook(null), e = w.engine;
  const sheets = kidsOf(kid(book, 'sheets'), 'sheet').map(s => ({ name: s.attrs['name'] ?? 'Sheet', path: bookRels.get(s.attrs['r:id'] ?? '') ?? '' }));
  const ids = sheets.map(s => e.addSheet(s.name).id);
  const calcPr = kid(book, 'calcPr');
  if (calcPr?.attrs['iterate'] === '1') e.iterative = { on: true, max: Number(calcPr.attrs['iterateCount'] ?? 100), epsilon: Number(calcPr.attrs['iterateDelta'] ?? 0.001) };
  const docs = sheets.map(s => xml(s.path));
  docs.forEach((d, i) => {
    const r = rels(sheets[i].path);
    for (const p of kidsOf(kid(d, 'tableParts'), 'tablePart')) {
      const t = xml(r.get(p.attrs['r:id'] ?? '') ?? ''), box = t && parseRect(t.attrs['ref'] ?? '');
      if (!t || !box) continue;
      const name = t.attrs['displayName'] ?? t.attrs['name'] ?? 'Table';
      e.tables.set(name.toLowerCase(), { name, sheet: ids[i], ...box, columns: kidsOf(kid(t, 'tableColumns'), 'tableColumn').map(c => c.attrs['name'] ?? ''), totals: Number(t.attrs['totalsRowCount'] ?? 0) > 0 });
    }
  });
  w.edit('Open', () => {
    for (const n of kidsOf(kid(book, 'definedNames'), 'definedName')) {
      const name = n.attrs['name'] ?? '';
      if (name.startsWith('_xlnm.')) continue;
      try { w.defineName(name, '=' + n.text); } catch { /* names this engine cannot express are skipped */ }
    }
    docs.forEach((d, i) => { if (d) readSheet(w, ids[i], d, strings, styles, dxfs); });
  });
  w.clearHistory();
  return w;
}

function readSheet(w: Workbook, id: number, d: Elem, strings: string[], styles: (Style | null)[], dxfs: Style[]): void {
  const m: SheetMeta = newMeta(), e = w.engine, hidden = new Set<number>();
  const view = kid(kid(d, 'sheetViews'), 'sheetView'), pane = kid(view, 'pane');
  if (view?.attrs['showGridLines'] === '0') m.gridlines = false;
  if (pane?.attrs['state'] === 'frozen') { m.frozenCols = Number(pane.attrs['xSplit'] ?? 0); m.frozenRows = Number(pane.attrs['ySplit'] ?? 0); }
  for (const c of kidsOf(kid(d, 'cols'), 'col')) { const px = Math.round(Number(c.attrs['width'] ?? 9) * 7), a = Number(c.attrs['min']) - 1, b = Math.min(Number(c.attrs['max']) - 1, a + 255, MAX_COLS - 1); for (let k = a; k <= b; k++) m.colW[k] = px; }
  const shared = new Map<string, Parameters<typeof e.intern>[0]>();
  for (const row of kidsOf(kid(d, 'sheetData'), 'row')) {
    const r = Number(row.attrs['r']) - 1;
    if (row.attrs['customHeight'] === '1') m.rowH[r] = Math.round(Number(row.attrs['ht']) / 0.75);
    if (row.attrs['hidden'] === '1') hidden.add(r);
    for (const c of kidsOf(row, 'c')) {
      const at = /^([A-Z]+)(\d+)$/.exec(c.attrs['r'] ?? '');
      if (!at) continue;
      const col = colIndex(at[1]), rr = Number(at[2]) - 1, f = kid(c, 'f');
      const style = styles[Number(c.attrs['s'] ?? 0)] ?? null;
      if (style) { const cell = e.sheets.get(id)?.ensure(rr, col); if (cell) cell.style = style; }
      if (f) {
        try {
          const si = f.attrs['t'] === 'shared' ? f.attrs['si'] : undefined;
          let ast = si !== undefined && f.text === '' ? shared.get(si) : undefined;
          if (!ast) { ast = e.parse(f.text.replace(/^=/, ''), id, rr, col); if (si !== undefined) shared.set(si, ast); }
          w.setFormula(id, rr, col, e.intern(ast));
          continue;
        } catch { /* unreadable formulas keep their stored value */ }
      }
      const v = kid(c, 'v')?.text;
      let val: Scalar = null;
      switch (c.attrs['t']) {
        case 's': val = strings[Number(v)] ?? null; break;
        case 'str': val = unescapeCell(v ?? ''); break;
        case 'inlineStr': val = unescapeCell(kid(kid(c, 'is'), 't')?.text ?? ''); break;
        case 'b': val = v === '1'; break;
        case 'e': val = errorFromCode(v ?? '') ?? null; break;
        default: val = v === undefined || v === '' ? null : Number(v);
      }
      if (val !== null && !covered(d, rr, col)) w.setValue(id, rr, col, val);
    }
  }
  for (const c of kidsOf(d, 'conditionalFormatting')) {
    for (const sq of (c.attrs['sqref'] ?? '').split(' ')) {
      const area = parseRect(sq);
      if (!area) continue;
      for (const r of kidsOf(c, 'cfRule')) { const rule = condRule(r, dxfs); if (rule) m.cf.push({ area, rule }); }
    }
  }
  for (const v of kidsOf(kid(d, 'dataValidations'), 'dataValidation')) {
    const area = parseRect((v.attrs['sqref'] ?? '').split(' ')[0]), kind = v.attrs['type'] as Validation['kind'];
    if (!area || !['list', 'whole', 'decimal', 'date', 'textLength', 'custom'].includes(kind)) continue;
    const raw = kid(v, 'formula1')?.text ?? '', b = kid(v, 'formula2')?.text, a = kind === 'list' ? (raw.startsWith('"') ? raw.slice(1, -1) : '=' + raw) : raw;
    m.dv.push({ area, kind, a, ...(kind !== 'list' && kind !== 'custom' ? { op: OPS[v.attrs['operator'] ?? 'between'] ?? 'between' } : {}), ...(b !== undefined ? { b } : {}), ...(v.attrs['error'] ? { message: v.attrs['error'] } : {}) });
  }
  const filter = parseRect(kid(d, 'autoFilter')?.attrs['ref'] ?? '');
  if (filter) m.filter = { area: filter, cols: {} };
  w.metas.set(id, m);
  if (hidden.size) e.hidden.set(id, hidden);
}

const arrayBoxes = new WeakMap<Elem, { r1: number; c1: number; r2: number; c2: number }[]>();
/** Cached values inside a spilled range belong to the array formula, not to the cell. */
function covered(d: Elem, r: number, c: number): boolean {
  let boxes = arrayBoxes.get(d);
  if (!boxes) {
    boxes = [];
    for (const row of kidsOf(kid(d, 'sheetData'), 'row')) for (const x of kidsOf(row, 'c')) { const f = kid(x, 'f'); if (f?.attrs['t'] === 'array') { const b = parseRect(f.attrs['ref'] ?? ''); if (b) boxes.push(b); } }
    arrayBoxes.set(d, boxes);
  }
  return boxes.some(b => r >= b.r1 && r <= b.r2 && c >= b.c1 && c <= b.c2);
}

function condRule(r: Elem, dxfs: Style[]): CondRule | null {
  const style = dxfs[Number(r.attrs['dxfId'] ?? -1)] ?? {}, f = kidsOf(r, 'formula').map(x => x.text);
  switch (r.attrs['type']) {
    case 'cellIs': return { k: 'cell', op: OPS[r.attrs['operator'] ?? 'equal'] ?? '=', a: f[0] ?? '0', ...(f[1] !== undefined ? { b: f[1] } : {}), style };
    case 'expression': return { k: 'formula', formula: f[0] ?? 'FALSE', style };
    case 'top10': return { k: 'top', n: Number(r.attrs['rank'] ?? 10), ...(r.attrs['bottom'] === '1' ? { bottom: true } : {}), style };
    case 'duplicateValues': return { k: 'duplicate', style };
    case 'colorScale': return { k: 'scale', colors: kidsOf(kid(r, 'colorScale'), 'color').map(c => rgb(c) ?? '#ffffff') };
    case 'dataBar': return { k: 'bar', color: rgb(kid(kid(r, 'dataBar'), 'color')) ?? '#638ec6' };
    default: return null;
  }
}
