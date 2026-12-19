import { useSyncExternalStore } from 'react';
import type { ImportLocation, ImportProposal, ImportProposalOption } from '../../server/import-instrument/types';
import type { SurveyDetail } from './api';

export interface PendingImportItem {
  key: string;
  text: string;
  reason: string;
  source: ImportLocation;
  options?: ImportProposalOption[];
}

export interface ImportReview {
  questions: Record<string, { source: ImportLocation; notes: string[] }>;
  documentNotes: string[];
  pendingCount: number;
  pending: PendingImportItem[];
}

type StoredImportReview = Omit<ImportReview, 'pending'> & { version?: 2 };

let latestImport: { surveyId: string; notes: string; pending: PendingImportItem[] } | undefined;

export function isImportDirectionNote(message: string): boolean {
  return /^Kolom arah \(.+\) tidak diterapkan ke skor\./u.test(message);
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

export function importReviewFor(proposal: ImportProposal, detail: SurveyDetail, pendingCount: number): Omit<ImportReview, 'pending'> {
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
    } else if (warning.code !== 'title_missing' && warning.code !== 'field_too_long' && warning.code !== 'unclassified_block') {
      const location = importSourceLabel(warning.location);
      documentNotes.add(location ? `${warning.message} (${location})` : warning.message);
    }
  }
  for (const [index, question] of proposal.questions.entries()) {
    const code = codesByOrder.get(index + 1);
    if (code) questions[code] = { source: question.source, notes: notesByKey.get(question.key) ?? [] };
  }
  return { questions, documentNotes: [...documentNotes], pendingCount };
}

function storageKey(surveyId: string) {
  return `svara-import-review:${surveyId}`;
}

export function rememberImportReview(proposal: ImportProposal, detail: SurveyDetail, pending: PendingImportItem[]) {
  const surveyId = detail.survey.id;
  const notes = JSON.stringify({ version: 2, ...importReviewFor(proposal, detail, pending.length) });
  // Keep unread source content in memory only, not in browser storage or the draft.
  latestImport = { surveyId, notes, pending };
  try {
    sessionStorage.setItem(storageKey(surveyId), notes);
  } catch {
    // Import still succeeds if browser storage is unavailable.
  }
}

const subscribe = () => () => {};
const emptySnapshot = () => '';

export function useImportReview(surveyId: string): ImportReview | null {
  const stored = useSyncExternalStore(subscribe, () => {
    if (latestImport?.surveyId === surveyId) return latestImport.notes;
    try {
      return sessionStorage.getItem(storageKey(surveyId)) ?? '';
    } catch {
      return '';
    }
  }, emptySnapshot);
  try {
    if (!stored) return null;
    const { version, pendingCount = 0, ...notes }: StoredImportReview = JSON.parse(stored);
    // Older notes counted a copy of each imported row with a direction warning as missing content.
    const duplicateRows = version === 2 ? 0 : Object.values(notes.questions)
      .filter(({ notes: questionNotes }) => questionNotes.some(isImportDirectionNote)).length;
    return {
      ...notes, pendingCount: Math.max(0, pendingCount - duplicateRows),
      pending: latestImport?.surveyId === surveyId ? latestImport.pending : [],
    };
  } catch {
    return null;
  }
}
