import type { ImportQuestionNote, ImportReview, PendingImportItem } from '../../server/import-review-model';
import type { ImportQuestionNoteCode } from '../../server/import-instrument/types';
import { instructionScaleRange, looksLikeInstructions, type ScaleRange } from '../../server/import-instrument/instructions';
import { Button } from '../components/ui/button';
import { hasDocumentImportNotes, importSourceLabel, IMPORT_IDENTITY_NOTE, MISSING_IMPORT_TITLE_NOTE } from '../lib/import-review';
import { richTextPlainText } from '../lib/rich-text';
import type { EditQuestion } from './creator-workspace';

function isDirectionNote(noteCode: ImportQuestionNoteCode | undefined, message: string): boolean {
  // Old saved reviews carry only the original message.
  return noteCode === 'question_direction' || (noteCode === undefined && /^Kolom arah \(.+\)(?: di sumber)? tidak diterapkan ke skor\./u.test(message));
}

const noteButton = 'h-auto min-h-11 max-w-full whitespace-normal text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action';

function sameRange(a: ScaleRange, b: ScaleRange) {
  return Math.min(...a) === Math.min(...b) && Math.max(...a) === Math.max(...b);
}

function nearbyScaleRange(item: PendingImportItem, review: ImportReview, questions: EditQuestion[]): ScaleRange | undefined {
  const { page, row } = item.source;
  if (page === undefined || row === undefined) return;
  const nearby = questions.flatMap((question) => {
    const source = review.questions[question.code]?.source;
    const values = question.options.flatMap(({ value }) => value === null ? [] : [value]);
    return question.type === 'likert' && source?.page === page && source.row !== undefined
      && source.row > row && source.row - row <= 8 && values.length > 2 && values.length === question.options.length
      && question.options[0].label && question.options.at(-1)?.label && question.options.slice(1, -1).every(({ label }) => !label)
      ? [{ row: source.row, min: Math.min(...values), max: Math.max(...values) }] : [];
  }).sort((a, b) => a.row - b.row)[0];
  return nearby && [nearby.min, nearby.max];
}

function editorReviewMessage(item: PendingImportItem, review: ImportReview, questions: EditQuestion[], currentRanges: ScaleRange[]): string | undefined {
  if (item.key === 'title' || item.key === 'instructions') return item.reason;
  if (!item.choiceRange && !item.instructionCandidate) return;
  const range = instructionScaleRange(item.text);
  if (!range) return item.choiceRange ? item.reason : undefined;
  const expected = nearbyScaleRange(item, review, questions) ?? item.choiceRange;
  if (!expected) return `Petunjuk sumber menyebut ${range.join('\u2013')}. Cocokkan rentang ini dengan pilihan jawaban sebelum menyalinnya.`;
  const sourceMatches = sameRange(range, expected);
  const currentMatches = currentRanges.some((current) => sameRange(current, expected));
  const conflicting = currentRanges.find((current) => !sourceMatches && sameRange(current, range));
  if ((currentMatches && !conflicting) || (sourceMatches && !currentRanges.length)) return;
  const reported = conflicting ?? (currentRanges.length === 1 ? currentRanges[0] : range);
  return `Petunjuk menyebut ${reported.join('\u2013')}, tetapi pilihan jawaban di draf saat ini memakai ${expected.join('\u2013')}.`;
}

function SourceExcerpt({ item }: { item: PendingImportItem }) {
  const location = importSourceLabel(item.source);
  return (
    <div className="space-y-1 wrap-anywhere">
      {location && <p className="text-caption">{`Sumber: ${location}`}</p>}
      {item.continuation && <p className="text-caption">Lanjutan cuplikan</p>}
      <p className="whitespace-pre-wrap">{item.text}</p>
      {!!item.options?.length && (
        <ul className="list-disc ps-5">
          {item.options.map(({ label, value }, index) => (
            <li key={index}>{label}{value === null ? '' : ` (${value})`}</li>
          ))}
        </ul>
      )}
      {item.truncated && <p className="text-caption">Rincian cuplikan dipersingkat.</p>}
    </div>
  );
}

