import { XMLParser } from 'fast-xml-parser';
import { corruptDocument, readUtf8, unsafeDocument } from './document-blocks.ts';
import { importLimit } from './types.ts';

export type XmlNode = Record<string, unknown>;
const MAX_XML_BYTES = 4_000_000;
const MAX_XML_DEPTH = 80;
const MAX_XML_TAGS = 80_000;

function node(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function localName(name: string) { return name.slice(name.lastIndexOf(':') + 1); }

function key(element: XmlNode): string {
  return Object.keys(element).find((name) => name !== ':@') ?? '';
}

export function tag(element: XmlNode) { return localName(key(element)); }

export function children(element: XmlNode | undefined, name?: string): XmlNode[] {
  const values = element?.[key(element)];
  return Array.isArray(values) ? values.filter(node).filter((value) => !name || tag(value) === name) : [];
}

export function child(element: XmlNode | undefined, name: string): XmlNode | undefined {
  return children(element, name)[0];
}

export function attr(element: XmlNode | undefined, name: string): string | undefined {
  const attrs = element?.[':@'];
  if (!node(attrs)) return;
  const exact = attrs[`@_${name}`];
  if (typeof exact === 'string') return exact;
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith('@_') && localName(key.slice(2)) === name && typeof value === 'string') return value;
  }
}

export function text(element: XmlNode | undefined): string {
  if (!element) return '';
  if (typeof element['#text'] === 'string') return element['#text'];
  return children(element).map(text).join('');
}

export function checkXml(xml: string) {
  if (Buffer.byteLength(xml) > MAX_XML_BYTES) throw importLimit();
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(xml)) throw unsafeDocument();
  // Count actual tags before constructing a tree; declarations, comments and CDATA do not nest.
  let depth = 0;
  let tags = 0;
  for (let at = xml.indexOf('<'); at >= 0; at = xml.indexOf('<', at + 1)) {
    const closing = xml.startsWith('<!--', at) ? '-->' : xml.startsWith('<![CDATA[', at) ? ']]>'
      : xml.startsWith('<?', at) ? '?>' : '';
    if (closing) {
      const end = xml.indexOf(closing, at + (closing === '-->' ? 4 : closing === ']]>' ? 9 : 2));
      if (end < 0) throw corruptDocument();
      at = end + closing.length - 1;
      continue;
    }
    const endTag = xml[at + 1] === '/';
    let quote: string | undefined;
    let end = at + 1;
    for (; end < xml.length; end++) {
      const value = xml[end];
      if (quote) { if (value === quote) quote = undefined; }
      else if (value === '"' || value === "'") quote = value;
      else if (value === '>') break;
      else if (value === '<') throw corruptDocument();
    }
    if (end === xml.length) throw corruptDocument();
    if (endTag) depth--;
    else if (xml[end - 1] !== '/') depth++;
    if (++tags > MAX_XML_TAGS || depth > MAX_XML_DEPTH) throw importLimit();
    at = end;
  }
}

export function parseXml(input: Uint8Array | string, expected: string): XmlNode {
  const xml = typeof input === 'string' ? input : readUtf8(input);
  checkXml(xml);
  try {
    const parsed: unknown = new XMLParser({
      preserveOrder: true, ignoreAttributes: false, parseTagValue: false, trimValues: false,
      maxNestedTags: MAX_XML_DEPTH, ignoreDeclaration: true, ignorePiTags: true,
    }).parse(xml, true);
    const roots = Array.isArray(parsed) ? parsed.filter(node).filter((item) => !tag(item).startsWith('#')) : [];
    if (roots.length === 1 && tag(roots[0]) === expected) return roots[0];
  } catch {
    throw corruptDocument();
  }
  throw corruptDocument();
}

export function xmlPart(parts: Record<string, Uint8Array>, name: string, root: string): XmlNode {
  const bytes = Object.hasOwn(parts, name) ? parts[name] : undefined;
  if (!bytes) throw corruptDocument();
  return parseXml(bytes, root);
}
