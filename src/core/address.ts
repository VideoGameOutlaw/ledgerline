/** Grid limits, cell keys and A1 column names. */
export const MAX_ROWS = 1048576;
export const MAX_COLS = 16384;

export const cellKey = (r: number, c: number): number => r * MAX_COLS + c;

export function colName(c: number): string {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export function colIndex(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

export const a1 = (r: number, c: number): string => colName(c) + (r + 1);

export interface Rect { r1: number; c1: number; r2: number; c2: number }

export const rectA1 = (x: Rect): string => (x.r1 === x.r2 && x.c1 === x.c2 ? a1(x.r1, x.c1) : `${a1(x.r1, x.c1)}:${a1(x.r2, x.c2)}`);

export function parseRect(text: string): Rect | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})(?::\$?([A-Za-z]{1,3})\$?(\d{1,7}))?$/.exec(text.trim());
  if (!m) return null;
  const c1 = colIndex(m[1]), r1 = Number(m[2]) - 1;
  const c2 = m[3] ? colIndex(m[3]) : c1, r2 = m[4] ? Number(m[4]) - 1 : r1;
  if (Math.min(r1, r2) < 0 || Math.max(r1, r2) >= MAX_ROWS || Math.max(c1, c2) >= MAX_COLS) return null;
  return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}

/** Sheet names that can be written without quotes. */
export const quoteSheet = (name: string): string =>
  (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^[Rr]\d*[Cc]\d*$/.test(name) && !/^(true|false|[rc])$/i.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
