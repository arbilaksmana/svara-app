'use client';

import { useEffect, useState } from 'react';

/** `part` null selama berkas belum tiba; `failed` true bila pengambilannya gagal. */
export interface LazyPart<T> {
  part: T | null;
  failed: boolean;
}

/**
 * Hook untuk bagian yang berkasnya tidak perlu ikut kunjungan pertama. Berbeda dari `next/dynamic`,
 * berkas yang gagal diambil (jaringan putus, atau tab lama setelah deploy) tidak melempar ke error
 * boundary dan menjatuhkan seluruh halaman; pemanggil yang menentukan tampilan pengganti.
 * Setelah sekali termuat, pemasangan berikutnya langsung memakai hasil yang sama.
 */
export function createLazyPart<T>(load: () => Promise<T>): (wanted?: boolean) => LazyPart<T> {
  let loaded: T | null = null;
  return function useLazyPart(wanted = true) {
    const [state, setState] = useState<LazyPart<T>>(() => ({ part: loaded, failed: false }));
    const missing = state.part === null;
    useEffect(() => {
      if (!wanted || !missing) return;
      let active = true;
      load().then(
        (part) => {
          loaded = part;
          if (active) setState({ part, failed: false });
        },
        () => {
          if (active) setState({ part: null, failed: true });
        },
      );
      return () => { active = false; };
    }, [wanted, missing]);
    return state;
  };
}
