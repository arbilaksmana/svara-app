import type { ScaleRange } from './instructions.ts';

export type ImportSourceKind = 'docx' | 'pdf' | 'text' | 'xlsx' | 'ods' | 'csv' | 'odt' | 'pptx' | 'rtf' | 'html' | 'md';
export type ImportUploadKind = ImportSourceKind | 'doc' | 'xls' | 'ppt';

export type ImportErrorCode =
  | 'unsupported_file'
  | 'legacy_office_format'
  | 'format_mismatch'
  | 'unsafe_document'
  | 'encrypted_pdf'
  | 'encrypted_docx'
  | 'corrupt_file'
  | 'no_readable_text'
  | 'input_too_large'
  | 'invalid_input';

export class ImportInputError extends Error {
  readonly status: number;
  readonly code: ImportErrorCode;
  readonly details?: unknown;

  constructor(status: number, code: ImportErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'ImportInputError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ImportLocation {
  page?: number;
  paragraph?: number;
  table?: number;
  row?: number;
  column?: number;
}

export interface ImportListMarker {
  label: string;
  ordered: boolean;
  level: number;
}

export interface ImportParagraphBlock {
  kind: 'paragraph';
  index: number;
  text: string;
  location: ImportLocation;
  styleName?: string;
  headingLevel?: number;
  bold?: boolean;
  list?: ImportListMarker;
  pdfScale?: ImportProposalOption[];
  pdfScaleLabelsUnresolved?: boolean;
  pdfLayoutUnresolved?: boolean;
  pdfResponseLegend?: ImportProposalOption[];
  pdfScaleInstructions?: true;
  pdfInstructionChoiceRange?: ScaleRange;
}

export interface ImportTableCell {
  text: string;
  column: number;
  colSpan: number;
  rowSpan: number;
  verticalMerge: 'restart' | 'continue' | null;
}

export interface ImportTableRow {
  index: number;
  cells: ImportTableCell[];
  section?: string;
}

export interface ImportTableBlock {
  kind: 'table';
  index: number;
  location: ImportLocation;
  rows: ImportTableRow[];
}

export type ImportBlock = ImportParagraphBlock | ImportTableBlock;

export interface DecodedInstrument {
  blocks: ImportBlock[];
  warnings?: Omit<ImportWarning, 'id'>[];
  template?: { title: string; questions: ImportProposalQuestion[]; unmappedRows: Omit<ImportUnmappedBlock, 'id' | 'kind'>[] };
}

export type ImportQuestionType = 'likert' | 'short_text' | 'single_choice';

export interface ImportProposalOption {
  label: string;
  value: number | null;
}

export interface ImportProposalQuestion {
  key: string;
  type: ImportQuestionType | null;
  required: boolean;
  section: string;
  label: string;
  hint: string;
  options: ImportProposalOption[];
  source: ImportLocation;
}

export type ImportQuestionNoteCode = 'question_direction' | 'question_extra_cells';

export function isImportQuestionNoteCode(value: unknown): value is ImportQuestionNoteCode {
  return value === 'question_direction' || value === 'question_extra_cells';
}

export type ImportWarningCode =
  | 'title_missing'
  | 'questions_missing'
  | 'choice_semantics_mismatch'
  | 'scores_suggested'
  | 'scale_range_expanded'
  | 'scale_endpoint_labels_missing'
  | 'conditional_not_applied'
  | 'unsupported_question_shape'
  | 'ambiguous_choices'
  | ImportQuestionNoteCode
  | 'pdf_layout_review'
  | 'identity_not_imported'
  | 'instruction_scale_conflict'
  | 'unclassified_block'
  | 'field_too_long'
  | 'pdf_table_approximated'
  | 'pdf_scale_labels_unresolved'
  | 'hidden_sheet'
  | 'invalid_template_row'
  | 'blank_pdf_page';

export interface ImportWarning {
  id: string;
  code: ImportWarningCode;
  message: string;
  excerpt: string;
  location: ImportLocation;
  questionKey?: string;
  direction?: { heading: string; sign: string };
}

export interface ImportUnmappedBlock {
  id: string;
  kind: 'paragraph' | 'table';
  text: string;
  location: ImportLocation;
  reason: string;
  noteCode?: ImportQuestionNoteCode;
  questionKey?: string;
  instructionCandidate?: true;
  choiceRange?: ScaleRange;
}

export interface ImportProposal {
  title: string;
  purpose: string;
  object_label: string;
  instructions: string;
  identityName?: 'optional' | 'required';
  questions: ImportProposalQuestion[];
  warnings: ImportWarning[];
  unmappedBlocks: ImportUnmappedBlock[];
  source: {
    kind: ImportSourceKind;
    blockCount: number;
  };
}

export const IMPORT_FILE_MAX_BYTES = 5_000_000;
export const IMPORT_TEXT_MAX_CHARS = 200_000;
export const IMPORT_MAX_BLOCKS = 3000;
export const IMPORT_MAX_QUESTIONS = 300;
export const IMPORT_MAX_OPTIONS = 50;
export const IMPORT_DOCX_XML_MAX_BYTES = 4_000_000;
export const IMPORT_DOCX_EXPANDED_MAX_BYTES = 6_000_000;
export const IMPORT_PDF_MAX_PAGES = 80;
export const IMPORT_PDF_MAX_ITEMS = 30_000;

export function importLimit(message = 'Isi instrumen melampaui batas pengolahan. Bagi instrumen menjadi bagian yang lebih kecil.'): ImportInputError {
  return new ImportInputError(413, 'input_too_large', message);
}

export function excerptOf(text: string, max = 180): string {
  const compact = text.replace(/\s+/gu, ' ').trim();
  return compact.length > max ? `${compact.slice(0, max - 1)}…` : compact;
}
