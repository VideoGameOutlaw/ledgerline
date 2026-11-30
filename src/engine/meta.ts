/** Everything about a workbook that is not cell content. Plain data, so undo can copy it. */
import type { Rect } from '../core/address.ts';
import type { Style } from './style.ts';

export type CompareOp = '=' | '<>' | '<' | '>' | '<=' | '>=' | 'between';

export type CondRule =
  | { k: 'cell'; op: CompareOp; a: string; b?: string; style: Style }
  | { k: 'formula'; formula: string; style: Style }
  | { k: 'duplicate'; style: Style }
  | { k: 'top'; n: number; bottom?: boolean; style: Style }
  | { k: 'scale'; colors: string[] }
  | { k: 'bar'; color: string };
export interface CondFormat { area: Rect; rule: CondRule }

export interface Validation { area: Rect; kind: 'list' | 'whole' | 'decimal' | 'date' | 'textLength' | 'custom'; op?: CompareOp; a: string; b?: string; message?: string }

export interface ChartSpec { id: number; kind: 'line' | 'column' | 'bar' | 'area' | 'scatter' | 'pie'; title: string; area: Rect; headers: boolean; labels: boolean; r: number; c: number; w: number; h: number }

export interface FilterSpec { area: Rect; cols: Record<number, { values?: string[]; op?: CompareOp; a?: string }> }

export interface SheetMeta {
  colW: Record<number, number>;
  rowH: Record<number, number>;
  frozenRows: number;
  frozenCols: number;
  cf: CondFormat[];
  dv: Validation[];
  charts: ChartSpec[];
  filter: FilterSpec | null;
  gridlines: boolean;
}

export const newMeta = (): SheetMeta => ({ colW: {}, rowH: {}, frozenRows: 0, frozenCols: 0, cf: [], dv: [], charts: [], filter: null, gridlines: true });
