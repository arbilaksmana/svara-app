import { cell, corruptDocument, DocumentBlocks, MAX_COLUMNS } from './document-blocks.ts';
import { IMPORT_MAX_BLOCKS, ImportInputError, importLimit } from './types.ts';

function records(source: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let state: 'plain' | 'quoted' | 'closed' = 'plain';
  let cells = 0;
  const endField = () => {
    if (++cells > IMPORT_MAX_BLOCKS || row.length >= MAX_COLUMNS) throw importLimit();
    row.push(field);
    field = '';
    state = 'plain';
  };
  const endRow = () => { endField(); rows.push(row); row = []; };
  for (let i = 0; i < source.length; i++) {
    const value = source[i];
    if (state === 'quoted') {
      if (value !== '"') field += value;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else state = 'closed';
    } else if (value === delimiter) endField();
    else if (value === '\r' || value === '\n') {
      if (value === '\r' && source[i + 1] === '\n') i++;
      endRow();
    } else if (state === 'closed') {
      if (value !== ' ') throw corruptDocument();
    } else if (value === '"' && !field) state = 'quoted';
    else if (value === '"') throw corruptDocument();
    else field += value;
  }
  if (state === 'quoted') throw corruptDocument();
  if (field || row.length || state === 'closed') endRow();
  return rows;
}

export function decodeCsv(source: string) {
  let best: { rows: string[][]; multi: number; typical: number } | undefined;
  let exceeded: ImportInputError | undefined;
  for (const delimiter of [',', ';', '\t']) {
    let rows: string[][];
    try {
      rows = records(source, delimiter);
    } catch (error) {
      if (error instanceof ImportInputError && error.code === 'input_too_large') exceeded = error;
      continue;
    }
    const counts = new Map<number, number>();
    let multi = 0;
    for (const row of rows) {
      if (row.length < 2) continue;
      multi++;
      counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
    }
    const typical = Math.max(0, ...counts.values());
    if (multi && (!best || typical > best.typical || typical === best.typical && multi > best.multi)) {
      best = { rows, multi, typical };
    }
  }
  if (!best) {
    if (exceeded) throw exceeded;
    throw new ImportInputError(422, 'corrupt_file', 'Kolom CSV tidak terbaca. Simpan sebagai CSV UTF-8 dengan pemisah koma, titik koma, atau tab.');
  }
  const output = new DocumentBlocks();
  output.table(best.rows.map((row, index) => ({
    index: index + 1,
    cells: row.map((value, col) => cell(value.replace(/\r\n?/gu, '\n'), col)),
  })));
  return output.finish();
}
