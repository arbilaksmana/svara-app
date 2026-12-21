import { IMPORT_MAX_OPTIONS, isImportQuestionNoteCode, type ImportProposal, type ImportProposalQuestion } from '../../server/import-instrument/types';
import type { PendingImportItem } from '../../server/import-review-model';
import type { SurveyScope } from '../lib/api';
import { hasDocumentImportNotes, importQuestionNoteKey, importReviewInput } from '../lib/import-review';
import { ROUTES } from '../lib/routes';
import { createImportedDraft } from '../lib/store';
import { SURVEY_FIELD_LIMIT as LIMIT } from '../lib/survey-field-limits';

function isReady(question: ImportProposalQuestion): boolean {
  const { type, label, section, hint, options } = question;
  if (!type || !label.trim() || label.length > LIMIT.questionLabel || section.length > LIMIT.section || hint.length > LIMIT.hint) return false;
  if (type === 'short_text') return options.length === 0;
  if (options.length < 2 || options.length > IMPORT_MAX_OPTIONS) return false;

  const labels = new Set<string>();
  const scores = new Set<number>();
  for (const option of options) {
    const normalized = option.label.trim().toLocaleLowerCase('id');
    if ((!normalized && type !== 'likert') || option.label.length > LIMIT.optionLabel || labels.has(normalized)) return false;
    if (normalized) labels.add(normalized);
    if (option.value === null) {
      if (type === 'likert') return false;
    } else {
      if (!Number.isFinite(option.value) || scores.has(option.value)) return false;
      scores.add(option.value);
    }
  }
  return true;
}

export function prepareImportedDraft(proposal: ImportProposal): { draft: ImportProposal; pending: PendingImportItem[] } {
  const draft: ImportProposal = { ...proposal, questions: [], unmappedBlocks: [] };
  const pending: PendingImportItem[] = [];
  const metadata = [
    ['title', 'Judul survei', LIMIT.title, 'Survei baru'],
    ['purpose', 'Tujuan survei', LIMIT.purpose, ''],
    ['object_label', 'Objek survei', LIMIT.objectLabel, ''],
    ['instructions', 'Petunjuk pengisian', LIMIT.instructions, ''],
  ] as const;
  for (const [field, label, limit, fallback] of metadata) {
    const value = proposal[field].trim();
    if (value.length > limit) {
      pending.push({ key: field, text: value, reason: `${label} melebihi batas karakter. Persingkat sebelum menambahkannya.`, source: {} });
    }
    draft[field] = value.length > limit ? fallback : value || fallback;
  }

  const suggestedScores = new Set(proposal.warnings.filter(({ code }) => code === 'scores_suggested').map(({ questionKey }) => questionKey));
  for (const question of proposal.questions) {
    const hasSuggestedScores = suggestedScores.has(question.key);
    if (isReady(question)) {
      draft.questions.push(question);
    } else {
      pending.push({
        key: question.key,
        text: question.label,
        options: question.options.map(({ label, value }) => ({ label, value: hasSuggestedScores ? null : value })),
        source: question.source,
        reason: hasSuggestedScores ? 'Skor tidak tercetak di sumber. Tentukan skornya sebelum menambahkan pertanyaan.'
          : 'Tipe, teks, atau pilihan belum bisa diimpor. Cocokkan dengan sumber sebelum menambahkan pertanyaan.',
      });
    }
  }
  const importedKeys = new Set(draft.questions.map(({ key }) => key));
  const attachedNotes = new Set(proposal.warnings.flatMap(({ questionKey, code }) =>
    questionKey && importedKeys.has(questionKey) && isImportQuestionNoteCode(code) ? [importQuestionNoteKey(questionKey, code)] : []));
  for (const block of proposal.unmappedBlocks) {
    const { noteCode, questionKey, instructionCandidate, choiceRange } = block;
    if (noteCode && questionKey && attachedNotes.has(importQuestionNoteKey(questionKey, noteCode))) {
      // Keep the source excerpt with its question rather than in the document's pending list.
      draft.unmappedBlocks.push(block);
      continue;
    }
    pending.push({
      key: block.id, text: block.text, reason: block.reason, source: block.location,
      ...(noteCode && { noteCode }), ...(instructionCandidate && { instructionCandidate }), ...(choiceRange && { choiceRange }),
    });
  }
  return { draft, pending };
}

export type ImportedDraftNavigation = {
  router: { push: (href: string) => void };
  link: (href: string) => string;
  onCreated: (pendingCount: number, hasNotes: boolean) => void;
};

export async function createAndOpenImportedDraft(proposal: ImportProposal, scope: SurveyScope, navigation: ImportedDraftNavigation) {
  const { draft, pending } = prepareImportedDraft(proposal);
  const review = importReviewInput(draft, pending);
  const detail = await createImportedDraft(scope, draft, review);
  navigation.onCreated(review.pending.length, hasDocumentImportNotes(review) || review.questions.some(({ notes, needsScoreCheck }) => notes.length || needsScoreCheck));
  navigation.router.push(navigation.link(ROUTES.creatorSusun(detail.survey.id)));
}
