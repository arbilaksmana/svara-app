import { ApiError, type ServerRevision } from './api';
import { createSerialSaver } from './serial-saver';

interface DraftSessionOptions<Draft, Payload, Result> {
  /** Penanda waktu dari data yang benar-benar ditampilkan saat editor dibuka. */
  initialBase: string | null;
  toPayload: (draft: Draft, base: string | null) => Payload;
  send: (payload: Payload) => Promise<Result>;
  onSaved: (result: Result, draft: Draft, payload: Payload) => void;
}

export type ApplyServerChange = <Change extends { revision?: ServerRevision }>(task: () => Promise<Change>) => Promise<Change>;

/** Tanpa balasan yang jelas, perubahan mungkin sudah tersimpan di server. */
function outcomeUnknown(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 0 || error.status >= 500;
}

/**
 * Sesi simpan satu editor. Penanda waktu dasar (`base_updated_at`) hanya bergerak lewat balasan milik editor
 * ini; data umum di store tidak dipakai karena bisa sudah memuat simpanan orang lain yang belum tampil di layar.
 */
export function createDraftSession<Draft, Payload, Result extends { survey: { updated_at: string }; revision?: ServerRevision }>(
  { initialBase, toPayload, send, onSaved }: DraftSessionOptions<Draft, Payload, Result>,
) {
  let base = initialBase;
  let unconfirmed: { draft: Draft; payload: Payload } | null = null;

  async function deliver(draft: Draft, payload: Payload): Promise<void> {
    try {
      const result = await send(payload);
      unconfirmed = null;
      // Halaman yang masih terbuka saat API dikembalikan ke rilis lama tidak menerima `revision`.
      base = result.revision?.updated_at ?? result.survey.updated_at;
      onSaved(result, draft, payload);
    } catch (error) {
      unconfirmed = outcomeUnknown(error) ? { draft, payload } : null;
      throw error;
    }
  }

  const saver = createSerialSaver<() => Draft>(async (currentDraft) => {
    // Balasan terakhir hilang: ulangi kiriman yang sama dulu. Server menerimanya bila isinya memang
    // sudah tersimpan, sehingga ketikan sesudahnya tidak dianggap bentrok dengan diri sendiri.
    if (unconfirmed) {
      const { draft, payload } = unconfirmed;
      await deliver(draft, payload);
      if (currentDraft() === draft) return;
    }
    const draft = currentDraft();
    await deliver(draft, toPayload(draft, base));
  });

  /**
   * Jalankan perubahan server di luar simpan draf (gambar, terbit, tutup, arsip) bergantian dengan autosave.
   * Bila server sudah berubah sebelum tindakan ini, dasar lama dipertahankan agar simpan berikutnya bentrok.
   */
  const applyServerChange: ApplyServerChange = (task) => saver.exclusive(async () => {
    const change = await task();
    if (change.revision?.previous_updated_at === base) base = change.revision.updated_at;
    return change;
  });

  return {
    markDirty: saver.markDirty,
    hasUnsaved: saver.hasUnsaved,
    flush: (currentDraft: () => Draft) => saver.flush(() => currentDraft),
    base: () => base,
    applyServerChange,
  };
}
