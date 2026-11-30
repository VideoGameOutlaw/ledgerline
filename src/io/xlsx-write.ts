/** XLSX writer: values, formulas (with the compatibility prefixes newer functions need), dynamic arrays, styles, panes, widths, names, tables, conditional formats and validation. */
import { a1, rectA1 } from '../core/address.ts';
import { printFormula } from '../core/printer.ts';
import { CellError } from '../core/value.ts';
import type { CompareOp, CondFormat, Validation } from '../engine/meta.ts';
import type { Style } from '../engine/style.ts';
import type { Workbook } from '../engine/workbook.ts';
import { escapeCell, escapeXml } from './xml.ts';
import { zip, type Files } from './zip.ts';

const X14 = new Set('ACOT ACOTH AGGREGATE ARABIC BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR CEILING.MATH CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT FLOOR.MATH FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS HYPGEOM.DIST IFNA IFS ISFORMULA ISOWEEKNUM LOGNORM.DIST LOGNORM.INV MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.INC PERMUTATIONA PHI POISSON.DIST QUARTILE.EXC QUARTILE.INC RANK.AVG RANK.EQ RRI SEC SECH SKEW.P STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TEXTJOIN UNICHAR UNICODE VAR.P VAR.S WEIBULL.DIST XOR Z.TEST ANCHORARRAY ARRAYTOTEXT BYCOL BYROW CHOOSECOLS CHOOSEROWS DROP EXPAND GROUPBY HSTACK ISOMITTED LAMBDA LET MAKEARRAY MAP PIVOTBY RANDARRAY REDUCE REGEXEXTRACT REGEXREPLACE REGEXTEST SCAN SEQUENCE SORTBY TAKE TEXTAFTER TEXTBEFORE TEXTSPLIT TOCOL TOROW UNIQUE VALUETOTEXT VSTACK WRAPCOLS WRAPROWS XLOOKUP XMATCH'.split(' '));
const XLWS = new Set(['FILTER', 'SORT']);
const fnName = (n: string): string => (XLWS.has(n) ? `_xlfn._xlws.${n}` : X14.has(n) ? `_xlfn.${n}` : n);

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const OPS: Record<CompareOp, string> = { '=': 'equal', '<>': 'notEqual', '<': 'lessThan', '>': 'greaterThan', '<=': 'lessThanOrEqual', '>=': 'greaterThanOrEqual', between: 'between' };
const BUILTIN: Record<string, number> = { General: 0, '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10, '0.00E+00': 11, '# ?/?': 12, '# ??/??': 13, '@': 49 };
const argb = (c: string): string => 'FF' + (/^#[0-9a-f]{6}$/i.test(c) ? c.slice(1).toUpperCase() : '000000');

export function writeXlsx(w: Workbook): Uint8Array {
  const files: Files = new Map();
  const put = (path: string, xml: string): void => { files.set(path, new TextEncoder().encode(DECL + xml)); };
  const strings = new Map<string, number>();
  const styles: (Style | null)[] = [null], styleIds = new Map<Style | null, number>([[null, 0]]);
  const styleId = (s: Style | null): number => { let k = styleIds.get(s); if (k === undefined) { k = styles.length; styles.push(s); styleIds.set(s, k); } return k; };
  const dxfs: Style[] = [];
  const formula = (ast: Parameters<typeof printFormula>[0], r: number, c: number): string => printFormula(ast, { row: r, col: c, sheetName: id => w.engine.sheetName(id), fnName, param: n => `_xlpm.${n}` });
  const text = (s: string, sheet: number, r: number, c: number): string => { try { return formula(w.engine.parse(s.replace(/^=/, ''), sheet, r, c), r, c); } catch { return s; } };
  const types: string[] = [], sheetRels: string[] = [];
  let tableNo = 0, dynamic = false;
  const tables = [...w.engine.tables.values()];

  w.order.forEach((id, i) => {
    const sh = w.engine.sheets.get(id), m = w.meta(id);
    if (!sh) return;
    const rows = new Map<number, string[][]>();
    const at: { r: number; c: number; xml: string }[] = [];
    sh.eachCell(cell => {
      if (cell.v === null && !cell.hasContent && !cell.style) return;
      const s = styleId(cell.style), ref = a1(cell.r, cell.c), sa = s ? ` s="${s}"` : '';
      let t = '', v = '', f = '';
      if (cell.f) {
        const body = escapeXml(formula(cell.f.ast, cell.r, cell.c));
        if (cell.spill || cell.blocked) {
          dynamic = true;
          const box = cell.spill ? rectA1({ r1: cell.r, c1: cell.c, r2: cell.r + cell.spill.rows - 1, c2: cell.c + cell.spill.cols - 1 }) : ref;
          f = `<f t="array" ref="${box}">${body}</f>`;
        } else f = `<f>${body}</f>`;
      }
      const val = cell.v;
      if (typeof val === 'number') v = `<v>${val}</v>`;
      else if (typeof val === 'boolean') { t = ' t="b"'; v = `<v>${val ? 1 : 0}</v>`; }
      else if (val instanceof CellError) { t = ' t="e"'; v = `<v>${escapeXml(val.code)}</v>`; }
      else if (typeof val === 'string') {
        if (cell.f) { t = ' t="str"'; v = `<v>${escapeCell(val)}</v>`; }
        else { let k = strings.get(val); if (k === undefined) { k = strings.size; strings.set(val, k); } t = ' t="s"'; v = `<v>${k}</v>`; }
      }
      const cm = cell.f && (cell.spill || cell.blocked) ? ' cm="1"' : '';
      at.push({ r: cell.r, c: cell.c, xml: `<c r="${ref}"${sa}${t}${cm}>${f}${v}</c>` });
    });
    at.sort((p, q) => p.r - q.r || p.c - q.c);
    for (const c of at) { const row = rows.get(c.r); if (row) row.push([c.xml]); else rows.set(c.r, [[c.xml]]); }
    const heights = new Set([...rows.keys(), ...Object.keys(m.rowH).map(Number), ...(w.engine.hidden.get(id) ?? [])]);
    const body = [...heights].sort((p, q) => p - q).map(r => `<row r="${r + 1}"${m.rowH[r] ? ` ht="${m.rowH[r] * 0.75}" customHeight="1"` : ''}${w.engine.rowHidden(id, r) ? ' hidden="1"' : ''}>${(rows.get(r) ?? []).flat().join('')}</row>`).join('');
    const pane = m.frozenRows || m.frozenCols ? `<pane${m.frozenCols ? ` xSplit="${m.frozenCols}"` : ''}${m.frozenRows ? ` ySplit="${m.frozenRows}"` : ''} topLeftCell="${a1(m.frozenRows, m.frozenCols)}" activePane="${m.frozenRows && m.frozenCols ? 'bottomRight' : m.frozenRows ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : '';
    const cols = Object.entries(m.colW).map(([c, px]) => [Number(c), px] as const).sort((p, q) => p[0] - q[0]).map(([c, px]) => `<col min="${c + 1}" max="${c + 1}" width="${(px / 7).toFixed(4)}" customWidth="1"/>`).join('');
    const mine = tables.filter(t => t.sheet === id);
    const rels: string[] = [];
    const parts = mine.map(t => {
      const n = ++tableNo;
      rels.push(`<Relationship Id="rId${rels.length + 1}" Type="${REL}/table" Target="../tables/table${n}.xml"/>`);
      const box = rectA1(t);
      put(`xl/tables/table${n}.xml`, `<table xmlns="${MAIN}" id="${n}" name="${escapeXml(t.name)}" displayName="${escapeXml(t.name)}" ref="${box}"${t.totals ? ' totalsRowCount="1"' : ''}>${t.totals ? '' : `<autoFilter ref="${box}"/>`}<tableColumns count="${t.columns.length}">${t.columns.map((c, k) => `<tableColumn id="${k + 1}" name="${escapeXml(c)}"/>`).join('')}</tableColumns></table>`);
      types.push(`<Override PartName="/xl/tables/table${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`);
      return `<tablePart r:id="rId${rels.length}"/>`;
    });
    if (rels.length) put(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
    const cf = m.cf.map((x, k) => condXml(x, k + 1, dxfs, s => escapeXml(text(s, id, x.area.r1, x.area.c1)))).join('');
    const dv = m.dv.length ? `<dataValidations count="${m.dv.length}">${m.dv.map(x => validXml(x, s => escapeXml(text(s, id, x.area.r1, x.area.c1)))).join('')}</dataValidations>` : '';
    put(`xl/worksheets/sheet${i + 1}.xml`, `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetViews><sheetView${i === 0 ? ' tabSelected="1"' : ''}${m.gridlines ? '' : ' showGridLines="0"'} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${body}</sheetData>${m.filter ? `<autoFilter ref="${rectA1(m.filter.area)}"/>` : ''}${cf}${dv}${parts.length ? `<tableParts count="${parts.length}">${parts.join('')}</tableParts>` : ''}</worksheet>`);
    sheetRels.push(`<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`);
    types.push(`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  });

  const names = [...w.engine.names.values()].map(n => `<definedName name="${escapeXml(n.name)}">${escapeXml(formula(n.node, 0, 0))}</definedName>`).join('');
  const n = w.order.length;
  put('xl/workbook.xml', `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${w.order.map((id, i) => `<sheet name="${escapeXml(w.engine.sheetName(id))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${names ? `<definedNames>${names}</definedNames>` : ''}<calcPr fullCalcOnLoad="1"${w.engine.iterative.on ? ` iterate="1" iterateCount="${w.engine.iterative.max}" iterateDelta="${w.engine.iterative.epsilon}"` : ''}/></workbook>`);
  if (dynamic) {
    put('xl/metadata.xml', `<metadata xmlns="${MAIN}" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>`);
    types.push('<Override PartName="/xl/metadata.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml"/>');
  }
  put('xl/sharedStrings.xml', `<sst xmlns="${MAIN}" uniqueCount="${strings.size}">${[...strings.keys()].map(s => `<si><t xml:space="preserve">${escapeCell(s)}</t></si>`).join('')}</sst>`);
  put('xl/styles.xml', stylesXml(styles, dxfs));
  put('xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels.join('')}<Relationship Id="rId${n + 1}" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId${n + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/>${dynamic ? `<Relationship Id="rId${n + 3}" Type="${REL}/sheetMetadata" Target="metadata.xml"/>` : ''}</Relationships>`);
  put('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  put('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>${types.join('')}</Types>`);
  return zip(new Map([...files].reverse()));
}

const fontXml = (s: Style | null): string => `<font>${s?.bold ? '<b/>' : ''}${s?.italic ? '<i/>' : ''}<sz val="11"/>${s?.color ? `<color rgb="${argb(s.color)}"/>` : ''}<name val="Calibri"/></font>`;
const fillXml = (s: Style | null): string => (s?.fill ? `<fill><patternFill patternType="solid"><fgColor rgb="${argb(s.fill)}"/></patternFill></fill>` : '<fill><patternFill patternType="none"/></fill>');
const borderXml = (s: Style | null): string => `<border><left/><right/>${s?.top ? '<top style="thin"/>' : '<top/>'}${s?.bottom ? '<bottom style="thin"/>' : '<bottom/>'}<diagonal/></border>`;

function stylesXml(styles: (Style | null)[], dxfs: Style[]): string {
  const pool = (init: string[]): { list: string[]; id(x: string): number } => { const list = init; return { list, id(x) { let k = list.indexOf(x); if (k < 0) { k = list.length; list.push(x); } return k; } }; };
  const fonts = pool([fontXml(null)]), fills = pool([fillXml(null), '<fill><patternFill patternType="gray125"/></fill>']), borders = pool([borderXml(null)]);
  const fmts = new Map<string, number>();
  const fmtId = (f: string): number => { if (f in BUILTIN) return BUILTIN[f]; let k = fmts.get(f); if (k === undefined) { k = 164 + fmts.size; fmts.set(f, k); } return k; };
  const xfs = styles.map(s => `<xf numFmtId="${fmtId(s?.fmt ?? 'General')}" fontId="${fonts.id(fontXml(s))}" fillId="${fills.id(fillXml(s))}" borderId="${borders.id(borderXml(s))}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${s?.align ? ` applyAlignment="1"><alignment horizontal="${s.align}"/></xf>` : '/>'}`);
  const dx = dxfs.map(s => `<dxf><font>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}${s.color ? `<color rgb="${argb(s.color)}"/>` : ''}</font>${s.fill ? `<fill><patternFill patternType="solid"><fgColor rgb="${argb(s.fill)}"/><bgColor rgb="${argb(s.fill)}"/></patternFill></fill>` : ''}</dxf>`);
  return `<styleSheet xmlns="${MAIN}">${fmts.size ? `<numFmts count="${fmts.size}">${[...fmts].map(([c, id]) => `<numFmt numFmtId="${id}" formatCode="${escapeXml(c)}"/>`).join('')}</numFmts>` : ''}<fonts count="${fonts.list.length}">${fonts.list.join('')}</fonts><fills count="${fills.list.length}">${fills.list.join('')}</fills><borders count="${borders.list.length}">${borders.list.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="${dx.length}">${dx.join('')}</dxfs></styleSheet>`;
}

function condXml(x: CondFormat, priority: number, dxfs: Style[], f: (s: string) => string): string {
  const r = x.rule, sq = rectA1(x.area);
  const wrap = (inner: string): string => `<conditionalFormatting sqref="${sq}">${inner}</conditionalFormatting>`;
  if (r.k === 'scale') { const pts = r.colors.length > 2 ? '<cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/>' : '<cfvo type="min"/><cfvo type="max"/>'; return wrap(`<cfRule type="colorScale" priority="${priority}"><colorScale>${pts}${r.colors.map(c => `<color rgb="${argb(c)}"/>`).join('')}</colorScale></cfRule>`); }
  if (r.k === 'bar') return wrap(`<cfRule type="dataBar" priority="${priority}"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="${argb(r.color)}"/></dataBar></cfRule>`);
  const d = dxfs.push(r.style) - 1, head = `dxfId="${d}" priority="${priority}"`;
  if (r.k === 'cell') return wrap(`<cfRule type="cellIs" ${head} operator="${OPS[r.op]}"><formula>${f(r.a)}</formula>${r.b !== undefined ? `<formula>${f(r.b)}</formula>` : ''}</cfRule>`);
  if (r.k === 'formula') return wrap(`<cfRule type="expression" ${head}><formula>${f(r.formula)}</formula></cfRule>`);
  if (r.k === 'top') return wrap(`<cfRule type="top10" ${head} rank="${r.n}"${r.bottom ? ' bottom="1"' : ''}/>`);
  return wrap(`<cfRule type="duplicateValues" ${head}/>`);
}

function validXml(x: Validation, f: (s: string) => string): string {
  const a = x.kind === 'list' && !x.a.startsWith('=') ? escapeXml(`"${x.a}"`) : f(x.a);
  return `<dataValidation type="${x.kind}"${x.op && x.kind !== 'list' && x.kind !== 'custom' ? ` operator="${OPS[x.op]}"` : ''} allowBlank="1" showErrorMessage="1"${x.message ? ` error="${escapeXml(x.message)}"` : ''} sqref="${rectA1(x.area)}"><formula1>${a}</formula1>${x.b !== undefined ? `<formula2>${f(x.b)}</formula2>` : ''}</dataValidation>`;
}
