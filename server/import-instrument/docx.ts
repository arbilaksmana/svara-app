import { XMLParser } from 'fast-xml-parser';
import { checkXml } from './document-xml.ts';
import { officeFormatMismatch, officeKinds, unzipDocument } from './office-package.ts';
import type {
  DecodedInstrument,
  ImportBlock,
  ImportListMarker,
  ImportParagraphBlock,
  ImportTableBlock,
  ImportTableCell,
  ImportTableRow,
} from './types.ts';
import {
  IMPORT_DOCX_EXPANDED_MAX_BYTES,
  IMPORT_DOCX_XML_MAX_BYTES,
  IMPORT_MAX_BLOCKS,
  IMPORT_TEXT_MAX_CHARS,
  ImportInputError,
  importLimit,
} from './types.ts';

type XmlElement = Record<string, unknown>;

function isElement(value: unknown): value is XmlElement {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tagName(element: XmlElement): string {
  return Object.keys(element).find((key) => key !== ':@' && key !== '#text') ?? '';
}

function elementChildren(element: XmlElement): XmlElement[] {
  const value = element[tagName(element)];
  return Array.isArray(value) ? value.filter(isElement) : [];
}

function childElements(element: XmlElement, tag: string): XmlElement[] {
  return elementChildren(element).filter((child) => tagName(child) === tag);
}

function firstChild(element: XmlElement | null, tag: string): XmlElement | null {
  if (!element) return null;
  return childElements(element, tag)[0] ?? null;
}

function attributes(element: XmlElement | null): Record<string, string> {
  if (!element) return {};
  const value = element[':@'];
  if (!isElement(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([, attribute]) => typeof attribute === 'string'),
  ) as Record<string, string>;
}

function attribute(element: XmlElement | null, name: string): string | null {
  return attributes(element)[`@_${name}`] ?? null;
}

function textOfLeaf(element: XmlElement): string {
  const value = element[tagName(element)];
  if (!Array.isArray(value)) return '';
  return value.map((item) => isElement(item) && typeof item['#text'] === 'string' ? item['#text'] : '').join('');
}

/** Teks paragraf WordprocessingML; field/instruksi dan markup non-teks tidak dieksekusi maupun diambil. */
function paragraphText(paragraph: XmlElement): string {
  let text = '';
  const walk = (element: XmlElement): void => {
    for (const child of elementChildren(element)) {
      const tag = tagName(child);
      if (tag === 'instrText' || tag === 'delText') continue;
      if (tag === 't') text += textOfLeaf(child);
      else if (tag === 'tab') text += '\t';
      else if (tag === 'br' || tag === 'cr') text += '\n';
      else walk(child);
    }
  };
  walk(paragraph);
  return text;
}

interface NumberingLevel {
  start: number;
  format: string;
  template: string;
}

function parseNumbering(xml: string | null): Map<string, Map<number, NumberingLevel>> {
  const result = new Map<string, Map<number, NumberingLevel>>();
  if (!xml) return result;
  const parsed = xmlParser().parse(xml, true) as XmlElement[];
  const numbering = parsed.find((node) => tagName(node) === 'numbering');
  if (!numbering) return result;
  const abstracts = new Map<string, Map<number, NumberingLevel>>();
  for (const abstractNum of childElements(numbering, 'abstractNum')) {
    const abstractId = attribute(abstractNum, 'abstractNumId');
    if (!abstractId) continue;
    const levels = new Map<number, NumberingLevel>();
    for (const level of childElements(abstractNum, 'lvl')) {
      const rawLevel = attribute(level, 'ilvl');
      const ilvl = rawLevel === null ? Number.NaN : Number.parseInt(rawLevel, 10);
      if (!Number.isInteger(ilvl) || ilvl < 0 || ilvl > 8) continue;
      levels.set(ilvl, {
        start: Number.parseInt(attribute(firstChild(level, 'start'), 'val') ?? '1', 10) || 1,
        format: attribute(firstChild(level, 'numFmt'), 'val') ?? 'decimal',
        template: attribute(firstChild(level, 'lvlText'), 'val') ?? '%1.',
      });
    }
    abstracts.set(abstractId, levels);
  }
  for (const num of childElements(numbering, 'num')) {
    const numId = attribute(num, 'numId');
    const abstractId = attribute(firstChild(num, 'abstractNumId'), 'val');
    const levels = abstractId ? abstracts.get(abstractId) : undefined;
    if (numId && levels) result.set(numId, levels);
  }
  return result;
}

function romanNumeral(value: number): string {
  const numerals: Array<[number, string]> = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let rest = Math.max(1, Math.min(3999, value));
  let output = '';
  for (const [amount, numeral] of numerals) {
    while (rest >= amount) {
      output += numeral;
      rest -= amount;
    }
  }
  return output;
}

function formattedNumber(value: number, format: string): string {
  if (format === 'lowerLetter') return String.fromCharCode(96 + ((value - 1) % 26) + 1);
  if (format === 'upperLetter') return String.fromCharCode(65 + ((value - 1) % 26) + 1);
  if (format === 'lowerRoman') return romanNumeral(value);
  if (format === 'upperRoman') return romanNumeral(value).toUpperCase();
  return String(value);
}

class NumberingState {
  private readonly counters = new Map<string, number>();
  private readonly numbering: Map<string, Map<number, NumberingLevel>>;

  constructor(numbering: Map<string, Map<number, NumberingLevel>>) { this.numbering = numbering; }

  marker(numId: string | null, level: number): ImportListMarker | null {
    if (!numId) return null;
    const formats = this.numbering.get(numId);
    const format = formats?.get(level);
    if (!format) return null;
    const key = `${numId}:${level}`;
    const next = (this.counters.get(key) ?? format.start - 1) + 1;
    this.counters.set(key, next);
    const token = `%${level + 1}`;
    let label = format.template.includes(token) ? format.template.replace(token, formattedNumber(next, format.format)) : format.template;
    for (let index = 0; index < 9; index += 1) {
      if (index !== level) label = label.replaceAll(`%${index + 1}`, formattedNumber(index + 1, format.format));
    }
    const ordered = format.format !== 'bullet';
    if (!ordered) label = format.template.trim() || '•';
    return { label, ordered, level };
  }
}

function paragraphBlock(
  paragraph: XmlElement,
  blockIndex: number,
  paragraphNumber: number,
  numbering: NumberingState,
): ImportParagraphBlock {
  const properties = firstChild(paragraph, 'pPr');
  const numberingProperties = firstChild(properties, 'numPr');
  const numId = attribute(firstChild(numberingProperties, 'numId'), 'val');
  const levelValue = Number.parseInt(attribute(firstChild(numberingProperties, 'ilvl'), 'val') ?? '0', 10);
  const level = Number.isInteger(levelValue) && levelValue >= 0 && levelValue <= 8 ? levelValue : 0;
  const indentation = firstChild(properties, 'ind');
  const left = Number.parseInt(attribute(indentation, 'left') ?? '0', 10) || 0;
  const styleName = attribute(firstChild(properties, 'pStyle'), 'val') ?? undefined;
  const headingMatch = styleName?.match(/^(?:Heading|heading|Judul)\s*([1-6])$/u);
  const marker = numbering.marker(numId, level);
  const text = paragraphText(paragraph);
  const runs = childElements(paragraph, 'r').map((run) => {
    const bold = firstChild(firstChild(run, 'rPr'), 'b');
    return { text: paragraphText(run), bold: bold !== null && !/^(?:0|off|false)$/iu.test(attribute(bold, 'val') ?? '') };
  });
  return {
    kind: 'paragraph',
    index: blockIndex,
    text,
    bold: Boolean(text.trim()) && text === runs.map((run) => run.text).join('') && runs.every((run) => !run.text.trim() || run.bold),
    indent: Math.floor(left / 240),
    styleName,
    headingLevel: headingMatch ? Number(headingMatch[1]) : undefined,
    list: marker ?? undefined,
    location: { paragraph: paragraphNumber },
  };
}

function tableCell(cell: XmlElement, column: number): ImportTableCell {
  const properties = firstChild(cell, 'tcPr');
  const spanValue = Number.parseInt(attribute(firstChild(properties, 'gridSpan'), 'val') ?? '1', 10);
  const mergeElement = firstChild(properties, 'vMerge');
  const mergeValue = attribute(mergeElement, 'val');
  const paragraphs = childElements(cell, 'p').map((paragraph) => paragraphText(paragraph).trim()).filter(Boolean);
  return {
    text: paragraphs.join('\n'),
    column,
    colSpan: Number.isInteger(spanValue) && spanValue > 1 ? spanValue : 1,
    rowSpan: 1,
    verticalMerge: mergeElement ? mergeValue === 'restart' ? 'restart' : 'continue' : null,
  };
}

function tableBlock(table: XmlElement, blockIndex: number, tableNumber: number): ImportTableBlock {
  const activeMerges = new Map<number, ImportTableCell>();
  const rows: ImportTableRow[] = childElements(table, 'tr').map((row, rowIndex) => {
    let column = Number(attribute(firstChild(firstChild(row, 'trPr'), 'gridBefore'), 'val')) || 0;
    const continued = new Map<number, ImportTableCell>();
    const cells = childElements(row, 'tc').map((cell) => {
      const decoded = tableCell(cell, column);
      const origin = activeMerges.get(column);
      if (decoded.verticalMerge === 'restart') continued.set(column, decoded);
      if (decoded.verticalMerge === 'continue' && origin?.colSpan === decoded.colSpan) {
        origin.rowSpan += 1;
        continued.set(column, origin);
      }
      column += decoded.colSpan;
      return decoded;
    });
    activeMerges.clear();
    continued.forEach((cell, start) => activeMerges.set(start, cell));
    return { index: rowIndex + 1, cells };
  });
  return {
    kind: 'table',
    index: blockIndex,
    rows,
    location: { table: tableNumber },
  };
}

function xmlParser(): XMLParser {
  return new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: false,
    maxNestedTags: 80,
  });
}

