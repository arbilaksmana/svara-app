import { useCallback, useEffect, useRef, useState } from 'react';
import { IMPORT_REVIEW_LIMIT as LIMIT, type ImportReview, type ImportReviewInput, type PendingImportItem } from '../../server/import-review-model';
import type { ImportLocation, ImportProposal } from '../../server/import-instrument/types';
import { SURVEY_FIELD_LIMIT } from './survey-field-limits';
import { getSurveyImportReview } from './api';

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

function boundedText(value: string, limit: number): string {
  const text = value.replace(/[\0\p{Surrogate}]/gu, '\uFFFD');
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1).replace(/\p{Surrogate}$/u, '')}\u2026`;
}

export function importReviewInput(proposal: ImportProposal, pending: PendingImportItem[]): ImportReviewInput {
  const documentNotes = new Set<string>();
  const questionNotes = new Map<string, Set<string>>();
  const scoreChecks = new Set<string>();
  for (const warning of proposal.warnings) {
    if (warning.code === 'identity_not_imported') {
      documentNotes.add('Identitas responden tidak ikut diimpor. Atur isian identitas responden di editor jika diperlukan.');
    } else if (warning.questionKey) {
      if (warning.code === 'scores_suggested') {
        scoreChecks.add(warning.questionKey);
        continue;
      }
      const notes = questionNotes.get(warning.questionKey) ?? new Set<string>();
      notes.add(warning.code === 'choice_semantics_mismatch'
        ? 'Pertanyaan dari sumber meminta persetujuan, tetapi pilihan jawabannya menunjukkan frekuensi. Sesuaikan pertanyaan atau pilihannya.'
        : warning.message);
      questionNotes.set(warning.questionKey, notes);
    } else if (warning.code !== 'title_missing' && warning.code !== 'field_too_long' && warning.code !== 'unclassified_block') {
      const location = importSourceLabel(warning.location);
      documentNotes.add(location ? `${warning.message} (${location})` : warning.message);
    }
  }
  const result: ImportReviewInput = {
    questions: proposal.questions.map(({ source, key, type }) => ({ source, needsScoreCheck: type === 'likert' && scoreChecks.has(key), notes: [] })),
    documentNotes: [], pending: [], omittedCount: 0,
  };
  const encoder = new TextEncoder();
  let remaining = LIMIT.bytes - encoder.encode(JSON.stringify(result)).length - 16;
  // Reserve space for every score flag first. Charge each appended entry plus its array separator.
  function append<T>(items: T[], item: T, max: number) {
    const length = encoder.encode(JSON.stringify(item)).length + 1;
    if (items.length >= max || length > remaining) {
      result.omittedCount = (result.omittedCount ?? 0) + 1;
      return;
    }
    items.push(item);
    remaining -= length;
  }
  proposal.questions.forEach(({ key }, index) => {
    for (const note of questionNotes.get(key) ?? []) append(result.questions[index].notes, boundedText(note, LIMIT.note), LIMIT.notesPerQuestion);
  });
  for (const note of documentNotes) append(result.documentNotes, boundedText(note, LIMIT.note), LIMIT.documentNotes);
  for (const item of pending) append(result.pending, {
    ...item,
    text: boundedText(item.text, LIMIT.excerpt),
    reason: boundedText(item.reason, LIMIT.note),
    options: item.options?.map(({ label, value }) => ({ label: boundedText(label, SURVEY_FIELD_LIMIT.optionLabel), value })),
  }, LIMIT.pending);
  return result;
}

export function useImportReview(id: string, enabled: boolean) {
  const [state, setState] = useState<{ id: string; review: ImportReview | null; failed: boolean } | null>(null);
  const sequence = useRef(0);
  const invalidate = useCallback(() => { sequence.current++; }, []);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    const request = ++sequence.current;
    try {
      const review = await getSurveyImportReview(id);
      if (request === sequence.current) setState({ id, review, failed: false });
    } catch {
      if (request === sequence.current) setState({ id, review: null, failed: true });
    }
  }, [enabled, id]);
  useEffect(() => {
    void refresh();
    return invalidate;
  }, [invalidate, refresh]);
  const current = enabled && state?.id === id ? state : null;
  return { review: current?.review ?? null, failed: current?.failed ?? false, refresh };
}
