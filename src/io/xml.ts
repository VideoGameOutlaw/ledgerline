/** A small non-validating XML parser and escaper, enough for OOXML parts. */
export interface Elem { name: string; attrs: Record<string, string>; kids: Elem[]; text: string }

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string): string => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (NAMED[e] ?? m)));
/** XML 1.0 forbids most control characters; they are written as _xHHHH_, as OOXML does. */
export const escapeXml = (s: string): string => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\r]/g, c => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`);
export const unescapeCell = (s: string): string => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
export const escapeCell = (s: string): string => escapeXml(s.replace(/_x([0-9A-Fa-f]{4})_/g, '_x005F_x$1_'));

/** Parses a document; prefixes are dropped from element names and kept on attributes. */
export function parseXml(src: string): Elem {
  const root: Elem = { name: '', attrs: {}, kids: [], text: '' };
  const stack = [root];
  let p = 0;
  while (p < src.length) {
    const lt = src.indexOf('<', p);
    if (lt < 0) break;
    const top = stack[stack.length - 1];
    if (lt > p) top.text += unescapeXml(src.slice(p, lt));
    if (src.startsWith('<!--', lt)) { p = src.indexOf('-->', lt) + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt); top.text += src.slice(lt + 9, e); p = e + 3; continue; }
    if (src[lt + 1] === '?' || src[lt + 1] === '!') { p = src.indexOf('>', lt) + 1; continue; }
    let gt = lt + 1, q = '';
    for (; gt < src.length; gt++) { const c = src[gt]; if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') break; }
    if (gt >= src.length) throw new Error('unclosed tag');
    const body = src.slice(lt + 1, gt);
    p = gt + 1;
    if (body[0] === '/') { const n = local(body.slice(1).trim()), e = stack.pop(); if (!e || e.name !== n) throw new Error(`mismatched tag ${n}`); continue; }
    const self = body.endsWith('/'), inner = self ? body.slice(0, -1) : body, m = /^[^\s]+/.exec(inner);
    if (!m) throw new Error('empty tag');
    const el: Elem = { name: local(m[0]), attrs: {}, kids: [], text: '' };
    const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    const rest = inner.slice(m[0].length);
    for (let a = re.exec(rest); a; a = re.exec(rest)) el.attrs[a[1]] = unescapeXml(a[3] ?? a[4] ?? '');
    top.kids.push(el);
    if (!self) stack.push(el);
  }
  if (stack.length !== 1) throw new Error('unclosed element');
  if (!root.kids[0]) throw new Error('empty document');
  return root.kids[0];
}
const local = (n: string): string => n.slice(n.indexOf(':') + 1);
export const kid = (e: Elem | undefined, name: string): Elem | undefined => e?.kids.find(k => k.name === name);
export const kidsOf = (e: Elem | undefined, name: string): Elem[] => e?.kids.filter(k => k.name === name) ?? [];
