import { posix } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { corruptDocument, readUtf8 } from './document-blocks.ts';
import { attr, children, xmlPart } from './document-xml.ts';
import type { XmlNode } from './document-xml.ts';
import { ImportInputError, importLimit } from './types.ts';

const MAX_ENTRIES = 1024;
const MAX_ENTRY_BYTES = 8_000_000;
const MAX_EXPANDED_BYTES = 24_000_000;
const MAX_COMPRESSION_RATIO = 200;

function zipDirectory(data: Buffer) {
  // Single-volume ZIP32. All offsets and sizes must fit inside this upload.
  const minEnd = Math.max(0, data.length - 22 - 0xffff);
  let end = data.length - 22;
  while (end >= minEnd && (data.readUInt32LE(end) !== 0x06054b50 || end + 22 + data.readUInt16LE(end + 20) !== data.length)) end--;
  if (end < minEnd) throw corruptDocument();
  const count = data.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw importLimit();
  const start = data.readUInt32LE(end + 16);
  if (data.readUInt32LE(end + 4) !== 0 || count !== data.readUInt16LE(end + 8) ||
    start + data.readUInt32LE(end + 12) !== end) throw corruptDocument();

  const entries = [];
  const names = new Set<string>();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let expanded = 0;
  let at = start;
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || data.readUInt32LE(at) !== 0x02014b50) throw corruptDocument();
    const flags = data.readUInt16LE(at + 8);
    const method = data.readUInt16LE(at + 10);
    const checksum = data.readUInt32LE(at + 16);
    const packed = data.readUInt32LE(at + 20);
    const size = data.readUInt32LE(at + 24);
    const nameLength = data.readUInt16LE(at + 28);
    const local = data.readUInt32LE(at + 42);
    const next = at + 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    if (next > end || data.readUInt16LE(at + 34) !== 0 || flags & 0x41 ||
      (method !== 0 && method !== 8) || (method === 0 && packed !== size)) throw corruptDocument();
    expanded += size;
    if (expanded > MAX_EXPANDED_BYTES || size > MAX_ENTRY_BYTES ||
      size > MAX_COMPRESSION_RATIO * Math.max(packed, 1)) {
      throw importLimit('Isi arsip dokumen terlalu besar setelah dibuka. Gunakan berkas yang lebih kecil.');
    }
    const encoded = data.subarray(at + 46, at + 46 + nameLength);
    let name: string;
    try {
      name = flags & 0x800 ? decoder.decode(encoded) : encoded.toString('latin1');
    } catch {
      throw corruptDocument();
    }
    if (!name || name.length > 512 || names.has(name) || name.includes('\0') ||
      /(?:^|\/)\.\.(?:\/|$)|^\/|\\/u.test(name)) throw corruptDocument();
    names.add(name);

    if (local + 30 > start || data.readUInt32LE(local) !== 0x04034b50 ||
      data.readUInt16LE(local + 6) !== flags || data.readUInt16LE(local + 8) !== method ||
      data.readUInt16LE(local + 26) !== nameLength) throw corruptDocument();
    const offset = local + 30 + nameLength + data.readUInt16LE(local + 28);
    if (offset + packed > start || !data.subarray(local + 30, local + 30 + nameLength).equals(encoded)) throw corruptDocument();
    entries.push({ name, size, packed, offset, local, method, checksum });
    at = next;
  }
  if (at !== end) throw corruptDocument();
  let previousEnd = 0;
  for (const entry of [...entries].sort((a, b) => a.local - b.local)) {
    if (entry.local < previousEnd) throw corruptDocument();
    previousEnd = entry.offset + entry.packed;
  }
  return entries;
}

export function unzipDocument(input: Uint8Array, keep: (name: string, size: number) => boolean): Record<string, Uint8Array> {
  const data = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const selected = zipDirectory(data).filter(({ name, size }) => keep(name, size));
  const result: Record<string, Uint8Array> = Object.create(null);
  for (const { name, size, packed, offset, method, checksum } of selected) {
    const source = data.subarray(offset, offset + packed);
    let content: Buffer;
    try {
      content = method === 0 ? source : inflateRawSync(source, { maxOutputLength: Math.max(1, size) });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'Z_DATA_ERROR' || code === 'Z_BUF_ERROR' || code === 'ERR_BUFFER_TOO_LARGE') throw corruptDocument();
      throw error;
    }
    if (content.length !== size || crc32(content) !== checksum) throw corruptDocument();
    result[name] = content;
  }
  return result;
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
