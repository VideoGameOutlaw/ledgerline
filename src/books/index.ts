/** Sample workbooks, each built through the same editing calls a person would make. */
import { a1, type Rect } from '../core/address.ts';
import { dateSerial } from '../core/dates.ts';
import { internStyle, type Style } from '../engine/style.ts';
import { Workbook } from '../engine/workbook.ts';

const S = 1;
const rect = (r1: number, c1: number, r2 = r1, c2 = c1): Rect => ({ r1, c1, r2, c2 });
const INK = '#8a1f1f', FAINT = '#5d6b5f';

function put(w: Workbook, r: number, c: number, rows: (string | number)[][]): void {
  rows.forEach((row, i) => row.forEach((v, j) => { if (v !== '') { if (typeof v === 'number') w.setValue(S, r + i, c + j, v); else w.set(S, r + i, c + j, v); } }));
}
function fill(w: Workbook, a: Rect, text: string): void {
  w.set(S, a.r1, a.c1, text);
  const f = w.engine.sheets.get(S)?.get(a.r1, a.c1)?.f;
  if (f) for (let r = a.r1; r <= a.r2; r++) for (let c = a.c1; c <= a.c2; c++) w.setFormula(S, r, c, f);
}
const st = (w: Workbook, a: Rect, s: Partial<Style>): void => w.setStyle(S, a, s);
/** Column headings: the first stands over labels, the rest over numbers. */
const head = (w: Workbook, a: Rect): void => { st(w, a, { bold: true, bottom: true, align: 'right' }); if (a.c1 === 0) st(w, rect(a.r1, 0), { align: 'left' }); };
function title(w: Workbook, text: string, note: string): void { put(w, 0, 0, [[text], [note]]); st(w, rect(0, 0), { bold: true }); st(w, rect(1, 0), { italic: true, color: FAINT }); }
const widths = (w: Workbook, px: Record<number, number>): void => w.updateMeta(S, 'widths', m => { Object.assign(m.colW, px); });
const random = (seed: number): (() => number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const MONEY = '#,##0.00;[Red]-#,##0.00';

function loan(w: Workbook): void {
  title(w, 'Loan amortisation', 'A level-payment loan; change any input in column B.');
  put(w, 3, 0, [['Principal', 240000], ['Annual rate', '6.25%'], ['Years', 30], ['First payment', '2025-01-01'], ['Extra each month', 150]]);
  put(w, 3, 3, [['Payment', '=PMT(B5/12,B6*12,-B4)'], ['Total interest', '=SUM(E13:E372)'], ['Paid off', '=XLOOKUP(TRUE,G13:G372<0.005,B13:B372,"not yet")'], ['Interest saved', '=-CUMIPMT(B5/12,B6*12,B4,1,B6*12,0)-E5'], ['Rate check', '=RATE(B6*12,-E4,B4)*12']]);
  put(w, 11, 0, [['No.', 'Date', 'Payment', 'Extra', 'Interest', 'Principal', 'Balance']]);
  put(w, 12, 0, [[1, '=B7', '=MIN($E$4,B4+E13)', '=MIN($B$8,B4+E13-C13)', '=ROUND(B4*$B$5/12,2)', '=C13+D13-E13', '=B4-F13']]);
  fill(w, rect(13, 0, 371, 0), '=A13+1'); fill(w, rect(13, 1, 371, 1), '=EDATE($B$7,A14-1)'); fill(w, rect(13, 2, 371, 2), '=MIN($E$4,G13+E14)'); fill(w, rect(13, 3, 371, 3), '=MIN($B$8,G13+E14-C14)'); fill(w, rect(13, 4, 371, 4), '=ROUND(G13*$B$5/12,2)'); fill(w, rect(13, 5, 371, 5), '=C14+D14-E14'); fill(w, rect(13, 6, 371, 6), '=G13-F14');
  head(w, rect(11, 0, 11, 6));
  st(w, rect(3, 1), { fmt: MONEY }); st(w, rect(7, 1), { fmt: MONEY }); st(w, rect(3, 4, 4, 4), { fmt: MONEY }); st(w, rect(5, 4), { fmt: 'mmm yyyy', align: 'right' }); st(w, rect(6, 4), { fmt: MONEY }); st(w, rect(7, 4), { fmt: '0.000%' });
  st(w, rect(3, 1, 7, 1), { fill: '#eef3e2' }); st(w, rect(12, 0, 371, 0), { align: 'left' }); st(w, rect(12, 1, 371, 1), { fmt: 'mmm yyyy', align: 'right' }); st(w, rect(12, 2, 371, 6), { fmt: MONEY });
  widths(w, { 0: 132, 1: 104, 2: 92, 3: 112, 4: 104, 5: 92, 6: 108 });
  w.updateMeta(S, 'view', m => {
    m.frozenRows = 12;
    m.charts.push({ id: 1, kind: 'line', title: 'Balance outstanding', area: rect(11, 6, 371, 6), headers: true, labels: false, r: 2, c: 8, w: 420, h: 230 }, { id: 2, kind: 'area', title: 'Interest and principal', area: rect(11, 4, 371, 5), headers: true, labels: false, r: 14, c: 8, w: 420, h: 230 });
  });
}

function monteCarlo(w: Workbook): void {
  title(w, 'Monte Carlo', 'Two thousand random years of a small firm. Press F9 for a new draw.');
  put(w, 3, 0, [['Units, mean', 1200], ['Units, sd', 220], ['Price', 24], ['Unit cost, low', 13], ['Unit cost, high', 18], ['Fixed cost', 6000]]);
  put(w, 10, 0, [['Mean profit', '=AVERAGE(H4:H2003)'], ['Std. dev.', '=STDEV.S(H4:H2003)'], ['5th percentile', '=PERCENTILE.INC(H4:H2003,0.05)'], ['95th percentile', '=PERCENTILE.INC(H4:H2003,0.95)'], ['Chance of loss', '=COUNTIF(H4:H2003,"<0")/COUNT(H4:H2003)']]);
  put(w, 2, 5, [['Units', 'Unit cost', 'Profit']]); put(w, 2, 9, [['Up to', 'Years']]);
  fill(w, rect(3, 5, 2002, 5), '=MAX(0,NORM.INV(RAND(),$B$4,$B$5))'); fill(w, rect(3, 6, 2002, 6), '=$B$7+RAND()*($B$8-$B$7)'); fill(w, rect(3, 7, 2002, 7), '=F4*($B$6-G4)-$B$9');
  put(w, 3, 9, [['=SEQUENCE(16,1,-4000,1500)', '=DROP(FREQUENCY(H4:H2003,J4#),-1)']]);
  head(w, rect(2, 5, 2, 7)); head(w, rect(2, 9, 2, 10)); st(w, rect(3, 5, 2002, 5), { fmt: '#,##0' }); st(w, rect(3, 6, 2002, 7), { fmt: MONEY }); st(w, rect(10, 1, 13, 1), { fmt: MONEY }); st(w, rect(14, 1), { fmt: '0.0%' }); st(w, rect(3, 1, 8, 1), { fill: '#eef3e2' }); st(w, rect(3, 9, 18, 9), { fmt: '#,##0;[Red]-#,##0' });
  widths(w, { 0: 124, 1: 92, 7: 104, 9: 88 });
  w.updateMeta(S, 'view', m => { m.frozenRows = 3; m.charts.push({ id: 1, kind: 'column', title: 'Profit, years per band', area: rect(2, 9, 18, 10), headers: true, labels: true, r: 3, c: 12, w: 440, h: 260 }); });
}

const NAMES = ['Abbott', 'Baird', 'Castellan', 'Drummond', 'Eriksen', 'Farrow', 'Gilmour', 'Hadley', 'Ibarra', 'Jessop', 'Kinnear', 'Lockwood', 'Mercer', 'Novak', 'Okafor', 'Pemberton', 'Quist', 'Rosen', 'Sato', 'Thorne'];
function gradebook(w: Workbook): void {
  const g = random(7);
  title(w, 'Gradebook', 'Weights in row 4; the lowest of the four tests is dropped.');
  put(w, 3, 0, [['Weight', '', '', '', '', 0.2, 0.5, 0.3]]);
  put(w, 4, 0, [['Student', 'Test 1', 'Test 2', 'Test 3', 'Test 4', 'Homework', 'Tests', 'Final', 'Average', 'Grade', 'Rank']]);
  NAMES.forEach((n, i) => put(w, 5 + i, 0, [[n, ...[0, 1, 2, 3].map(() => Math.round(52 + g() * 48)), Math.round(60 + g() * 40)]]));
  NAMES.forEach((_, i) => put(w, 5 + i, 7, [[Math.round(50 + g() * 50)]]));
  fill(w, rect(5, 6, 24, 6), '=(SUM(B6:E6)-MIN(B6:E6))/3'); fill(w, rect(5, 8, 24, 8), '=SUMPRODUCT($F$4:$H$4,F6:H6)'); fill(w, rect(5, 9, 24, 9), '=LOOKUP(I6,{0,60,63,67,70,73,77,80,83,87,90,93},{"F","D-","D","D+","C-","C","C+","B-","B","B+","A-","A"})'); fill(w, rect(5, 10, 24, 10), '=RANK.EQ(I6,$I$6:$I$25)');
  put(w, 26, 0, [['Mean', '=AVERAGE(B6:B25)'], ['Median', '=MEDIAN(B6:B25)'], ['Std. dev.', '=STDEV.S(B6:B25)']]);
  for (const r of [26, 27, 28]) { const f = w.engine.sheets.get(S)?.get(r, 1)?.f; if (f) for (let c = 2; c <= 8; c++) w.setFormula(S, r, c, f); }
  put(w, 4, 12, [['Grade', 'Students'], ['=SORT(UNIQUE(J6:J25))', '=COUNTIF(J6:J25,M6#)']]);
  head(w, rect(4, 0, 4, 10)); head(w, rect(4, 12, 4, 13)); st(w, rect(3, 5, 3, 7), { fmt: '0%' }); st(w, rect(5, 6, 24, 6), { fmt: '0.0' }); st(w, rect(5, 8, 24, 8), { fmt: '0.0' }); st(w, rect(26, 1, 28, 8), { fmt: '0.0' }); st(w, rect(26, 0, 26, 8), { top: true }); st(w, rect(5, 9, 24, 9), { align: 'center', bold: true });
  widths(w, { 0: 108, 1: 64, 2: 64, 3: 64, 4: 64, 5: 96, 6: 64, 7: 64, 8: 76, 9: 64, 10: 56 });
  w.updateMeta(S, 'view', m => {
    m.frozenRows = 5; m.frozenCols = 1;
    m.cf.push({ area: rect(5, 1, 24, 4), rule: { k: 'cell', op: '<', a: '60', style: internStyle({ color: INK, fill: '#f6e2dc' }) ?? {} } }, { area: rect(5, 8, 24, 8), rule: { k: 'bar', color: '#b9cfae' } }, { area: rect(5, 0, 24, 0), rule: { k: 'formula', formula: 'K6<=3', style: internStyle({ bold: true, color: '#1d3f78' }) ?? {} } });
    m.dv.push({ area: rect(5, 1, 24, 5), kind: 'whole', op: 'between', a: '0', b: '100', message: 'A score is a whole number from 0 to 100.' });
    m.charts.push({ id: 1, kind: 'column', title: 'Students per grade', area: rect(4, 12, 13, 13), headers: true, labels: true, r: 15, c: 12, w: 360, h: 220 });
  });
}

function gantt(w: Workbook): void {
  title(w, 'Project schedule', 'Start dates follow the finish of the task each one waits for; bars are conditional formats.');
  put(w, 2, 0, [['Start', '2025-03-03']]);
  put(w, 4, 0, [['Task', 'Days', 'After', 'Start', 'Finish']]);
  const tasks: [string, number, string][] = [['Survey', 4, ''], ['Drawings', 8, 'Survey'], ['Permits', 10, 'Drawings'], ['Order steel', 12, 'Drawings'], ['Groundworks', 7, 'Permits'], ['Foundations', 6, 'Groundworks'], ['Frame', 9, 'Order steel'], ['Roof', 5, 'Frame'], ['Wiring', 6, 'Roof'], ['Plumbing', 5, 'Roof'], ['Interior', 8, 'Wiring'], ['Handover', 2, 'Interior']];
  tasks.forEach((t, i) => put(w, 5 + i, 0, [[...t]]));
  w.set(S, 5, 3, '=$B$3'); fill(w, rect(6, 3, 16, 3), '=IF(C7="",$B$3,WORKDAY(XLOOKUP(C7,$A$6:$A6,$E$6:$E6),1))'); fill(w, rect(5, 4, 16, 4), '=WORKDAY(D6,B6-1)');
  put(w, 4, 5, [['=$B$3']]); fill(w, rect(4, 6, 4, 94), '=F5+1');
  put(w, 18, 0, [['Finish', '', '', '', '=MAX(E6:E17)'], ['Working days', '', '', '', '=NETWORKDAYS(B3,E19)']]);
  head(w, rect(4, 0, 4, 4)); st(w, rect(2, 1), { align: 'right' }); st(w, rect(5, 3, 18, 4), { fmt: 'd mmm', align: 'right' }); st(w, rect(4, 5, 4, 94), { fmt: 'd', align: 'center', color: FAINT }); st(w, rect(19, 4), { fmt: '0' }); st(w, rect(18, 0, 18, 4), { top: true, bold: true });
  widths(w, { 0: 112, 1: 90, 2: 96, 3: 70, 4: 70, ...Object.fromEntries(Array.from({ length: 90 }, (_, i) => [5 + i, 23])) });
  w.updateMeta(S, 'view', m => {
    m.frozenRows = 5; m.frozenCols = 5;
    m.cf.push({ area: rect(5, 5, 16, 94), rule: { k: 'formula', formula: 'AND(F$5>=$D6,F$5<=$E6,WEEKDAY(F$5,2)<6)', style: internStyle({ fill: '#3f6b57' }) ?? {} } }, { area: rect(4, 5, 16, 94), rule: { k: 'formula', formula: 'WEEKDAY(F$5,2)>5', style: internStyle({ fill: '#e3e8d8' }) ?? {} } });
    m.dv.push({ area: rect(5, 2, 16, 2), kind: 'list', a: '=$A$6:$A$17', message: 'Pick a task from column A.' });
  });
}

function life(w: Workbook): void {
  title(w, 'Game of Life', 'The generation is in B3. One formula spills the whole board.');
  put(w, 2, 0, [['', 60]]);
  w.defineName('Shift', '=LAMBDA(g,r,c,LET(v,IFS(r=0,g,r>0,VSTACK(DROP(g,r),TAKE(g,r)),TRUE,VSTACK(TAKE(g,r),DROP(g,r))),IFS(c=0,v,c>0,HSTACK(DROP(v,,c),TAKE(v,,c)),TRUE,HSTACK(TAKE(v,,c),DROP(v,,c)))))');
  w.defineName('Step', '=LAMBDA(g,LET(n,Shift(g,1,0)+Shift(g,-1,0)+Shift(g,0,1)+Shift(g,0,-1)+Shift(g,1,1)+Shift(g,1,-1)+Shift(g,-1,1)+Shift(g,-1,-1),--((n=3)+(n=2)*g>0)))');
  const g = random(1970), rows = Array.from({ length: 26 }, () => Array.from({ length: 44 }, () => (g() < 0.3 ? 1 : 0)).join(','));
  w.set(S, 4, 0, `=LET(seed,{${rows.join(';')}},IF(B3<1,seed,REDUCE(seed,SEQUENCE(B3),LAMBDA(g,k,Step(g)))))`);
  w.set(S, 2, 3, '="Living cells: "&SUM(A5#)');
  st(w, rect(2, 1), { fill: '#eef3e2' }); st(w, rect(4, 0, 29, 43), { fmt: ';;' });
  widths(w, Object.fromEntries(Array.from({ length: 44 }, (_, i) => [i, 22])));
  w.updateMeta(S, 'view', m => { m.cf.push({ area: rect(4, 0, 29, 43), rule: { k: 'cell', op: '=', a: '1', style: internStyle({ fill: '#22302a' }) ?? {} } }); });
}

function mandelbrot(w: Workbook): void {
  title(w, 'Mandelbrot', 'Each cell iterates with a recursive LAMBDA. Move the window with B3:B5.');
  put(w, 2, 0, [['Centre x', -0.6], ['Centre y', 0], ['Width', 3.2]]);
  w.defineName('Mandel', '=LAMBDA(x,y,a,b,n,IF(OR(n=0,a*a+b*b>4),n,Mandel(x,y,a*a-b*b+x,2*a*b+y,n-1)))');
  fill(w, rect(6, 1, 45, 72), '=LET(w,$B$5/72,Mandel($B$3+(COLUMN()-37.5)*w,$B$4+(ROW()-26.5)*w,0,0,32))');
  st(w, rect(6, 1, 45, 72), { fmt: ';;;' }); st(w, rect(2, 1, 4, 1), { fill: '#eef3e2' });
  widths(w, { 0: 74, 1: 44, ...Object.fromEntries(Array.from({ length: 71 }, (_, i) => [2 + i, 16])) });
  w.updateMeta(S, 'view', m => { for (let r = 6; r <= 45; r++) m.rowH[r] = 16; m.cf.push({ area: rect(6, 1, 45, 72), rule: { k: 'scale', colors: ['#1d2c26', '#6f9277', '#f4f6ea'] } }); });
}

function sales(w: Workbook): void {
  const g = random(11), regions = ['North', 'South', 'East', 'West'], items = ['Ledgers', 'Pens', 'Blotters', 'Ink', 'Stamps'], price = [18, 6, 4.5, 9, 12];
  put(w, 0, 0, [['Date', 'Region', 'Item', 'Units', 'Price', 'Amount']]);
  for (let i = 0; i < 1500; i++) {
    const k = Math.floor(g() * g() * 5), r = Math.floor(g() * 4);
    w.setValue(S, 1 + i, 0, dateSerial(2024, 1, 1 + Math.floor(g() * 366))); w.setValue(S, 1 + i, 1, regions[r]); w.setValue(S, 1 + i, 2, items[k]); w.setValue(S, 1 + i, 3, Math.max(1, Math.round(g() * 20 * (1 + r * 0.25)) - (g() < 0.03 ? 30 : 0))); w.setValue(S, 1 + i, 4, price[k]);
  }
  fill(w, rect(1, 5, 1500, 5), '=D2*E2');
  w.addTable('Sales', S, rect(0, 0, 1500, 5));
  put(w, 0, 7, [['Amount by item and region']]); put(w, 1, 7, [['=PIVOTBY(Sales[Item],Sales[Region],Sales[Amount],SUM)']]);
  put(w, 9, 7, [['Amount by month']]); put(w, 10, 7, [['=GROUPBY(DATE(2024,MONTH(Sales[Date]),1),Sales[Amount],SUM,0,1)']]);
  put(w, 9, 10, [['Best day', '=TEXT(INDEX(SORTBY(Sales[Date],Sales[Amount],-1),1),"d mmmm")']]);
  head(w, rect(0, 0, 0, 5)); st(w, rect(0, 7), { bold: true }); st(w, rect(9, 7), { bold: true }); st(w, rect(1, 0, 1500, 0), { fmt: 'yyyy-mm-dd' }); st(w, rect(1, 4, 1500, 5), { fmt: MONEY }); st(w, rect(2, 8, 7, 12), { fmt: '#,##0' }); st(w, rect(1, 7, 1, 12), { bottom: true, bold: true, align: 'right' }); st(w, rect(7, 7, 7, 12), { top: true, bold: true }); st(w, rect(10, 7, 21, 7), { fmt: 'mmm', align: 'left' }); st(w, rect(10, 8, 22, 8), { fmt: '#,##0' }); st(w, rect(22, 7, 22, 8), { top: true, bold: true });
  widths(w, { 0: 92, 7: 96, 10: 84, 11: 100 });
  w.updateMeta(S, 'view', m => { m.frozenRows = 1; m.charts.push({ id: 1, kind: 'column', title: 'Amount by item and region', area: rect(1, 7, 6, 11), headers: true, labels: true, r: 11, c: 10, w: 460, h: 260 }); m.cf.push({ area: rect(1, 5, 1500, 5), rule: { k: 'top', n: 10, style: internStyle({ bold: true, color: '#1d3f78' }) ?? {} } }); });
}

function wave(w: Workbook): void {
  title(w, 'Dirty wave', "Pascal's triangle modulo 2. Change the number in AA4 with the recalculation panel open.");
  w.set(S, 3, 26, '1');
  for (let r = 4; r < 36; r++) for (let c = 26 - (r - 3); c <= 26 + (r - 3); c++) if (c >= 0 && c <= 52 && (c - 26 + r - 3) % 2 === 0) w.set(S, r, c, `=MOD(${c > 0 ? a1(r - 1, c - 1) : 0}+${a1(r - 1, c + 1)},2)`);
  st(w, rect(3, 0, 35, 52), { align: 'center' }); st(w, rect(3, 26), { bold: true, fill: '#eef3e2' });
  widths(w, Object.fromEntries(Array.from({ length: 54 }, (_, i) => [i, 24])));
  w.updateMeta(S, 'view', m => { m.cf.push({ area: rect(3, 0, 35, 52), rule: { k: 'cell', op: '=', a: '1', style: internStyle({ fill: '#d7e2cb' }) ?? {} } }); });
}

function plan(w: Workbook): void {
  title(w, 'Production plan', 'A small linear programme for the solver: maximise E9 over B7:D7 subject to the limits.');
  put(w, 3, 0, [['', 'Desks', 'Chairs', 'Shelves', 'Used', 'Limit'], ['Profit each', 70, 30, 45], ['', ''], ['Make', 0, 0, 0], ['', ''], ['Profit', '', '', '', '=SUMPRODUCT(B5:D5,B7:D7)'], ['Timber', 6, 2, 4, '=SUMPRODUCT(B10:D10,$B$7:$D$7)', 340], ['Hours', 4, 3, 2, '=SUMPRODUCT(B11:D11,$B$7:$D$7)', 260], ['Finish', 1, 1, 1.5, '=SUMPRODUCT(B12:D12,$B$7:$D$7)', 110]]);
  head(w, rect(3, 1, 3, 5)); st(w, rect(6, 1, 6, 3), { fill: '#eef3e2' }); st(w, rect(8, 4), { bold: true, top: true });
  widths(w, { 0: 112 });
}

export interface Sample { id: string; name: string; build(w: Workbook): void; start: [number, number] }
export const SAMPLES: Sample[] = [
  { id: 'loan', name: 'Loan amortisation', build: loan, start: [5, 4] }, { id: 'montecarlo', name: 'Monte Carlo', build: monteCarlo, start: [10, 1] }, { id: 'gradebook', name: 'Gradebook', build: gradebook, start: [5, 8] }, { id: 'gantt', name: 'Project schedule', build: gantt, start: [8, 3] }, { id: 'life', name: 'Game of Life', build: life, start: [2, 1] }, { id: 'mandelbrot', name: 'Mandelbrot', build: mandelbrot, start: [2, 1] }, { id: 'sales', name: 'Sales pivot', build: sales, start: [1, 7] }, { id: 'wave', name: 'Dirty wave', build: wave, start: [3, 26] }, { id: 'plan', name: 'Production plan', build: plan, start: [6, 1] },
];

export function openSample(id: string): { book: Workbook; sample: Sample } {
  const sample = SAMPLES.find(s => s.id === id) ?? SAMPLES[0], book = new Workbook(sample.name);
  book.edit('Open sample', () => sample.build(book));
  book.clearHistory();
  return { book, sample };
}
