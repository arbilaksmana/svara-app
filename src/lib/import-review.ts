import { useSyncExternalStore } from 'react';
import type { ImportLocation, ImportProposal } from '../../server/import-instrument/types';
import type { SurveyDetail } from './api';

interface ImportReview {
  questions: Record<string, { source: ImportLocation; notes: string[] }>;
  documentNotes: string[];
}

export function importSourceLabel(source: ImportLocation): string {
  return [
    source.page && `halaman ${source.page}`,
    source.table && `tabel ${source.table}`,
    source.row && `baris ${source.row}`,
    source.column !== undefined && `kolom ${source.column}`,
    source.paragraph && `baris/paragraf ${source.paragraph}`,
  ].filter(Boolean).join(', ');
}

export function importReviewFor(proposal: ImportProposal, detail: SurveyDetail): ImportReview {
  const questions: ImportReview['questions'] = {};
  const documentNotes = new Set<string>();
  const draftId = detail.versions.find((version) => version.status === 'draft')?.id;
  const codesByOrder = new Map(detail.questions
    .filter((question) => question.version_id === draftId)
    .map((question) => [question.order, question.code]));
  const notesByKey = new Map<string, string[]>();
  for (const warning of proposal.warnings) {
    if (warning.code === 'identity_not_imported') {
      documentNotes.add('Identitas responden tidak ikut diimpor. Atur isian identitas responden di editor jika diperlukan.');
    } else if (warning.questionKey) {
      const message = warning.code === 'choice_semantics_mismatch'
        ? 'Pertanyaan dari sumber meminta persetujuan, tetapi pilihan jawabannya menunjukkan frekuensi. Sesuaikan pertanyaan atau pilihannya.'
        : warning.message;
      const notes = notesByKey.get(warning.questionKey) ?? [];
      notes.push(message);
      notesByKey.set(warning.questionKey, notes);
    } else if (warning.code !== 'title_missing' && warning.code !== 'field_too_long') {
      const location = importSourceLabel(warning.location);
      documentNotes.add(location ? `${warning.message} (${location})` : warning.message);
    }
  }
  for (const [index, question] of proposal.questions.entries()) {
    const code = codesByOrder.get(index + 1);
    if (code) questions[code] = { source: question.source, notes: notesByKey.get(question.key) ?? [] };
  }
  return { questions, documentNotes: [...documentNotes] };
}

function storageKey(surveyId: string) {
  return `svara-import-review:${surveyId}`;
}

export function rememberImportReview(proposal: ImportProposal, detail: SurveyDetail) {
  try {
    // Carry source locations and warnings into Susun without storing document excerpts.
    sessionStorage.setItem(storageKey(detail.survey.id), JSON.stringify(importReviewFor(proposal, detail)));
  } catch {
    // Import still succeeds if browser storage is unavailable.
  }
}

const subscribe = () => () => {};
const emptySnapshot = () => '';

export function useImportReview(surveyId: string): ImportReview | null {
  const stored = useSyncExternalStore(subscribe, () => {
    try {
      return sessionStorage.getItem(storageKey(surveyId)) ?? '';
    } catch {
      return '';
    }
  }, emptySnapshot);
  try {
    return stored ? JSON.parse(stored) as ImportReview : null;
  } catch {
    return null;
  }
}
