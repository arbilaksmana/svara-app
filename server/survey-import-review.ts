import { all, get, run } from './db.ts';
import { fail } from './http.ts';
import { IMPORT_REVIEW_LIMIT as LIMIT, type ImportQuestionNote, type ImportQuestionReview, type ImportReview, type ImportReviewAction, type StoredImportReview } from './import-review-model.ts';
import { IMPORT_MAX_OPTIONS, isImportQuestionNoteCode, type ImportLocation } from './import-instrument/types.ts';
import type { ScaleRange } from './import-instrument/instructions.ts';
import { SURVEY_FIELD_LIMIT } from './survey-field-limits.ts';

function invalid(): never {
  fail(422, 'invalid_import_review', 'Catatan impor tidak valid.');
}

function tooLarge(): never {
  fail(413, 'import_review_too_large', 'Catatan impor terlalu panjang. Bagi dokumen menjadi beberapa berkas.');
}

function record(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid();
  return raw as Record<string, unknown>;
}

function list(raw: unknown, max: number): unknown[] {
  if (!Array.isArray(raw)) invalid();
  if (raw.length > max) tooLarge();
  return raw;
}

function text(raw: unknown, max: number): string {
  if (typeof raw !== 'string' || /[\0\p{Surrogate}]/u.test(raw)) invalid();
  if (raw.length > max) tooLarge();
  return raw;
}

function questionNote(raw: unknown): ImportQuestionNote {
  if (typeof raw === 'string') return text(raw, LIMIT.note);
  const { noteCode, message, excerpt } = record(raw);
  if (!isImportQuestionNoteCode(noteCode)) invalid();
  return { noteCode, message: text(message, LIMIT.note), ...(excerpt !== undefined && { excerpt: text(excerpt, LIMIT.excerpt) }) };
}

function source(raw: unknown): ImportLocation {
  const value = record(raw);
  const location: ImportLocation = {};
  for (const key of ['page', 'table', 'row', 'column', 'paragraph'] as const) {
    const number = value[key];
    if (number === undefined) continue;
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0) invalid();
    location[key] = number;
  }
  return location;
}

function scaleRange(raw: unknown): ScaleRange {
  const range = list(raw, 2);
  const [min, max] = range;
  if (range.length !== 2 || typeof min !== 'number' || typeof max !== 'number'
    || !Number.isFinite(min) || !Number.isFinite(max) || min >= max) invalid();
  return [min, max];
}

interface ScoredQuestion {
  code: string;
  type: string;
  options: Array<{ value: number | null }>;
}

export function parseImportReview(raw: unknown, questions: ScoredQuestion[]): StoredImportReview | null {
  if (raw === undefined) return null;
  if (Buffer.byteLength(JSON.stringify(raw)) > LIMIT.bytes) tooLarge();
  const body = record(raw);
  const pending = list(body.pending, LIMIT.pending).map((item) => {
    const value = record(item);
    const { noteCode } = value;
    if (noteCode !== undefined && !isImportQuestionNoteCode(noteCode)) invalid();
    const options = value.options === undefined ? undefined : list(value.options, IMPORT_MAX_OPTIONS).map((entry) => {
      const option = record(entry);
      if (option.value !== null && (typeof option.value !== 'number' || !Number.isFinite(option.value))) invalid();
      return { label: text(option.label, SURVEY_FIELD_LIMIT.optionLabel), value: option.value };
    });
    if ((value.continuation !== undefined && value.continuation !== true) || (value.truncated !== undefined && value.truncated !== true)
      || (value.instructionCandidate !== undefined && (value.instructionCandidate !== true || value.continuation || value.truncated || options || noteCode || value.choiceRange !== undefined))) invalid();
    return {
      key: text(value.key, 80), text: text(value.text, LIMIT.excerpt), reason: text(value.reason, LIMIT.note), source: source(value.source), options,
      ...(noteCode !== undefined && { noteCode }),
      ...(value.continuation === true && { continuation: true as const }),
      ...(value.truncated === true && { truncated: true as const }),
      ...(value.instructionCandidate === true && { instructionCandidate: true as const }),
      ...(value.choiceRange !== undefined && { choiceRange: scaleRange(value.choiceRange) }),
    };
  });
  if (new Set(pending.map(({ key }) => key)).size !== pending.length) invalid();
  const documentNotes = list(body.documentNotes, LIMIT.documentNotes).map((note) => text(note, LIMIT.note));
  const omittedCount = body.omittedCount ?? 0;
  if (typeof omittedCount !== 'number' || !Number.isSafeInteger(omittedCount) || omittedCount < 0 || omittedCount > 10_000) invalid();
  const truncatedCount = body.truncatedCount ?? 0;
  if (typeof truncatedCount !== 'number' || !Number.isSafeInteger(truncatedCount) || truncatedCount < 0 || truncatedCount > 10_000) invalid();
  const questionNotes = list(body.questions, questions.length);
  if (questionNotes.length !== questions.length) invalid();
  return {
    documentNotes, pending, omittedCount, ...(truncatedCount > 0 && { truncatedCount }),
    questions: Object.fromEntries(questionNotes.map((item, index) => {
      const value = record(item);
      if (typeof value.needsScoreCheck !== 'boolean' || (value.needsScoreCheck && questions[index].type !== 'likert')) invalid();
      return [questions[index].code, {
        source: source(value.source),
        notes: list(value.notes, LIMIT.notesPerQuestion).map(questionNote),
        needsScoreCheck: value.needsScoreCheck,
      }];
    })),
  };
}

