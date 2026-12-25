'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { ToastProvider, useToast } from './Toast';
import { PASSWORD_CHANGE_REQUIRED_EVENT } from '../lib/api';
import { createLazyPart } from '../lib/lazy-part';
import { loadBootstrap } from '../lib/store';

/** Hanya akun dengan sandi awal yang membutuhkannya; responden dan tamu tidak mengunduh dialognya. */
const useChangePasswordDialog = createLazyPart(() => import('./ChangePasswordDialog').then((module) => module.ChangePasswordDialog));

/** Dialog global ini muncul dari interceptor API; dialog tetap terbuka sampai rotasi sandi berhasil. */
function ForcedPasswordChangeGate() {
  const [open, setOpen] = useState(false);
  const { part: ChangePasswordDialog, failed } = useChangePasswordDialog(open);
  const notify = useToast();

  useEffect(() => {
    if (failed) notify('Formulir ganti kata sandi gagal dimuat. Muat ulang halaman ini.', 'danger');
  }, [failed, notify]);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, show);
    return () => window.removeEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, show);
  }, []);

  return ChangePasswordDialog ? <ChangePasswordDialog open={open} forced onClose={() => setOpen(false)} /> : null;
}

/** Membawa satu bootstrap sesi untuk seluruh halaman, sama seperti RouterProvider sebelumnya. */
export function AppProviders({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  useEffect(() => {
    void loadBootstrap();
  }, []);

  useEffect(() => {
    if (!window.location.hash) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.getElementById('konten-utama')?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <ToastProvider>
      {children}
      <ForcedPasswordChangeGate />
    </ToastProvider>
  );
}
