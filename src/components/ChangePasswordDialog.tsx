'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { BusyButton } from './BusyButton';
import { Banner } from './ui';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Field } from './ui/field';
import { TextInput } from './ui';
import { useToast } from './Toast';
import { ApiError, changePassword } from '../lib/api';

/**
 * Dialog ganti sandi mandiri. Server memverifikasi sandi lama, menerapkan kebijakan
 * kekuatan sandi, dan mencabut semua sesi lain — sesi aktif tetap hidup sehingga
 * pengguna tidak terlempar keluar setelah berhasil.
 */
export function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const notify = useToast();

  const reset = () => {
    setCurrent('');
    setNext('');
    setConfirm('');
    setError(null);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!current) {
      setError('Kata sandi saat ini wajib diisi.');
      return;
    }
    if (next !== confirm) {
      setError('Ulangi kata sandi baru tidak cocok.');
      return;
    }
    setBusy(true);
    void changePassword({ current_password: current, new_password: next })
      .then(() => {
        notify('Kata sandi diperbarui. Sesi di perangkat lain telah dicabut.');
        reset();
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof ApiError ? err.message : 'Kata sandi gagal diperbarui. Coba lagi.');
      })
      .finally(() => setBusy(false));
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen && !busy) { reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ganti kata sandi</DialogTitle>
          <DialogDescription>
            Setelah sandi diganti, semua sesi lain di perangkat berbeda dicabut. Sesi yang sedang Anda pakai tetap aktif.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
          <Field id="cp-current" label="Kata sandi saat ini" required>
            {(aria) => (
              <TextInput
                {...aria}
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(event) => setCurrent(event.target.value)}
              />
            )}
          </Field>
          <Field id="cp-next" label="Kata sandi baru" hint="Minimal 12 karakter dengan 3 dari: huruf kecil, huruf besar, angka, simbol." required>
            {(aria) => (
              <TextInput
                {...aria}
                type="password"
                autoComplete="new-password"
                value={next}
                onChange={(event) => setNext(event.target.value)}
              />
            )}
          </Field>
          <Field id="cp-confirm" label="Ulangi kata sandi baru" required>
            {(aria) => (
              <TextInput
                {...aria}
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
            )}
          </Field>
          {error ? <Banner tone="danger" title="Gagal menyimpan">{error}</Banner> : null}
          <DialogFooter>
            <BusyButton type="button" variant="secondary" disabled={busy} onClick={() => { reset(); onClose(); }}>
              Batal
            </BusyButton>
            <BusyButton type="submit" loading={busy}>
              Simpan kata sandi
            </BusyButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
