/** Opening and saving files in the browser. */
import { importCsv, exportRect, writeCsv } from '../io/csv.ts';
import { fromJson, toJson, type BookJson } from '../io/json.ts';
import { readXlsx } from '../io/xlsx-read.ts';
import { writeXlsx } from '../io/xlsx-write.ts';
import { Workbook } from '../engine/workbook.ts';

export async function openFile(f: File): Promise<Workbook> {
  const ext = f.name.split('.').pop()?.toLowerCase();
  if (ext === 'xlsx') return readXlsx(new Uint8Array(await f.arrayBuffer()));
  const text = await f.text();
  if (ext === 'json') return fromJson(JSON.parse(text) as BookJson);
  const w = new Workbook(f.name.replace(/\.\w+$/, '').replace(/[[\]*?:/\\]/g, ' ').slice(0, 31) || 'Sheet1');
  importCsv(w, w.order[0], text, 0, 0, ext === 'tsv' ? '\t' : undefined);
  w.clearHistory();
  return w;
}

export function saveFile(w: Workbook, sheet: number, kind: 'xlsx' | 'csv' | 'tsv' | 'json', base: string): void {
  const used = { r1: 0, c1: 0, r2: Math.max(0, w.engine.usedRows(sheet) - 1), c2: Math.max(0, w.engine.usedCols(sheet) - 1) };
  const body: BlobPart = kind === 'xlsx' ? (writeXlsx(w) as Uint8Array<ArrayBuffer>) : kind === 'json' ? JSON.stringify(toJson(w)) : writeCsv(exportRect(w, sheet, used), kind === 'tsv' ? '\t' : ',');
  const url = URL.createObjectURL(new Blob([body])), a = document.createElement('a');
  a.href = url; a.download = `${base}.${kind}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
