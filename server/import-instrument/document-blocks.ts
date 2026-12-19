import type { DecodedInstrument, ImportListMarker, ImportLocation, ImportTableCell, ImportTableRow } from './types.ts';
import { IMPORT_MAX_BLOCKS, IMPORT_TEXT_MAX_CHARS, ImportInputError, importLimit } from './types.ts';

export const MAX_COLUMNS = 256;

export function corruptDocument(): ImportInputError {
  return new ImportInputError(422, 'corrupt_file', 'Berkas rusak atau isinya tidak dapat dibaca. Simpan ulang berkas, lalu unggah lagi.');
}

export function unsafeDocument(): ImportInputError {
  return new ImportInputError(422, 'unsafe_document', 'Berkas memuat deklarasi XML atau objek tertanam yang tidak didukung. Hapus bagian itu, lalu unggah lagi.');
}

export function readUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw corruptDocument();
  }
}

export function span(raw?: string): number {
  if (!raw || !/^\d+$/u.test(raw) || Number(raw) === 0) return 1;
  const value = Number(raw);
  if (value > IMPORT_MAX_BLOCKS) throw importLimit();
  return value;
}

export function cell(text: string, column: number, colSpan = 1, rowSpan = 1): ImportTableCell {
  if (column + colSpan > MAX_COLUMNS || rowSpan > IMPORT_MAX_BLOCKS) throw importLimit();
  if (text.includes('\0')) throw corruptDocument();
  return { text: text.trim(), column, colSpan, rowSpan, verticalMerge: rowSpan > 1 ? 'restart' : null };
}

interface GridCell {
  text: string;
  colSpan?: number;
  rowSpan?: number;
  covered?: boolean;
  explicitCoverage?: boolean;
}

export class TableGrid {
  private readonly occupiedUntil = new Map<number, number>();
  private size = 0;

  row(index: number, inputs: Iterable<GridCell>): ImportTableRow {
    const cells: ImportTableCell[] = [];
    let column = 0;
    let coveredUntil = 0;
    const occupied = (col: number) => (this.occupiedUntil.get(col) ?? 0) > index;
    for (const input of inputs) {
      if (++this.size > IMPORT_MAX_BLOCKS) throw importLimit();
      if (input.covered) {
        if (++column > MAX_COLUMNS) throw importLimit();
        continue;
      }
      if (!input.explicitCoverage) {
        const width = input.colSpan ?? 1;
        for (let i = 0; i < width; i++) {
          if (occupied(column + i)) { column += i + 1; i = -1; }
        }
      }
      const entry = cell(input.text, column, input.colSpan, input.rowSpan);
      cells.push(entry);
      if (entry.rowSpan > 1) {
        for (let i = column; i < column + entry.colSpan; i++) this.occupiedUntil.set(i, index + entry.rowSpan);
      }
      coveredUntil = column + entry.colSpan;
      column = input.explicitCoverage ? column + 1 : coveredUntil;
    }
    return { index, cells };
  }
}

export class DocumentBlocks {
  readonly document: DecodedInstrument = { blocks: [] };
  private units = 0;
  private chars = 0;
  private paragraphs = 0;
  private tables = 0;

  private count(text: string) {
    this.chars += text.length;
    if (++this.units > IMPORT_MAX_BLOCKS || this.chars > IMPORT_TEXT_MAX_CHARS) throw importLimit();
  }

  paragraph(text: string, location: ImportLocation = {}, headingLevel?: number, list?: ImportListMarker) {
    if (text.includes('\0')) throw corruptDocument();
    if (!text.trim()) return;
    this.count(text);
    this.document.blocks.push({
      kind: 'paragraph', text: text.trim(), index: this.document.blocks.length,
      location: { ...location, paragraph: ++this.paragraphs }, headingLevel, list,
    });
  }

  table(rows: ImportTableRow[], location: ImportLocation = {}) {
    this.count('');
    for (const row of rows) {
      if (!row.cells.length) this.count('');
      for (const item of row.cells) this.count(item.text);
    }
    this.document.blocks.push({
      kind: 'table', rows, index: this.document.blocks.length,
      location: { table: ++this.tables, ...location },
    });
  }

  skipSheet(name: string, table: number) {
    (this.document.warnings ??= []).push({
      code: 'hidden_sheet', message: 'Lembar tersembunyi tidak diimpor. Tampilkan lembar itu jika ingin mengimpornya.',
      excerpt: name.slice(0, 180), location: { table },
    });
  }

  finish(): DecodedInstrument {
    if (!this.document.template && !this.document.warnings?.length && !this.document.blocks.some((block) =>
      block.kind === 'paragraph' ? block.text : block.rows.some((row) => row.cells.some((item) => item.text)))) {
      throw new ImportInputError(422, 'no_readable_text', 'Berkas tidak berisi teks yang bisa dibaca. Unggah dokumen berisi teks.');
    }
    return this.document;
  }
}
