'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { ToastProvider } from './Toast';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { PASSWORD_CHANGE_REQUIRED_EVENT } from '../lib/api';
import { loadBootstrap } from '../lib/store';

/** Dialog global ini muncul dari interceptor API; dialog tetap terbuka sampai rotasi sandi berhasil. */
function ForcedPasswordChangeGate() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, show);
    return () => window.removeEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, show);
  }, []);

  return <ChangePasswordDialog open={open} forced onClose={() => setOpen(false)} />;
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