async function editableReviewRow(surveyId: string) {
  return get<{ version_id: string; review: StoredImportReview | null }>(
    `SELECT v.id AS version_id, r.review FROM survey_versions v LEFT JOIN survey_import_reviews r ON r.version_id = v.id
     WHERE v.survey_id = ? AND v.published_at IS NULL AND v.status IN ('draft', 'closed')
     ORDER BY (v.status = 'draft') DESC, v.number DESC LIMIT 1`, surveyId,
  );
}

export async function importReviewForDraft(surveyId: string): Promise<ImportReview | null> {
  const row = await editableReviewRow(surveyId);
  return row?.review ? { ...row.review, versionId: row.version_id } : null;
}

/** Mengembalikan false bila versi asal tidak punya catatan impor. */
export async function moveImportReview(fromVersionId: string, toVersionId: string): Promise<boolean> {
  const moved = await all('UPDATE survey_import_reviews SET version_id = ? WHERE version_id = ? RETURNING version_id', toVersionId, fromVersionId);
  return moved.length > 0;
}

export async function saveImportReview(versionId: string, review: StoredImportReview): Promise<void> {
  if (!review.pending.length && !review.documentNotes.length && !review.omittedCount && !review.truncatedCount
      && !Object.values(review.questions).some(({ notes, needsScoreCheck }) => notes.length || needsScoreCheck)) {
    await run('DELETE FROM survey_import_reviews WHERE version_id = ?', versionId);
  } else {
    await run(
      `INSERT INTO survey_import_reviews(version_id, review) VALUES (?, ?)
       ON CONFLICT (version_id) DO UPDATE SET review = EXCLUDED.review`, versionId, JSON.stringify(review),
    );
  }
}

export function parseImportReviewAction(raw: unknown): ImportReviewAction {
  const { action, versionId, questionCode } = record(raw);
  if (typeof versionId !== 'string' || versionId.length > 80) invalid();
  if (action === 'dismiss_document') return { action, versionId };
  if (action !== 'check_score' && action !== 'dismiss_question') invalid();
  if (typeof questionCode !== 'string' || !/^[\p{L}\p{N}_-]{1,40}$/u.test(questionCode)) invalid();
  return { action, versionId, questionCode };
}

export async function applyImportReviewAction(surveyId: string, change: ImportReviewAction): Promise<ImportReview | null> {
  const row = await editableReviewRow(surveyId);
  if (row?.version_id !== change.versionId) fail(409, 'import_review_changed', 'Draf sudah berubah. Muat ulang untuk melihat catatan terbaru.');
  if (!row.review) return null;
  const { version_id: versionId, review: stored } = row;
  if (change.action === 'dismiss_document') {
    stored.documentNotes = [];
    stored.pending = [];
    stored.omittedCount = 0;
    stored.truncatedCount = 0;
  } else if (Object.hasOwn(stored.questions, change.questionCode)) {
    const question = stored.questions[change.questionCode];
    if (change.action === 'check_score') question.needsScoreCheck = false;
    else question.notes = [];
    if (!question.notes.length && !question.needsScoreCheck) delete stored.questions[change.questionCode];
  }
  await saveImportReview(versionId, stored);
  return importReviewForDraft(surveyId);
}

function sameLikertScores(before: ScoredQuestion | undefined, after: ScoredQuestion): boolean {
  return before?.type === 'likert' && after.type === 'likert' && before.options.length === after.options.length
    && after.options.every(({ value }, index) => value === before.options[index].value);
}

export async function reconcileImportScores(
  versionId: string, before: ScoredQuestion[], after: ScoredQuestion[], retainedCodes: Set<string>, copiedFrom: ReadonlyMap<string, string>,
): Promise<boolean> {
  const row = await get<{ review: StoredImportReview }>('SELECT review FROM survey_import_reviews WHERE version_id = ?', versionId);
  if (!row) return false;
  const previous = new Map(before.map((question) => [question.code, question]));
  const current = new Map(after.map((question) => [question.code, question]));
  // Read provenance before removing notes from deleted codes, which may be reused in this save.
  const copiedReviews = after.flatMap<[string, ImportQuestionReview]>((question) => {
    const origin = copiedFrom.get(question.code);
    const note = origin && Object.hasOwn(row.review.questions, origin) ? row.review.questions[origin] : undefined;
    return origin && note?.needsScoreCheck && sameLikertScores(previous.get(origin), question)
      ? [[question.code, { source: note.source, notes: [], needsScoreCheck: true }]]
      : [];
  });
  let changed = false;
  for (const [code, note] of Object.entries(row.review.questions)) {
    const updated = current.get(code);
    // A newly added question can receive the deleted question's code. Do not transfer its notes.
    if (!updated || !retainedCodes.has(code)) {
      delete row.review.questions[code];
      changed = true;
    } else if (note.needsScoreCheck && !sameLikertScores(previous.get(code), updated)) {
      note.needsScoreCheck = false;
      changed = true;
    }
  }
  for (const [code, note] of copiedReviews) {
    row.review.questions[code] = note;
    changed = true;
  }
  if (changed) await saveImportReview(versionId, row.review);
  return changed;
}
