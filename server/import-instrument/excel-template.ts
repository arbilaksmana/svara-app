import { SURVEY_FIELD_LIMIT } from '../survey-field-limits.ts';
import type { DecodedInstrument, ImportQuestionType, ImportTableRow } from './types.ts';
import { IMPORT_MAX_OPTIONS, IMPORT_MAX_QUESTIONS, excerptOf, importLimit } from './types.ts';

export const EXCEL_IMPORT_HEADERS = ['Bagian', 'Pertanyaan', 'Tipe', 'Pilihan', 'Skor', 'Wajib'];
export const EXCEL_IMPORT_SHEET = 'Instrumen';
export const EXCEL_GUIDE_SHEET = 'Petunjuk';
export const EXCEL_SURVEY_SHEET = 'Survei';
export const EXCEL_SURVEY_TITLE = 'Judul survei';
const typeNames: ReadonlyMap<string, ImportQuestionType> = new Map([
  ['isian singkat', 'short_text'], ['pilihan tunggal', 'single_choice'], ['skala', 'likert'],
]);

export function hasExcelImportHeader(rows: ImportTableRow[]): boolean {
  const first = rows[0]?.cells.filter(({ text }) => text) ?? [];
  return first.length === EXCEL_IMPORT_HEADERS.length &&
    first.every(({ text, column, colSpan, rowSpan }, index) =>
      column === index && text === EXCEL_IMPORT_HEADERS[index] && colSpan === 1 && rowSpan === 1);
}

function score(value: string): number {
  return /^[+-]?\d+(?:[.,]\d+)?$/u.test(value) ? Number(value.replace(',', '.')) : Number.NaN;
}

type TemplateSheet = { rows: ImportTableRow[]; sheet: number };

export function unmappedExcelRow(row: ImportTableRow, sheet: number, reason: string) {
  return { text: row.cells.map(({ text }) => text).filter(Boolean).join(' | '), location: { table: sheet, row: row.index }, reason };
}

export function readExcelTemplate(document: DecodedInstrument, tables: TemplateSheet[], survey?: TemplateSheet) {
  const titleRow = survey?.rows.find(({ cells }) => cells.some(({ column, text }) => column === 0 && text === EXCEL_SURVEY_TITLE));
  const title = titleRow?.cells.find(({ column }) => column === 1)?.text || 'Instrumen impor';
  const result: NonNullable<DecodedInstrument['template']> = { title, questions: [], unmappedRows: [] };
  document.template = result;
  if (survey && titleRow && title.length > SURVEY_FIELD_LIMIT.title) {
    (document.warnings ??= []).push({
      code: 'field_too_long', message: 'Judul maksimal 200 karakter. Persingkat sebelum membuat draf.',
      excerpt: excerptOf(title), location: { table: survey.sheet, row: titleRow.index },
    });
  }
  for (const { rows, sheet } of tables) {
    for (const row of rows.slice(1)) {
      if (!row.cells.some(({ text }) => text)) continue;
      const [section, label, typeName, choices, scores, required] = EXCEL_IMPORT_HEADERS.map((_, index) =>
        row.cells.find((cell) => cell.column === index)?.text ?? '');
      const location = { table: sheet, row: row.index };
      const invalid = (message: string) => {
        const reason = `Baris ${row.index} dilewati. ${message}`;
        result.unmappedRows.push(unmappedExcelRow(row, sheet, reason));
        (document.warnings ??= []).push({
          code: 'invalid_template_row', message: reason, excerpt: excerptOf(label), location,
        });
      };
      const type = typeNames.get(typeName.toLowerCase());
      const requiredFlag = required.toLowerCase();
      const labels = choices ? choices.split(';').map((part) => part.trim()) : [];
      const values = scores ? scores.split(';').map((part) => score(part.trim())) : [];
      if (row.cells.some((cell) => cell.text &&
        (cell.column >= EXCEL_IMPORT_HEADERS.length || cell.colSpan !== 1 || cell.rowSpan !== 1))) {
        invalid('Gunakan enam kolom template tanpa menggabungkan sel.');
      } else if (!label || label.length > SURVEY_FIELD_LIMIT.questionLabel || section.length > SURVEY_FIELD_LIMIT.section) {
        invalid('Isi Pertanyaan (maksimal 1.000 karakter) dan batasi Bagian hingga 200 karakter.');
      } else if (!type || requiredFlag !== 'ya' && requiredFlag !== 'tidak') {
        invalid('Isi Tipe dengan isian singkat, pilihan tunggal, atau skala, dan isi Wajib dengan ya atau tidak.');
      } else if (type === 'short_text' && (choices || scores)) {
        invalid('Kosongkan Pilihan dan Skor untuk isian singkat.');
      } else if (type !== 'short_text' && (labels.length < 2 || labels.length > IMPORT_MAX_OPTIONS ||
        labels.some((label) => !label || label.length > SURVEY_FIELD_LIMIT.optionLabel) ||
        new Set(labels.map((label) => label.toLocaleLowerCase('id'))).size !== labels.length)) {
        invalid('Isi 2 sampai 50 pilihan berbeda, masing-masing maksimal 300 karakter. Pisahkan dengan titik koma.');
      } else if (type === 'likert' && (!scores || new Set(values).size !== values.length) ||
        scores && (values.length !== labels.length || values.some((value) => !Number.isFinite(value)))) {
        invalid('Isi satu angka untuk setiap pilihan sesuai urutannya. Untuk skala, setiap skor harus berbeda.');
      } else {
        if (result.questions.length >= IMPORT_MAX_QUESTIONS) throw importLimit();
        result.questions.push({
          key: `q${result.questions.length + 1}`, section, label, type, required: requiredFlag === 'ya',
          options: labels.map((label, i) => ({ label, value: values[i] ?? null })), hint: '', source: location,
        });
      }
    }
  }
  return result;
}
