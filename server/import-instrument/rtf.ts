import { cell, corruptDocument, DocumentBlocks, MAX_COLUMNS, unsafeDocument } from './document-blocks.ts';
import type { ImportListMarker, ImportTableCell, ImportTableRow } from './types.ts';
import { IMPORT_MAX_BLOCKS, IMPORT_TEXT_MAX_CHARS, ImportInputError, importLimit } from './types.ts';

interface Group { skip: boolean; uc: number; heading?: number; listLabel?: boolean; listLevel?: number }
interface Merge { across?: 'start' | 'continue'; down?: 'start' | 'continue' }
interface Row { values: string[]; layout: Merge[]; next: Merge }

const destinations = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'filetbl', 'listtable', 'listoverridetable',
  'fldinst', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr',
  'footerf', 'footnote', 'annotation', 'shp', 'shpinst', 'shppict', 'nonshppict', 'datastore', 'themedata',
]);
const textControls = new Map([
  ['endash', '\u2013'], ['emdash', '\u2014'], ['bullet', '\u2022'],
  ['lquote', '\u2018'], ['rquote', '\u2019'], ['ldblquote', '\u201c'], ['rdblquote', '\u201d'],
  ['enspace', '\u2002'], ['emspace', '\u2003'], ['qmspace', '\u2005'],
  ['ltrmark', '\u200e'], ['rtlmark', '\u200f'], ['zwj', '\u200d'], ['zwnj', '\u200c'],
]);

/** Nomor atau tanda butir yang ditulis pengolah kata di `listtext`; selain nomor dan huruf dianggap butir biasa. */
function listMarker(raw: string, level: number): ImportListMarker | undefined {
  const label = raw.trim();
  if (!label) return undefined;
  const ordered = /^\(?(?:\d{1,3}|[a-z]|[ivxlc]{2,6})[.)]{0,2}$/iu.test(label);
  return { label: ordered ? label : '-', ordered, level };
}