export function ImportedDraftNotes({ review, busy, questions = [], instructions = '', onDismiss, onQuestionNotes, onEditTitle, onEditInstructions, onEditIdentity, onUseInstructions }: {
  review: ImportReview; busy: boolean; onDismiss: (trigger: HTMLButtonElement) => void; onQuestionNotes?: () => void;
  questions?: EditQuestion[]; instructions?: string; onEditTitle?: () => void; onEditInstructions?: () => void;
  onEditIdentity?: () => void; onUseInstructions?: (text: string) => void;
}) {
  const hasDocumentNotes = hasDocumentImportNotes(review);
  if (!hasDocumentNotes && !onQuestionNotes) return null;
  const editorNotes: { item: PendingImportItem; message: string }[] = [];
  const sourceNotes: PendingImportItem[] = [];
  const currentRanges = richTextPlainText(instructions).split('\n').map(instructionScaleRange)
    .filter((range) => range !== undefined);
  const resolvedScaleKeys = new Set<string>();
  for (const item of review.pending) {
    const parentKey = item.key.replace(/:\d+$/u, '');
    const message = item.continuation && resolvedScaleKeys.has(parentKey)
      ? undefined : editorReviewMessage(item, review, questions, currentRanges);
    if (message !== undefined) editorNotes.push({ item, message });
    else {
      sourceNotes.push(item);
      if (item.choiceRange) resolvedScaleKeys.add(parentKey);
    }
  }
  const missingTitle = review.documentNotes.includes(MISSING_IMPORT_TITLE_NOTE);
  const identityNote = (note: string) => note === IMPORT_IDENTITY_NOTE || note.startsWith('Identitas responden tidak ikut diimpor.');
  const checkIdentity = review.documentNotes.some(identityNote);
  const otherWarnings = review.documentNotes.filter((note) => note !== MISSING_IMPORT_TITLE_NOTE && !identityNote(note));
  const needsReview = missingTitle || checkIdentity || otherWarnings.length > 0 || editorNotes.length > 0 || !!onQuestionNotes;

  return (
    <details className="min-w-0 rounded-lg border border-n200 bg-n0 px-4 text-body-sm">
      <summary className="min-h-11 w-fit cursor-pointer rounded-sm py-3 font-semibold text-ink underline decoration-n400 underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
        Catatan impor
        {needsReview && <span className="ms-1 text-caption font-normal"> (perlu ditinjau)</span>}
      </summary>
      <div className="grid gap-5 pb-4">
        {needsReview && (
          <section className="grid gap-4 rounded-md bg-warning-soft p-3 sm:p-4">
            <h2 className="text-body font-semibold text-ink">Perlu ditinjau</h2>
            {missingTitle && (
              <div className="space-y-2">
                <p><strong>Judul tidak dikenali.</strong> Periksa judul draf dan ubah jika perlu.</p>
                {onEditTitle && <Button type="button" variant="outline" className={noteButton} onClick={onEditTitle}>Edit judul survei</Button>}
              </div>
            )}
            {checkIdentity && (
              <div className="space-y-2">
                <p>{IMPORT_IDENTITY_NOTE}</p>
                {onEditIdentity && <Button type="button" variant="outline" className={noteButton} onClick={onEditIdentity}>Edit identitas responden</Button>}
              </div>
            )}
            {editorNotes.map(({ item, message }) => {
              const isTitle = item.key === 'title';
              const action = isTitle ? onEditTitle : onEditInstructions;
              return (
                <div key={item.key} className="space-y-2">
                  {!item.continuation && <p className="font-semibold wrap-anywhere">{message}</p>}
                  <SourceExcerpt item={item} />
                  {!item.continuation && action && (
                    <Button type="button" variant="outline" className={noteButton} onClick={action}>
                      {isTitle ? 'Edit judul survei' : 'Edit petunjuk pengisian'}
                    </Button>
                  )}
                </div>
              );
            })}
            {otherWarnings.length > 0 && (
              <ul className="list-disc space-y-1 ps-5">
                {otherWarnings.map((note) => <li className="wrap-anywhere" key={note}>{note}</li>)}
              </ul>
            )}
            {onQuestionNotes && <Button type="button" variant="outline" className={`${noteButton} justify-self-start`} onClick={onQuestionNotes}>Buka catatan pertanyaan</Button>}
          </section>
        )}
        {sourceNotes.length > 0 && (
          <section>
            <h2 className="text-body font-semibold text-ink">Teks sumber yang tidak diimpor</h2>
            <p className="mt-1 text-ink">Salin teks yang diperlukan.</p>
            <ul className="mt-3 space-y-2">
              {sourceNotes.map((item) => {
                const scale = instructionScaleRange(item.text);
                const safeToCopy = !scale || currentRanges.length === 0 ||
                  currentRanges.some((range) => sameRange(range, scale));
                const applyInstructions = item.instructionCandidate && safeToCopy && looksLikeInstructions(item.text) && onUseInstructions;
                const reason = item.choiceRange ? 'Cuplikan petunjuk di dokumen asli.'
                  : isDirectionNote(item.noteCode, item.reason)
                    ? 'Baris ini memuat tanda +/−. Cocokkan nilai jawaban dengan dokumen sebelum menambahkan pertanyaan.'
                    : item.reason;
                return (
                  <li key={item.key} className="rounded-md bg-n50 p-3 wrap-anywhere">
                    <SourceExcerpt item={item} />
                    {!item.continuation && reason !== 'Teks ini belum dikenali. Cocokkan dengan dokumen asli.' && (
                      <p className="mt-1 text-caption">{reason}</p>
                    )}
                    {applyInstructions && (
                      <div className="mt-2 space-y-1">
                        <Button type="button" variant="outline" disabled={busy} className={noteButton}
                          onClick={() => applyInstructions(item.text)}>Gunakan sebagai petunjuk</Button>
                        <p className="text-caption">Teks ditambahkan di akhir petunjuk yang ada.</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {(!!review.omittedCount || !!review.truncatedCount) && (
          <div className="text-ink-muted">
            {!!review.omittedCount && <p>{review.omittedCount} rincian tidak disimpan karena batas ukuran.</p>}
            {!!review.truncatedCount && <p>{review.truncatedCount} rincian dipersingkat karena batas ukuran.</p>}
            <p>Buka dokumen asli untuk memeriksa isi lengkap.</p>
          </div>
        )}
        {hasDocumentNotes && (
          <div>
            <Button type="button" variant="outline" className={noteButton} disabled={busy} onClick={(event) => onDismiss(event.currentTarget)}>Hapus catatan impor</Button>
          </div>
        )}
      </div>
    </details>
  );
}

export function ImportedQuestionNotes({ notes, source, needsScoreCheck, busy, checkError, onOpenScore, onCheck, onDismiss }: {
  notes: ImportQuestionNote[]; source: string; needsScoreCheck: boolean; busy: boolean;
  checkError?: string;
  onOpenScore: () => void; onCheck: () => void; onDismiss: (trigger: HTMLButtonElement) => void;
}) {
  const direction = (note: ImportQuestionNote) => typeof note === 'string'
    ? isDirectionNote(undefined, note)
    : isDirectionNote(note.noteCode, note.message);
  const hasDirectionNote = notes.some(direction);
  const otherNotes = [...new Set(notes.filter((note) => !direction(note)))];

  return (
    <div data-import-question-notes tabIndex={-1} className="mb-3 rounded-md border border-n200 bg-n50 p-3 text-body-sm focus:outline-2 focus:-outline-offset-2 focus:outline-ring">
      {needsScoreCheck && (
        <div className="space-y-1">
          <p className="font-semibold">Cek skor</p>
          <p>Skor tidak tertulis di dokumen. Periksa skor usulan Svara dan ubah bila perlu.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-auto min-h-11 min-w-0 whitespace-normal" onClick={(event) => { event.stopPropagation(); onOpenScore(); }}>Buka pengaturan skor</Button>
            <Button type="button" variant="ghost" className="h-auto min-h-11 min-w-0 whitespace-normal aria-disabled:opacity-50" aria-disabled={busy}
              onClick={(event) => { event.stopPropagation(); if (!busy) onCheck(); }}>Tandai sudah dicek</Button>
          </div>
          <p role="alert" className={checkError ? 'text-destructive' : 'sr-only'}>{checkError}</p>
        </div>
      )}
      {!!notes.length && <p className={needsScoreCheck ? 'mt-3 font-semibold' : 'font-semibold'}>{hasDirectionNote ? 'Skor tidak dibalik saat impor' : 'Catatan impor pertanyaan'}</p>}
      {hasDirectionNote && (
        <p className="mt-1">Pertanyaan ini sudah masuk ke draf. Tanda +/− di dokumen tidak mengubah nilainya. Jika bertanda minus, cocokkan nilai tiap pilihan dengan pedoman skornya sebelum dipakai.</p>
      )}
      {!!otherNotes.length && (
        <ul className="mt-1 space-y-1">
          {otherNotes.map((note) => typeof note === 'string'
            ? <li key={note}>{note}</li>
            : (
              <li className="wrap-anywhere" key={note.noteCode}>
                <p>Sel tambahan tidak ikut diimpor. Cocokkan dengan dokumen asli.</p>
                <p className="whitespace-pre-wrap">{note.excerpt ?? note.message}</p>
              </li>
            ))}
        </ul>
      )}
      {source && <p className="mt-1 text-caption text-ink-muted">Sumber: {source}</p>}
      {!!notes.length && <Button type="button" variant="ghost" className="mt-1" disabled={busy} onClick={(event) => { event.stopPropagation(); onDismiss(event.currentTarget); }}>Hapus catatan pertanyaan</Button>}
    </div>
  );
}
