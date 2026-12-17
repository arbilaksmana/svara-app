import type { ImportProposal, ImportProposalQuestion, ImportUnmappedBlock } from '../../server/import-instrument/types';
import { SURVEY_FIELD_LIMIT as LIMIT } from '../lib/survey-field-limits';

export const MAX_IMPORT_QUESTIONS = 300;
export const MAX_IMPORT_OPTIONS = 50;

export const IMPORT_TYPE_LABELS = {
  likert: 'Skala (Likert)',
  single_choice: 'Pilihan tunggal',
  short_text: 'Jawaban singkat',
} as const;

export type ReviewOption = { key: string; label: string; score: string };
export type ReviewQuestion = Omit<ImportProposalQuestion, 'options'> & {
  options: ReviewOption[];
  skipped: boolean;
  blockId?: string;
};
export type ReviewMetadata = Pick<ImportProposal, 'title' | 'purpose' | 'instructions' | 'object_label'>;

export function reviewQuestion(question: ImportProposalQuestion): ReviewQuestion {
  return {
    ...question,
    skipped: false,
    options: question.options.map(({ label, value }, index) => ({
      key: `source-${index}`, label, score: value === null ? '' : String(value),
    })),
  };
}

export function newReviewQuestion(key: string, block?: ImportUnmappedBlock): ReviewQuestion {
  return {
    key, type: null, label: block?.text ?? '', hint: '', section: '', required: false,
    source: block?.location ?? {}, options: [], skipped: false, blockId: block?.id,
  };
}

export type ReviewIssue = { field: string; message: string; questionKey?: string };

function textIssue(value: string, limit: number, required?: string): string | undefined {
  const text = value.trim();
  if (!text) return required;
  if (text.length > limit) return `Persingkat menjadi maksimal ${limit} karakter.`;
}

function readScore(raw: string): number | null {
  const score = raw.trim().replace(',', '.');
  if (!score) return null;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(score)) return Number.NaN;
  return Number(score);
}

function checkQuestion(question: ReviewQuestion, issues: ReviewIssue[]): ImportProposalQuestion {
  const { key, type, label, section, hint, required, source } = question;
  const add = (field: string, message?: string) => {
    if (message) issues.push({ field: `${key}-${field}`, message, questionKey: key });
  };
  add('label', textIssue(label, LIMIT.questionLabel, 'Isi teks pertanyaan.'));
  add('section', textIssue(section, LIMIT.section));
  if (!type) add('type', 'Pilih tipe yang sesuai dengan sumber atau lewati pertanyaan ini.');
  add('hint', textIssue(hint, LIMIT.hint));
  if (type === 'short_text' && question.options.length) {
    add('clear-options', 'Hapus pilihan lama untuk memakai jawaban singkat, atau pilih tipe yang memakai pilihan.');
  }
  if (type === 'likert' || type === 'single_choice') {
    if (question.options.length < 2) add('add-option', 'Tambahkan minimal dua pilihan jawaban.');
    if (question.options.length > MAX_IMPORT_OPTIONS) {
      add(`option-${question.options[MAX_IMPORT_OPTIONS].key}-label`, `Sisakan maksimal ${MAX_IMPORT_OPTIONS} pilihan.`);
    }
  }

  const seenLabels = new Set<string>();
  const seenScores = new Set<number>();
  const options = type === 'short_text' ? [] : question.options.map((option) => {
    const field = `option-${option.key}`;
    const label = option.label.trim();
    const normalized = label.toLocaleLowerCase('id');
    add(`${field}-label`, textIssue(label, LIMIT.optionLabel, 'Isi label pilihan.') ??
      (seenLabels.has(normalized) ? 'Gunakan label yang berbeda dari pilihan lain.' : undefined));
    if (normalized) seenLabels.add(normalized);
    const value = readScore(option.score);
    if (value === null) {
      if (type === 'likert') add(`${field}-score`, 'Isi skor untuk setiap pilihan skala.');
    } else if (!Number.isFinite(value)) {
      add(`${field}-score`, 'Masukkan skor berupa angka, misalnya 0 atau 1,5.');
    } else if (seenScores.has(value)) {
      add(`${field}-score`, 'Gunakan skor yang berbeda dari pilihan lain.');
    } else {
      seenScores.add(value);
    }
    return { label, value };
  });
  return { key, type, label: label.trim(), section: section.trim(), hint: hint.trim(), required, source, options };
}

export function prepareReview(
  original: ImportProposal, metadata: ReviewMetadata, questions: ReviewQuestion[], leaveUnmapped: boolean,
): { proposal: ImportProposal; issues?: never } | { issues: ReviewIssue[]; proposal?: never } {
  const issues: ReviewIssue[] = [];
  const check = (field: keyof ReviewMetadata, limit: number, required?: string) => {
    const message = textIssue(metadata[field], limit, required);
    if (message) issues.push({ field, message });
  };
  check('title', LIMIT.title, 'Isi judul survei.');
  check('purpose', LIMIT.purpose);
  check('instructions', LIMIT.instructions);
  check('object_label', LIMIT.objectLabel);
  const included = questions.filter(({ skipped }) => !skipped);
  const reviewed = included.map((question) => checkQuestion(question, issues));
  if (!reviewed.length) issues.push({ field: 'add-question', message: 'Tambahkan atau sertakan minimal satu pertanyaan.' });
  if (reviewed.length > MAX_IMPORT_QUESTIONS) {
    const key = reviewed[MAX_IMPORT_QUESTIONS].key;
    issues.push({ field: `${key}-skip`, questionKey: key, message: `Sisakan maksimal ${MAX_IMPORT_QUESTIONS} pertanyaan.` });
  }
  const usedBlocks = new Set(included.flatMap(({ blockId }) => blockId ? [blockId] : []));
  if (!leaveUnmapped && original.unmappedBlocks.some(({ id }) => !usedBlocks.has(id))) {
    issues.push({ field: 'leave-unmapped', message: 'Tambahkan teks yang masih diperlukan atau pilih untuk meninggalkan sisanya.' });
  }
  if (issues.length) return { issues };
  return { proposal: {
    ...original, ...metadata, title: metadata.title.trim(), purpose: metadata.purpose.trim(),
    instructions: metadata.instructions.trim(), object_label: metadata.object_label.trim(), questions: reviewed,
  } };
}
