import type { ImportLocation, ImportProposalOption, ImportQuestionNoteCode } from './import-instrument/types.ts';
import type { ScaleRange } from './import-instrument/instructions.ts';

export const IMPORT_REVIEW_LIMIT = {
  bytes: 128_000, excerpt: 4000, note: 500, documentNotes: 200, notesPerQuestion: 6, pending: 500,
};

export interface PendingImportItem {
  key: string;
  text: string;
  reason: string;
  source: ImportLocation;
  noteCode?: ImportQuestionNoteCode;
  options?: ImportProposalOption[];
  continuation?: true;
  truncated?: true;
  instructionCandidate?: true;
  choiceRange?: ScaleRange;
}

export type ImportQuestionNote = string | {
  noteCode: ImportQuestionNoteCode;
  message: string;
  excerpt?: string;
};

export interface ImportQuestionReview {
  source: ImportLocation;
  notes: ImportQuestionNote[];
  needsScoreCheck: boolean;
}

interface ImportDocumentReview {
  documentNotes: string[];
  pending: PendingImportItem[];
  omittedCount?: number;
  truncatedCount?: number;
}

export interface ImportReviewInput extends ImportDocumentReview {
  questions: ImportQuestionReview[];
}

export interface StoredImportReview extends ImportDocumentReview {
  questions: Record<string, ImportQuestionReview>;
}

export interface ImportReview extends StoredImportReview {
  versionId: string;
}

export type ImportReviewAction =
  | { action: 'dismiss_document'; versionId: string }
  | { action: 'check_score' | 'dismiss_question'; versionId: string; questionCode: string };
