import { cell, corruptDocument, DocumentBlocks, MAX_COLUMNS } from './document-blocks.ts';
import { attr, child, children, tag, text, xmlPart } from './document-xml.ts';
import type { XmlNode } from './document-xml.ts';
import { relationshipRef, relationships } from './office-package.ts';
import { EXCEL_GUIDE_SHEET, EXCEL_SURVEY_SHEET, hasExcelImportHeader, readExcelTemplate, unmappedExcelRow } from './excel-template.ts';
import { IMPORT_MAX_BLOCKS, importLimit } from './types.ts';
import type { ImportTableRow } from './types.ts';

function stringValue(element: XmlNode | undefined): string {
  return children(element).filter((item) => tag(item) === 't' || tag(item) === 'r')
    .map((item) => tag(item) === 't' ? text(item) : text(child(item, 't'))).join('')
    .replace(/_x([0-9a-f]{4})_/giu, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function reference(value: string): [number, number] {
  const match = /^\$?([a-z]{1,3})\$?([1-9]\d{0,6})$/iu.exec(value);
  if (!match) throw corruptDocument();
  const col = [...match[1].toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const row = Number(match[2]);
  if (col >= MAX_COLUMNS || row > 1_048_576) throw importLimit();
  return [row, col];
}

function valueOf(element: XmlNode, strings: string[]): string {
  const type = attr(element, 't');
  const stored = text(child(element, 'v'));
  if (type === 'inlineStr') return stringValue(child(element, 'is'));
  if (type === 's') {
    const shared = /^\d+$/u.test(stored) ? strings[Number(stored)] : undefined;
    if (shared === undefined) throw corruptDocument();
    return shared;
  }
  if (type === 'b') return stored === '1' ? 'TRUE' : stored === '0' ? 'FALSE' : '';
  // Never evaluate formulas; even a formula error is not a question or a choice.
  return type === 'e' ? '' : stored;
}

function sheetRows(root: XmlNode, strings: string[]): ImportTableRow[] {
  const rows = new Map<number, ImportTableRow>();
  const data = child(root, 'sheetData');
  if (!data) throw corruptDocument();
  let units = 0;
  let nextRow = 1;
  for (const item of children(data, 'row')) {
    const index = Number(attr(item, 'r') ?? nextRow);
    if (!Number.isInteger(index) || index < 1 || index > 1_048_576 || rows.has(index)) throw corruptDocument();
    nextRow = index + 1;
    let nextCol = 0;
    const seen = new Set<number>();
    const cells = children(item, 'c').flatMap((item) => {
      if (++units > IMPORT_MAX_BLOCKS) throw importLimit();
      const ref = attr(item, 'r');
      const [row, col] = ref ? reference(ref) : [index, nextCol];
      if (row !== index || seen.has(col)) throw corruptDocument();
      seen.add(col);
      nextCol = col + 1;
      const value = valueOf(item, strings);
      return value.trim() ? [cell(value, col)] : [];
    });
    if (cells.length) rows.set(index, { index, cells });
  }
  const merged = new Set<number>();
  for (const entry of children(child(root, 'mergeCells'), 'mergeCell')) {
    const [start, end, extra] = (attr(entry, 'ref') ?? '').split(':');
    if (!end || extra) throw corruptDocument();
    const [row, col] = reference(start);
    const [lastRow, lastCol] = reference(end);
    if (lastRow < row || lastCol < col) throw corruptDocument();
    if (lastRow === row && lastCol === col) continue;
    units += (lastRow - row + 1) * (lastCol - col + 1);
    if (units > IMPORT_MAX_BLOCKS) throw importLimit();
    for (let r = row; r <= lastRow; r++) for (let c = col; c <= lastCol; c++) {
      const key = r * MAX_COLUMNS + c;
      if (merged.has(key)) throw corruptDocument();
      merged.add(key);
    }
    const line = rows.get(row) ?? { index: row, cells: [] };
    const origin = line.cells.find(({ column }) => column === col)?.text ?? '';
    line.cells.push(cell(origin, col, lastCol - col + 1, lastRow - row + 1));
    rows.set(row, line);
    for (let r = row; r <= lastRow; r++) {
      const line = rows.get(r);
      if (line) line.cells = line.cells.filter((item) => item.column < col || item.column > lastCol ||
        r === row && item.column === col && item === line.cells.at(-1));
    }
  }
  return [...rows.values()].sort((a, b) => a.index - b.index).map((row) => ({
    ...row, cells: row.cells.sort((a, b) => a.column - b.column),
  }));
}

export function decodeXlsx(parts: Record<string, Uint8Array>) {
  const main = 'xl/workbook.xml';
  const root = xmlPart(parts, main, 'workbook');
  const links = relationships(parts, main);
  const shared = [...links.values()].find(({ type }) => type === 'sharedStrings')?.target ?? 'xl/sharedStrings.xml';
  const strings = Object.hasOwn(parts, shared) ? children(xmlPart(parts, shared, 'sst'), 'si').map(stringValue) : [];
  const output = new DocumentBlocks();
  const visible: Array<{ rows: ImportTableRow[]; sheet: number; name: string }> = [];
  const sheets = children(child(root, 'sheets'), 'sheet');
  if (!sheets.length) throw corruptDocument();
  sheets.forEach((item, index) => {
    const name = attr(item, 'name') ?? '';
    const state = attr(item, 'state');
    if (state === 'hidden' || state === 'veryHidden') { output.skipSheet(name, index + 1); return; }
    const part = links.get(relationshipRef(item));
    if (!part) throw corruptDocument();
    if (part.type !== 'worksheet') return;
    const rows = sheetRows(xmlPart(parts, part.target, 'worksheet'), strings);
    output.table(rows, { table: index + 1 });
    visible.push({ rows, sheet: index + 1, name });
  });
  const templates = visible.filter(({ rows }) => hasExcelImportHeader(rows));
  if (templates.length) {
    const survey = visible.find(({ name }) => name === EXCEL_SURVEY_SHEET);
    const template = readExcelTemplate(output.document, templates, survey);
    for (const { rows, sheet, name } of visible) {
      if (name === EXCEL_GUIDE_SHEET || sheet === survey?.sheet || !rows.length || templates.some((item) => item.sheet === sheet)) continue;
      const message = 'Lembar ini dilewati karena kepala kolom tidak sama dengan template Excel Svara.';
      for (const row of rows) {
        const note = unmappedExcelRow(row, sheet, message);
        if (note.text) template.unmappedRows.push(note);
      }
      (output.document.warnings ??= []).push({
        code: 'unclassified_block', message,
        excerpt: name.slice(0, 180), location: { table: sheet },
      });
    }
  }
  return output.finish();
}
