/** Menjalankan penyimpanan secara serial dengan nomor revisi edit.
 * Snapshot yang sedang dikirim tidak pernah menandai edit yang lebih baru sebagai tersimpan;
 * flush yang dipanggil selama save aktif menunggu antrean sampai benar-benar bersih.
 */
export function createSerialSaver<T>(save: (snapshot: T) => Promise<void>) {
  let revision = 0;
  let savedRevision = 0;
  let active: Promise<void> | null = null;

  async function drain(getSnapshot: () => T): Promise<void> {
    while (savedRevision < revision) {
      const saveRevision = revision;
      const snapshot = getSnapshot();
      await save(snapshot);
      savedRevision = Math.max(savedRevision, saveRevision);
    }
  }

  return {
    markDirty() {
      revision += 1;
    },
    hasUnsaved() {
      return savedRevision < revision;
    },
    async flush(getSnapshot: () => T): Promise<void> {
      for (;;) {
        if (!active) {
          if (savedRevision >= revision) return;
          active = drain(getSnapshot);
        }
        const current = active;
        try {
          await current;
        } finally {
          if (active === current) active = null;
        }
        if (savedRevision >= revision) return;
      }
    },
    /** Jalankan tugas lain secara bergantian dengan penyimpanan; flush selama tugas berjalan ikut menunggu. */
    async exclusive<R>(task: () => Promise<R>): Promise<R> {
      // Kegagalan simpan dilaporkan ke pemanggil flush-nya sendiri.
      while (active) await active.catch(() => undefined);
      const running = task();
      const turn = running.then(() => undefined, () => undefined);
      active = turn;
      try {
        return await running;
      } finally {
        if (active === turn) active = null;
      }
    },
  };
}
