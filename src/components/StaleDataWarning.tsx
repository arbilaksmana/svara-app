'use client';

import { refreshAfterWrite, useStore } from '../lib/store';
import { BusyButton } from './BusyButton';

/** Peringatan data basi setelah mutasi berhasil tetapi refresh bootstrap gagal. */
export function StaleDataWarning() {
  const { refreshError } = useStore();
  if (!refreshError) return null;
  return (
    <div role="alert" className="mb-4 flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-body-sm">
        Perubahan terakhir sudah tersimpan, tetapi daftar belum diperbarui: {refreshError}
      </p>
      <BusyButton variant="secondary" className="shrink-0" onClick={() => void refreshAfterWrite()}>
        Segarkan data
      </BusyButton>
    </div>
  );
}
