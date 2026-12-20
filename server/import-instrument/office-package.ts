import { posix } from 'node:path';
import { unzipSync } from 'fflate';
import { corruptDocument, readUtf8 } from './document-blocks.ts';
import { attr, children, xmlPart } from './document-xml.ts';
import type { XmlNode } from './document-xml.ts';
import { ImportInputError, importLimit } from './types.ts';

const MAX_ENTRIES = 1024;
const MAX_ENTRY_BYTES = 8_000_000;
const MAX_EXPANDED_BYTES = 24_000_000;
const MAX_COMPRESSION_RATIO = 200;

export function unzipDocument(data: Uint8Array, keep: (name: string, size: number) => boolean): Record<string, Uint8Array> {
  const names = new Set<string>();
  let size = 0;
  try {
    return unzipSync(data, { filter(entry) {
      if (names.size >= MAX_ENTRIES) throw importLimit();
      if (names.has(entry.name) || entry.name.length > 512 || entry.name.includes('\0') ||
        /(?:^|\/)\.\.(?:\/|$)|^\/|\\/u.test(entry.name)) {
        throw corruptDocument();
      }
      names.add(entry.name);
      if (entry.compression !== 0 && entry.compression !== 8 || entry.compression === 0 && entry.size !== entry.originalSize) {
        throw corruptDocument();
      }
      size += entry.originalSize;
      if (size > MAX_EXPANDED_BYTES || entry.originalSize > MAX_ENTRY_BYTES ||
        entry.originalSize > MAX_COMPRESSION_RATIO * Math.max(entry.size, 1)) {
        throw importLimit('Isi arsip dokumen terlalu besar setelah dibuka. Gunakan berkas yang lebih kecil.');
      }
      // fflate uses a fixed output buffer sized from the checked originalSize.
      return keep(entry.name, entry.originalSize);
    } });
  } catch (error) {
    if (error instanceof ImportInputError) throw error;
    throw corruptDocument();
  }
}

export function officeParts(data: Uint8Array) {
  let parsedBytes = 0;
  return unzipDocument(data, (name, size) => {
    if (name !== 'mimetype' && !/\.(?:xml|rels)$/iu.test(name)) return false;
    parsedBytes += size;
    if (size > 4_000_000 || parsedBytes > 12_000_000) throw importLimit();
    return true;
  });
}

const mainParts = [
  ['docx', '/word/document.xml', 'wordprocessingml.document'],
  ['xlsx', '/xl/workbook.xml', 'spreadsheetml.sheet'],
  ['pptx', '/ppt/presentation.xml', 'presentationml.presentation'],
] as const;

export function officeKinds(parts: Record<string, Uint8Array>) {
  const types = new Map<string, string>();
  if (Object.hasOwn(parts, '[Content_Types].xml')) {
    for (const override of children(xmlPart(parts, '[Content_Types].xml', 'Types'), 'Override')) {
      const part = attr(override, 'PartName');
      const contentType = attr(override, 'ContentType');
      if (!part || !contentType || types.has(part)) throw corruptDocument();
      types.set(part, contentType);
    }
  }
  const mime = Object.hasOwn(parts, 'mimetype') ? readUtf8(parts.mimetype).trim() : '';
  return [
    ...mainParts.filter(([, part, type]) =>
      types.get(part) === `application/vnd.openxmlformats-officedocument.${type}.main+xml`).map(([kind]) => kind),
    ...(mime === 'application/vnd.oasis.opendocument.text' ? ['odt'] as const : []),
    ...(mime === 'application/vnd.oasis.opendocument.spreadsheet' ? ['ods'] as const : []),
  ];
}

export function officeFormatMismatch(): ImportInputError {
  return new ImportInputError(415, 'format_mismatch', 'Isi berkas tidak cocok dengan format yang dipilih. Ekspor ulang dokumen, lalu unggah lagi.');
}

interface Relationship { target: string; type: string }

export function relationships(parts: Record<string, Uint8Array>, source: string): Map<string, Relationship> {
  const dir = posix.dirname(source);
  const file = posix.basename(source);
  const root = xmlPart(parts, `${dir}/_rels/${file}.rels`, 'Relationships');
  const result = new Map<string, Relationship>();
  for (const element of children(root, 'Relationship')) {
    if (attr(element, 'TargetMode')?.toLowerCase() === 'external') continue;
    const id = attr(element, 'Id');
    const relative = attr(element, 'Target');
    const type = attr(element, 'Type')?.split('/').at(-1);
    if (!id || !relative || !type || result.has(id)) throw corruptDocument();
    const target = relative.startsWith('/') ? posix.normalize(relative.slice(1)) : posix.join(dir, relative);
    if (target.startsWith('../') || target.includes('\0') || /[:\\?#]/u.test(target)) throw corruptDocument();
    result.set(id, { target, type });
  }
  return result;
}

export function relationshipRef(element: XmlNode): string {
  const exact = attr(element, 'r:id');
  if (exact) return exact;
  const attrs = element[':@'];
  if (attrs && typeof attrs === 'object') {
    const alternate = Object.entries(attrs).find(([key]) => /^@_[^:]+:id$/u.test(key))?.[1];
    if (typeof alternate === 'string') return alternate;
  }
  throw corruptDocument();
}
