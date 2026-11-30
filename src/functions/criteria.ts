/** SUMIF-style criteria and wildcard matching. */
import { parseInput } from '../core/input.ts';
import { CellError, compareScalars, compareText, type Scalar } from '../core/value.ts';

/** Case-insensitive wildcard match with * ? and ~ escapes, in linear space and no backtracking blow-up. */
export function wildcard(pattern: string, text: string): boolean {
  const p: { any: boolean; one: boolean; ch: string }[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '~' && i + 1 < pattern.length && '*?~'.includes(pattern[i + 1])) p.push({ any: false, one: false, ch: pattern[++i].toLowerCase() });
    else p.push({ any: ch === '*', one: ch === '?', ch: ch.toLowerCase() });
  }
  const s = text.toLowerCase();
  let i = 0, j = 0, star = -1, mark = 0;
  while (i < s.length) {
    if (j < p.length && !p[j].any && (p[j].one || p[j].ch === s[i])) { i++; j++; }
    else if (j < p.length && p[j].any) { star = j++; mark = i; }
    else if (star >= 0) { j = star + 1; i = ++mark; }
    else return false;
  }
  while (j < p.length && p[j].any) j++;
  return j === p.length;
}

export const hasWildcard = (s: string): boolean => /[*?]|~[*?~]/.test(s);

export type Criterion = (v: Scalar) => boolean;

export function criterion(c: Scalar): Criterion {
  if (c === null) return v => v === 0;
  if (c instanceof CellError) return v => v === c;
  if (typeof c !== 'string') return v => typeof v === typeof c && v === c;
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(c) as RegExpExecArray;
  const op = m[1] ?? '', rest = m[2];
  const lit = parseInput(rest).value;
  if (op === '' || op === '=' || op === '<>') {
    const neg = op === '<>';
    let eq: Criterion;
    if (rest === '') eq = op === '' ? v => v === null || v === '' : v => v === null;
    else if (typeof lit === 'string') eq = v => typeof v === 'string' && wildcard(rest, v);
    else eq = v => v === lit || (typeof lit === 'number' && typeof v === 'string' && parseInput(v).value === lit);
    return neg ? v => !eq(v) : eq;
  }
  return v => {
    if (v === null || v instanceof CellError || typeof v !== typeof lit) return false;
    const d = typeof v === 'string' ? compareText(v, rest) : compareScalars(v, lit);
    return op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0;
  };
}

export const testCriterion = (v: Scalar, c: Scalar): boolean => criterion(c)(v);