export function decodeRtf(input: string) {
  const source = input.trim();
  const output = new DocumentBlocks();
  const stack: Group[] = [];
  let group: Group = { skip: false, uc: 1 };
  let row: Row | undefined;
  let table: ImportTableRow[] = [];
  let vertical = new Map<number, ImportTableCell>();
  let field = '';
  let listLabel = '';
  let fallback = 0;
  let chars = 0;
  let units = 0;
  let decoder = new TextDecoder('windows-1252');

  function append(value: string, isFallback = true) {
    if (group.skip) return;
    if (isFallback && fallback) { fallback--; return; }
    chars += value.length;
    if (chars > IMPORT_TEXT_MAX_CHARS) throw importLimit();
    if (group.listLabel) listLabel += value;
    else field += value;
  }
  function flushTable() {
    if (table.length) output.table(table);
    table = [];
    vertical.clear();
  }
  function paragraph() {
    if (row) append('\n', false);
    else if (field.trim()) {
      flushTable();
      output.paragraph(field, {}, group.heading, listMarker(listLabel, group.listLevel ?? 0));
      field = '';
    }
    listLabel = '';
  }
  function endCell() {
    if (!row || row.values.length >= MAX_COLUMNS) throw corruptDocument();
    if (++units > IMPORT_MAX_BLOCKS) throw importLimit();
    row.values.push(field);
    field = listLabel = '';
  }
  function endRow() {
    if (!row || field.trim()) throw corruptDocument();
    const cells: ImportTableCell[] = [];
    const active = new Map<number, ImportTableCell>();
    row.values.forEach((value, index, values) => {
      const merge = row?.layout[index];
      if (merge?.across === 'continue') return;
      let width = 1;
      if (merge?.across === 'start') {
        while (index + width < values.length && row?.layout[index + width]?.across === 'continue') width++;
      }
      const above = vertical.get(index);
      if (merge?.down === 'continue' && above?.colSpan === width) {
        above.rowSpan++;
        active.set(index, above);
      } else {
        const item = cell(value, index, width);
        if (merge?.down === 'start') {
          item.verticalMerge = 'restart';
          active.set(index, item);
        }
        cells.push(item);
      }
    });
    if (table.length >= IMPORT_MAX_BLOCKS) throw importLimit();
    table.push({ index: table.length + 1, cells });
    vertical = active;
    field = '';
    row = undefined;
  }

  function control(word: string, number?: number) {
    if (word === 'object' || word === 'objdata' || word === 'objclass') throw unsafeDocument();
    if (destinations.has(word)) { group.skip = true; return; }
    if (group.skip) return;
    const text = textControls.get(word);
    if (text !== undefined) { append(text); return; }
    if (word === 'uc' && number !== undefined) {
      if (number < 0 || number > 16) throw corruptDocument();
      group.uc = number;
    } else if (word === 'u' && number !== undefined) {
      append(String.fromCharCode(number & 0xffff), false);
      fallback = group.uc;
    } else if (word === 'ansicpg' && number !== undefined) {
      if (number < 1250 || number > 1258) {
        throw new ImportInputError(422, 'unsupported_file', 'Pengodean teks RTF tidak didukung. Simpan sebagai DOCX atau ODT, lalu unggah lagi.');
      }
      decoder = new TextDecoder(`windows-${number}`);
    } else if (word === 'listtext' || word === 'pntext') group.listLabel = true;
    else if (word === 'ilvl' && number !== undefined) group.listLevel = Math.max(0, Math.min(8, number));
    else if (word === 'outlinelevel') group.heading = number !== undefined && number >= 0 && number < 6 ? number + 1 : undefined;
    else if (word === 'pard') group.heading = group.listLevel = undefined;
    else if (word === 'par') paragraph();
    else if (word === 'line') append('\n', false);
    else if (word === 'tab') append('\t', false);
    else if (word === 'trowd') {
      if (row) throw corruptDocument();
      paragraph();
      field = '';
      row = { values: [], layout: [], next: {} };
    } else if (word === 'cell') endCell();
    else if (word === 'row') endRow();
    else if (row) {
      if (word === 'clmgf') row.next.across = 'start';
      if (word === 'clmrg') row.next.across = 'continue';
      if (word === 'clvmgf') row.next.down = 'start';
      if (word === 'clvmrg') row.next.down = 'continue';
      if (word === 'cellx') {
        if (row.layout.length >= MAX_COLUMNS) throw importLimit();
        row.layout.push(row.next);
        row.next = {};
      }
    }
  }

  // Sticky tokenization keeps braces, control words and byte escapes separate.
  const token = /\\(?:([a-z]+)(-?\d+)? ?|'([a-f0-9]{2})|([^a-z]))|([{}])|([^\\{}])/iyu;
  while (token.lastIndex < source.length) {
    const next = token.exec(source);
    if (!next) throw corruptDocument();
    const [, word, raw, hex, symbol, brace, literal] = next;
    if (brace === '{') {
      if (stack.length >= 80) throw importLimit();
      stack.push(group);
      group = { ...group };
    } else if (brace === '}') {
      const previous = stack.pop();
      if (!previous) throw corruptDocument();
      if (!stack.length) {
        if (row || token.lastIndex !== source.length) throw corruptDocument();
        paragraph();
      }
      group = previous;
    } else if (!stack.length) {
      throw corruptDocument();
    } else if (word?.toLowerCase() === 'bin') {
      const size = Number(raw);
      if (!Number.isInteger(size) || size < 0 || token.lastIndex + size > source.length) throw corruptDocument();
      token.lastIndex += size;
    } else if (word) control(word.toLowerCase(), raw ? Number(raw) : undefined);
    else if (hex) append(decoder.decode(Uint8Array.of(Number.parseInt(hex, 16))));
    else if (symbol === '*') group.skip = true;
    else if (symbol && '{}\\'.includes(symbol)) append(symbol);
    else if (symbol === '~') append('\u00a0');
    else if (symbol === '_') append('\u2011');
    else if (symbol === '-') append('\u00ad');
    else if (literal && literal !== '\r' && literal !== '\n') {
      append(literal.charCodeAt(0) >= 128 ? decoder.decode(Uint8Array.of(literal.charCodeAt(0))) : literal);
    }
  }
  if (stack.length || row) throw corruptDocument();
  flushTable();
  return output.finish();
}
