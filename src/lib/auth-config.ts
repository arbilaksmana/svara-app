'use client';

import { useEffect, useState } from 'react';
import { getAuthConfig } from './api';

/** Status fitur auth publik. Default nonaktif agar login sosial tidak muncul sebelum konfigurasi server terbaca. */
export function useGoogleSignInEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    void getAuthConfig()
      .then((config) => {
        if (active) setEnabled(config.googleSignInEnabled);
      })
      .catch(() => {
        // Kegagalan membaca konfigurasi gagal-tertutup: tombol OAuth tetap tersembunyi.
      });
    return () => {
      active = false;
    };
  }, []);
  return enabled;
}
