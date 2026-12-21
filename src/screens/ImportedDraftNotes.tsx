import type { ImportQuestionNote, ImportReview } from '../../server/import-review-model';
import type { ImportQuestionNoteCode } from '../../server/import-instrument/types';
import { Button } from '../components/ui/button';
import { hasDocumentImportNotes, importSourceLabel } from '../lib/import-review';

function isDirectionNote(noteCode: ImportQuestionNoteCode | undefined, message: string): boolean {
  // Old saved reviews carry only the original message.
  return noteCode === 'question_direction' || (noteCode === undefined && /^Kolom arah \(.+\)(?: di sumber)? tidak diterapkan ke skor\./u.test(message));
}

export function ImportedDraftNotes({ review, busy, onDismiss, onQuestionNotes, onUseInstructions }: {
  review: ImportReview; busy: boolean; onDismiss: (trigger: HTMLButtonElement) => void; onQuestionNotes?: () => void;
  onUseInstructions?: (text: string) => void;
}) {
  const hasDocumentNotes = hasDocumentImportNotes(review);
  if (!hasDocumentNotes && !onQuestionNotes) return null;

  return (
    <details className="min-w-0 rounded-lg border border-n200 bg-n0 px-4 text-body-sm">
      <summary className="min-h-11 w-fit cursor-pointer rounded-sm py-3 font-semibold text-ink underline decoration-n400 underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
        Catatan impor
        {review.pending.length > 0 && <span className="ms-2 font-normal"> ({review.pending.length} cuplikan)</span>}
      </summary>
      <div className="grid gap-3 pb-4">
        {!!review.documentNotes.length && (
          <ul className="list-disc space-y-1 ps-5">
            {review.documentNotes.map((note) => <li className="wrap-anywhere" key={note}>{note}</li>)}
          </ul>
        )}
        {onQuestionNotes && <Button type="button" variant="outline" className="justify-self-start" onClick={onQuestionNotes}>Buka catatan pertanyaan</Button>}
        {review.pending.length > 0 && (
          <>
            <p className="font-semibold">{review.pending.length} cuplikan dari bagian yang tidak masuk ke draf</p>
            <p className="text-ink-muted">
              Daftar ini bisa berisi pertanyaan, petunjuk, atau catatan. Untuk menambahkan pertanyaan yang belum ada, pilih jenis pertanyaan di bagian yang sesuai, lalu salin teksnya.
            </p>
            <ul className="divide-y divide-n200 border-y border-n200">
              {review.pending.map((item) => {
                const location = importSourceLabel(item.source);
                const applyInstructions = item.instructionCandidate && onUseInstructions;
                return (
                  <li key={item.key} className="py-3 wrap-anywhere">
                    {location && <p className="mb-1 text-caption text-ink-muted">Sumber: {location}</p>}
                    {item.continuation && <p className="mb-1 text-caption text-ink-muted">Lanjutan cuplikan</p>}
                    <p className="whitespace-pre-wrap font-medium">{item.text}</p>
                    {!!item.options?.length && (
                      <ul className="mt-1 list-disc ps-5">
                        {item.options.map(({ label, value }, index) => (
                          <li key={index}>{label}{value === null ? '' : ` (${value})`}</li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-1 text-ink-muted">
                      {isDirectionNote(item.noteCode, item.reason) ? 'Baris ini memuat tanda +/−. Cocokkan nilai jawaban dengan dokumen sebelum menambahkan pertanyaan.' : item.reason}
                    </p>
                    {item.truncated && <p className="mt-1 text-ink-muted">Rincian cuplikan dipersingkat.</p>}
                    {applyInstructions && (
                      <div className="mt-2 space-y-1">
                        <Button type="button" variant="outline" disabled={busy}
                          className="h-auto min-h-11 max-w-full whitespace-normal"
                          onClick={() => applyInstructions(item.text)}>Gunakan sebagai petunjuk</Button>
                        <p className="text-caption text-ink-muted">Teks ditambahkan di akhir petunjuk tanpa mengganti isinya.</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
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
            <Button type="button" variant="outline" disabled={busy} onClick={(event) => onDismiss(event.currentTarget)}>Hapus catatan impor</Button>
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