function xmlText(bytes: Uint8Array | undefined): string | null {
  if (!bytes) return null;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  checkXml(text);
  return text;
}

/** DOCX dibuka sebagai ZIP lokal; lampiran dan media tidak didekompresi. */
export function decodeDocx(data: Uint8Array): DecodedInstrument {
  if ([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((byte, index) => data[index] === byte)) {
    throw new ImportInputError(422, 'encrypted_docx', 'Berkas ini mungkin DOCX terkunci atau dokumen Word lama. Simpan sebagai DOCX tanpa kata sandi atau tempelkan teksnya.');
  }
  if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) {
    throw new ImportInputError(422, 'corrupt_file', 'Berkas DOCX tidak memiliki tanda ZIP yang valid.');
  }
  const needed = new Set(['[Content_Types].xml', 'mimetype', 'word/document.xml', 'word/numbering.xml']);
  let acceptedBytes = 0;
  const entries = unzipDocument(data, (name, size) => {
    if (!needed.has(name)) return false;
    acceptedBytes += size;
    if (size > IMPORT_DOCX_XML_MAX_BYTES || acceptedBytes > IMPORT_DOCX_EXPANDED_MAX_BYTES) throw importLimit();
    return true;
  });
  const kinds = officeKinds(entries);
  if (!kinds.length && !Object.hasOwn(entries, 'word/document.xml')) {
    throw new ImportInputError(422, 'unsupported_file', 'ZIP ini tidak berisi dokumen WordprocessingML yang dikenali.');
  }
  if (kinds.length !== 1 || kinds[0] !== 'docx') throw officeFormatMismatch();
  const documentXml = xmlText(entries['word/document.xml']);
  if (!documentXml) throw new ImportInputError(422, 'corrupt_file', 'Dokumen DOCX tidak memiliki isi utama.');
  const numberingXml = xmlText(entries['word/numbering.xml']);
  let parsed: XmlElement[];
  try {
    parsed = xmlParser().parse(documentXml, true) as XmlElement[];
  } catch {
    throw new ImportInputError(422, 'corrupt_file', 'XML dokumen DOCX tidak dapat diurai.');
  }
  const document = parsed.find((node) => tagName(node) === 'document');
  const body = document ? firstChild(document, 'body') : null;
  if (!body) throw new ImportInputError(422, 'corrupt_file', 'Dokumen DOCX tidak memiliki isi utama.');

  let numbering: NumberingState;
  try {
    numbering = new NumberingState(parseNumbering(numberingXml));
  } catch {
    throw new ImportInputError(422, 'corrupt_file', 'Daftar bernomor dalam DOCX tidak dapat dibaca.');
  }
  const blocks: ImportBlock[] = [];
  let paragraphNumber = 0;
  let tableNumber = 0;
  function addTable(table: XmlElement) {
    blocks.push(tableBlock(table, blocks.length, ++tableNumber));
    for (const row of childElements(table, 'tr')) {
      for (const cell of childElements(row, 'tc')) {
        for (const nested of childElements(cell, 'tbl')) addTable(nested);
      }
    }
  }
  for (const element of elementChildren(body)) {
    const tag = tagName(element);
    if (tag === 'p') {
      paragraphNumber += 1;
      blocks.push(paragraphBlock(element, blocks.length, paragraphNumber, numbering));
    } else if (tag === 'tbl') {
      addTable(element);
    }
  }
  let textSize = 0;
  let units = blocks.length;
  let hasText = false;
  for (const block of blocks) {
    const texts = block.kind === 'paragraph' ? [block.text] : block.rows.flatMap((row) => row.cells.map((cell) => cell.text));
    units += block.kind === 'table' ? texts.length : 0;
    for (const text of texts) {
      textSize += text.length;
      hasText ||= Boolean(text.trim());
    }
  }
  if (units > IMPORT_MAX_BLOCKS || textSize > IMPORT_TEXT_MAX_CHARS) throw importLimit();
  if (!hasText) {
    throw new ImportInputError(422, 'no_readable_text', 'DOCX ini tidak memiliki teks yang dapat dibaca. Tempelkan teks instrumen sebagai gantinya.');
  }
  return { blocks };
}
