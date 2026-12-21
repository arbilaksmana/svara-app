import { useCallback, useEffect, useRef, useState } from 'react';
import { IMPORT_REVIEW_LIMIT as LIMIT, type ImportQuestionNote, type ImportReview, type ImportReviewInput, type PendingImportItem } from '../../server/import-review-model';
import { IMPORT_MAX_OPTIONS, isImportQuestionNoteCode, type ImportLocation, type ImportProposal, type ImportQuestionNoteCode } from '../../server/import-instrument/types';
import { SURVEY_FIELD_LIMIT } from './survey-field-limits';
import { getSurveyImportReview } from './api';
import { escapeHtml, richTextPlainText } from './rich-text';

export function importQuestionNoteKey(questionKey: string, code: ImportQuestionNoteCode): string {
  return `${questionKey}:${code}`;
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

export function hasDocumentImportNotes(review: Pick<ImportReview, 'pending' | 'documentNotes' | 'omittedCount' | 'truncatedCount'>): boolean {
  return !!(review.pending.length || review.documentNotes.length || review.omittedCount || review.truncatedCount);
}

export const MISSING_IMPORT_TITLE_NOTE = 'Judul tidak dikenali. Ganti judul sementara "Survei baru" sebelum menerbitkan survei.';
export const IMPORT_IDENTITY_NOTE = 'Sumber memuat bagian identitas. Periksa data yang akan diminta dari responden.';

export function appendImportedInstructions(currentHtml: string, sourceText: string): string | null {
  const current = richTextPlainText(currentHtml);
  const source = sourceText.replace(/\r\n?/gu, '\n').trim();
  const paragraph = `<p>${escapeHtml(source).replaceAll('\n', '<br>')}</p>`;
  if (!source || `\n${current}\n`.includes(`\n${richTextPlainText(paragraph)}\n`)) return currentHtml;
  if (current.length + source.length + (current ? 1 : 0) > SURVEY_FIELD_LIMIT.instructions) return null;
  if (!current) return paragraph;
  // Older imports may store escaped text without a paragraph wrapper.
  const separator = /(?:<\/(?:p|ol|ul)>|<br\s*\/?>)\s*$/iu.test(currentHtml) ? '' : '<br>';
  return `${currentHtml}${separator}${paragraph}`;
}

function boundedText(value: string, limit: number): string {
  const text = value.replace(/[\0\p{Surrogate}]/gu, '\uFFFD');
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1).replace(/\p{Surrogate}$/u, '')}\u2026`;
}

function* excerptChunks(value: string) {
  let text = value.replace(/[\0\p{Surrogate}]/gu, '\uFFFD');
  while (text.length > LIMIT.excerpt) {
    const lineEnd = text.lastIndexOf('\n', LIMIT.excerpt - 1) + 1;
    const end = lineEnd > LIMIT.excerpt / 2 ? lineEnd : LIMIT.excerpt;
    const chunk = text.slice(0, end).replace(/\p{Surrogate}$/u, '');
    yield chunk;
    text = text.slice(chunk.length);
  }
  yield text;
}

export function importReviewInput(proposal: ImportProposal, pending: PendingImportItem[]): ImportReviewInput {
  const documentNotes = new Set<string>();
  const questionNotes = new Map<string, Map<string, ImportQuestionNote>>();
  const extraCells = new Map(proposal.unmappedBlocks.flatMap(({ noteCode, questionKey, text }) =>
    noteCode === 'question_extra_cells' && questionKey ? [[importQuestionNoteKey(questionKey, noteCode), text] as const] : []));
  const scoreChecks = new Set<string>();
  for (const warning of proposal.warnings) {
    if (warning.code === 'title_missing') {
      continue;
    } else if (warning.code === 'identity_not_imported') {
      documentNotes.add(IMPORT_IDENTITY_NOTE);
    } else if (warning.questionKey) {
      if (warning.code === 'scores_suggested') {
        scoreChecks.add(warning.questionKey);
        continue;
      }
      const notes = questionNotes.get(warning.questionKey) ?? new Map<string, ImportQuestionNote>();
      if (isImportQuestionNoteCode(warning.code)) {
        const key = importQuestionNoteKey(warning.questionKey, warning.code);
        const excerpt = extraCells.get(key);
        notes.set(key, { noteCode: warning.code, message: warning.message, ...(excerpt !== undefined && { excerpt }) });
      } else {
        const message = warning.code === 'choice_semantics_mismatch'
          ? 'Pertanyaan dari sumber meminta persetujuan, tetapi pilihan jawabannya menunjukkan frekuensi. Sesuaikan pertanyaan atau pilihannya.'
          : warning.message;
        notes.set(message, message);
      }
      questionNotes.set(warning.questionKey, notes);
    } else if (warning.code !== 'field_too_long' && warning.code !== 'unclassified_block' && warning.code !== 'instruction_scale_conflict') {
      const location = importSourceLabel(warning.location);
      documentNotes.add(location ? `${warning.message} (${location})` : warning.message);
    }
  }
  const result: ImportReviewInput = {
    questions: proposal.questions.map(({ source, key, type }) => ({ source, needsScoreCheck: type === 'likert' && scoreChecks.has(key), notes: [] })),
    documentNotes: [], pending: [], omittedCount: 0,
  };
  const encoder = new TextEncoder();
  let remaining = LIMIT.bytes - encoder.encode(JSON.stringify(result)).length - 48;
  // Reserve space for every score flag first. Charge each appended entry plus its array separator.
  function append<T>(items: T[], item: T, max: number, truncated = false) {
    const length = encoder.encode(JSON.stringify(item)).length + 1;
    if (items.length >= max || length > remaining) {
      result.omittedCount = (result.omittedCount ?? 0) + 1;
      return;
    }
    items.push(item);
    remaining -= length;
    if (truncated) result.truncatedCount = (result.truncatedCount ?? 0) + 1;
  }
  if (proposal.warnings.some(({ code }) => code === 'title_missing')) {
    append(result.documentNotes, MISSING_IMPORT_TITLE_NOTE, LIMIT.documentNotes);
  }
  proposal.questions.forEach(({ key }, index) => {
    for (const note of questionNotes.get(key)?.values() ?? []) {
      if (typeof note === 'string') {
        append(result.questions[index].notes, boundedText(note, LIMIT.note), LIMIT.notesPerQuestion, note.length > LIMIT.note);
      } else {
        const { message, excerpt, noteCode } = note;
        append(result.questions[index].notes, {
          noteCode, message: boundedText(message, LIMIT.note),
          ...(excerpt !== undefined && { excerpt: boundedText(excerpt, LIMIT.excerpt) }),
        }, LIMIT.notesPerQuestion, message.length > LIMIT.note || (excerpt?.length ?? 0) > LIMIT.excerpt);
      }
    }
  });
  for (const note of documentNotes) append(result.documentNotes, boundedText(note, LIMIT.note), LIMIT.documentNotes, note.length > LIMIT.note);
  for (const item of pending) {
    const truncated = item.reason.length > LIMIT.note
      || (item.options?.length ?? 0) > IMPORT_MAX_OPTIONS
      || !!item.options?.some(({ label }) => label.length > SURVEY_FIELD_LIMIT.optionLabel);
    const reason = boundedText(item.reason, LIMIT.note);
    const options = item.options?.slice(0, IMPORT_MAX_OPTIONS)
      .map(({ label, value }) => ({ label: boundedText(label, SURVEY_FIELD_LIMIT.optionLabel), value }));
    let part = 0;
    for (const text of excerptChunks(item.text)) {
      part++;
      const continuation = part > 1;
      append(result.pending, {
        key: continuation ? `${item.key}:${part}` : item.key,
        text, source: item.source, reason, ...(item.noteCode && { noteCode: item.noteCode }),
        ...(item.instructionCandidate && !item.choiceRange && !truncated && item.text.length <= LIMIT.excerpt && { instructionCandidate: true as const }),
        ...(item.choiceRange && { choiceRange: item.choiceRange }),
        ...(continuation ? { continuation: true } : { options, ...(truncated && { truncated: true }) }),
      }, LIMIT.pending, truncated && !continuation);
    }
  }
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
