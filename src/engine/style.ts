/** Interned cell styles. */
export interface Style {
  readonly fmt?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly color?: string;
  readonly fill?: string;
  readonly align?: 'left' | 'center' | 'right';
  readonly top?: boolean;
  readonly bottom?: boolean;
}

const pool = new Map<string, Style>();
const ORDER: (keyof Style)[] = ['fmt', 'bold', 'italic', 'color', 'fill', 'align', 'top', 'bottom'];

export function internStyle(s: Style): Style | null {
  const clean: Record<string, string | boolean> = {};
  for (const k of ORDER) { const v = s[k]; if (v !== undefined && v !== false && v !== '' && !(k === 'fmt' && v === 'General')) clean[k] = v; }
  const key = JSON.stringify(clean);
  if (key === '{}') return null;
  let st = pool.get(key);
  if (!st) { st = Object.freeze(clean) as Style; pool.set(key, st); }
  return st;
}
