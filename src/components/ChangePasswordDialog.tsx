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
import { changePassword } from '../lib/api';
import { formErrorFrom, messageOf, useErrorFocus, type FormError } from '../lib/form-error';
import { markPasswordChangeCompleted, refreshAfterWrite } from '../lib/store';

/** Isi formulir dan galat; dipisahkan dari chrome Dialog agar logika submit dapat diuji tanpa portal DOM. */
export interface ChangePasswordFormState {
  current: string;
  next: string;
  confirm: string;
  error: FormError | null;
  busy: boolean;
}

export const INITIAL_CHANGE_PASSWORD_FORM: ChangePasswordFormState = {
  current: '',
  next: '',
  confirm: '',
  error: null,
  busy: false,
};

export interface ChangePasswordFormHandlers {
  onCurrent: (value: string) => void;
  onNext: (value: string) => void;
  onConfirm: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}

/**
 * Validasi klien sebelum kirim: sandi saat ini wajib dan konfirmasi harus cocok.
 * Kebijakan kekuatan sandi dan kecocokan sandi lama diputuskan server; galatnya ditempelkan ke isian terkait.
 * Mengembalikan galat yang harus ditampilkan, atau null bila permintaan boleh dikirim.
 */
export function changePasswordClientError(state: Pick<ChangePasswordFormState, 'current' | 'next' | 'confirm'>): FormError | null {
  if (!state.current) return { id: 'cp-current', message: 'Kata sandi saat ini wajib diisi.' };
  if (state.next !== state.confirm) return { id: 'cp-confirm', message: 'Ulangi kata sandi baru tidak cocok.' };
  return null;
}

/**
 * Isi dialog ganti sandi: tiga kolom berlabel, kebijakan sandi sebagai hint, galat pada isiannya,
 * dan tombol sibuk saat submit. Body terpisah dari `ChangePasswordDialog` karena portal Radix hanya
 * merender di browser; pengujian SSR memakai body ini langsung.
 */
export function ChangePasswordForm({ state, handlers, forced = false }: { state: ChangePasswordFormState; handlers: ChangePasswordFormHandlers; forced?: boolean }) {
  const { current, next, confirm, error, busy } = state;
  const generalError = messageOf(error, null);
  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={handlers.onSubmit}>
      <Field id="cp-current" label="Kata sandi saat ini" required error={messageOf(error, 'cp-current')}>
        {(aria) => (
          <TextInput
            {...aria}
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(event) => handlers.onCurrent(event.target.value)}
          />
        )}
      </Field>
      <Field id="cp-next" label="Kata sandi baru" hint="Minimal 12 karakter; gunakan minimal 3 dari huruf kecil, huruf besar, angka, atau simbol." required error={messageOf(error, 'cp-next')}>
        {(aria) => (
          <TextInput
            {...aria}
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(event) => handlers.onNext(event.target.value)}
          />
        )}
      </Field>
      <Field id="cp-confirm" label="Ulangi kata sandi baru" required error={messageOf(error, 'cp-confirm')}>
        {(aria) => (
          <TextInput
            {...aria}
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => handlers.onConfirm(event.target.value)}
          />
        )}
      </Field>
      {generalError ? <Banner tone="danger" title="Gagal menyimpan">{generalError}</Banner> : null}
      <DialogFooter>
        {forced ? null : (
          <BusyButton type="button" variant="secondary" disabled={busy} onClick={handlers.onCancel}>
            Batal
          </BusyButton>
        )}
        <BusyButton type="submit" loading={busy}>
          Simpan kata sandi
        </BusyButton>
      </DialogFooter>
    </form>
  );
}

/**
 * Dialog ganti sandi mandiri. Server memverifikasi sandi lama, menerapkan kebijakan
 * kekuatan sandi, dan mencabut semua sesi lain — sesi aktif tetap hidup sehingga
 * pengguna tidak terlempar keluar setelah berhasil.
 */
export function ChangePasswordDialog({ open, onClose, forced = false }: { open: boolean; onClose: () => void; forced?: boolean }) {
  const [state, setState] = useState<ChangePasswordFormState>(INITIAL_CHANGE_PASSWORD_FORM);
  const notify = useToast();
  useErrorFocus(state.error);

  const reset = () => setState(INITIAL_CHANGE_PASSWORD_FORM);

  const dismiss = () => {
    reset();
    onClose();
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clientError = changePasswordClientError(state);
    if (clientError) {
      setState((prev) => ({ ...prev, error: clientError }));
      return;
    }
    setState((prev) => ({ ...prev, error: null, busy: true }));
    void changePassword({ current_password: state.current, new_password: state.next })
      .then(() => {
        notify('Kata sandi diperbarui. Sesi di perangkat lain telah dicabut.');
        markPasswordChangeCompleted();
        dismiss();
        // Akun provisioned awalnya tidak memiliki bootstrap sama sekali; setelah flag bersih,
        // data workspace dimuat ulang tanpa mengubah keberhasilan ganti sandi menjadi galat baca.
        void refreshAfterWrite();
      })
      .catch((err: unknown) => {
        setState((prev) => ({
          ...prev,
          busy: false,
          error: formErrorFrom(err, { invalid_current_password: 'cp-current', weak_password: 'cp-next' }, 'Kata sandi gagal diperbarui. Coba lagi.'),
        }));
      });
  };

  const handlers: ChangePasswordFormHandlers = {
    onCurrent: (value) => setState((prev) => ({ ...prev, current: value, error: null })),
    onNext: (value) => setState((prev) => ({ ...prev, next: value, error: null })),
    onConfirm: (value) => setState((prev) => ({ ...prev, confirm: value, error: null })),
    onSubmit: submit,
    onCancel: dismiss,
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen && !state.busy && !forced) dismiss(); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={!forced}>
        <DialogHeader>
          <DialogTitle>{forced ? 'Ganti kata sandi wajib' : 'Ganti kata sandi'}</DialogTitle>
          <DialogDescription>
            {forced
              ? 'Sandi awal akun Anda harus diganti sebelum melanjutkan. Setelah sandi baru tersimpan, Anda dapat memakai ruang kerja seperti biasa.'
              : 'Setelah sandi diganti, semua sesi lain di perangkat berbeda dicabut. Sesi yang sedang Anda pakai tetap aktif.'}
          </DialogDescription>
        </DialogHeader>
        <ChangePasswordForm state={state} handlers={handlers} forced={forced} />
      </DialogContent>
    </Dialog>
  );
}
