import { importSourceLabel, isImportDirectionNote, type ImportReview } from '../lib/import-review';

export function ImportedDraftNotes({ review }: { review: ImportReview }) {
  if (!review.pendingCount && !review.documentNotes.length) return null;

  return (
    <details className="min-w-0 text-body-sm">
      <summary className="min-h-11 w-fit cursor-pointer rounded-sm py-3 font-medium text-ink-muted underline decoration-n400 underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
        Catatan impor
      </summary>
      <div className="grid gap-3 pb-4">
        {review.pendingCount > 0 && <p className="font-semibold">{review.pendingCount} bagian dokumen tidak masuk ke draf</p>}
        {review.pendingCount > 0 && (review.pending.length ? (
          <>
            <p className="text-ink-muted">
              Daftar ini bisa berisi pertanyaan, petunjuk, atau catatan. Untuk menambahkan pertanyaan yang belum ada, pilih jenis pertanyaan di bagian yang sesuai, lalu salin teksnya.
            </p>
            <ul className="divide-y divide-n200 border-y border-n200">
              {review.pending.map((item) => {
                const location = importSourceLabel(item.source);
                return (
                  <li key={item.key} className="py-3 wrap-anywhere">
                    {location && <p className="mb-1 text-caption text-ink-muted">Sumber: {location}</p>}
                    <p className="whitespace-pre-wrap font-medium">{item.text}</p>
                    {!!item.options?.length && (
                      <ul className="mt-1 list-disc ps-5">
                        {item.options.map(({ label, value }, index) => (
                          <li key={index}>{label}{value === null ? '' : ` (${value})`}</li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-1 text-ink-muted">
                      {isImportDirectionNote(item.reason) ? 'Baris ini memuat tanda +/−. Cocokkan nilai jawaban dengan dokumen sebelum menambahkan pertanyaan.' : item.reason}
                    </p>
                  </li>
                );
              })}
            </ul>
          </>
        ) : <p className="text-ink-muted">Cuplikan hanya tersedia sesaat setelah impor. Buka dokumen asli untuk melihat bagian yang tidak diimpor.</p>)}
        {!!review.documentNotes.length && (
          <ul className="list-disc space-y-1 ps-5">
            {review.documentNotes.map((note) => <li className="wrap-anywhere" key={note}>{note}</li>)}
          </ul>
        )}
      </div>
    </details>
  );
}

export function ImportedQuestionNotes({ notes, source }: { notes: string[]; source: string }) {
  const hasDirectionNote = notes.some(isImportDirectionNote);
  const otherNotes = [...new Set(notes.filter((note) => !isImportDirectionNote(note)))];

  return (
    <div className="mb-3 rounded-md border border-n200 bg-n50 p-3 text-body-sm">
      <p className="font-semibold">{hasDirectionNote ? 'Skor tidak dibalik saat impor' : 'Catatan impor pertanyaan'}</p>
      {hasDirectionNote && (
        <p className="mt-1">Pertanyaan ini sudah masuk ke draf. Tanda +/− di dokumen tidak mengubah nilainya. Jika bertanda minus, cocokkan nilai tiap pilihan dengan pedoman skornya sebelum dipakai.</p>
      )}
      {!!otherNotes.length && (
        <ul className="mt-1 space-y-1">
          {otherNotes.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
      {source && <p className="mt-1 text-caption text-ink-muted">Sumber: {source}</p>}
    </div>
  );
}
