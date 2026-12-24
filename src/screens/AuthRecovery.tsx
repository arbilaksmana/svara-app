'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Shell } from '../components/Shell';
import { ActionLink, Banner, Button, Field, PlainLink, TextInput } from '../components/ui';
import { ApiError, resendVerificationEmail, resetPassword } from '../lib/api';
import { emailError, emailFieldCodes, formErrorFrom, messageOf, useFormError, type FormError } from '../lib/form-error';
import { ROUTES } from '../lib/routes';

const CONNECTION_ERROR = 'Koneksi ke server gagal. Coba lagi beberapa saat lagi.';
const NEW_RESET_LINK = `${ROUTES.login}?forgot=1`;

/** Formulir hilang setelah dikirim, jadi fokus pindah ke hasil yang menggantikannya. */
const focusResult = (node: HTMLElement | null) => node?.focus();

export function resetPasswordClientError(password: string, confirmation: string): FormError | null {
  if (password.length < 12) return { id: 'reset-password', message: 'Kata sandi minimal 12 karakter.' };
  if (password !== confirmation) return { id: 'reset-confirmation', message: 'Konfirmasi kata sandi tidak sama.' };
  return null;
}

export function ResetPasswordPage() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useFormError();
  const [outcome, setOutcome] = useState<'done' | 'expired' | null>(null);
  // Server memakai kode yang sama untuk tautan kedaluwarsa dan yang sudah dipakai.
  const expired = outcome === 'expired' || (!token && searchParams.has('error'));
  const generalError = messageOf(error, null);
  return (
    <Shell kind="public" title="Atur ulang kata sandi" chromeless>
      <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center px-5 py-10">
        <h1 className="text-center text-h2 font-bold text-ink">Atur ulang kata sandi</h1>
        {outcome === 'done' ? (
          <div ref={focusResult} tabIndex={-1} className="mt-5 flex flex-col gap-4 outline-none">
            <Banner tone="success" title="Kata sandi diganti">Masuk dengan kata sandi baru Anda.</Banner>
            <ActionLink to={ROUTES.login}>Masuk</ActionLink>
          </div>
        ) : expired || !token ? (
          <div ref={outcome ? focusResult : undefined} tabIndex={-1} className="mt-5 flex flex-col gap-4 outline-none">
            {expired ? (
              <Banner tone="danger" title="Tautan tidak berlaku lagi">Tautan ini sudah kedaluwarsa atau pernah dipakai. Minta tautan baru untuk mengganti kata sandi.</Banner>
            ) : (
              <Banner tone="danger" title="Tautan tidak lengkap">Buka tautan langsung dari email, atau minta tautan baru.</Banner>
            )}
            <ActionLink to={NEW_RESET_LINK}>Minta tautan baru</ActionLink>
          </div>
        ) : (
          <>
            {generalError && <div className="mt-5"><Banner tone="danger" title="Tidak dapat mengatur ulang">{generalError}</Banner></div>}
            <form className="mt-6 flex flex-col gap-4" noValidate onSubmit={(event) => {
              event.preventDefault();
              const invalid = resetPasswordClientError(password, confirmation);
              setError(invalid);
              if (invalid) return;
              setBusy(true);
              void resetPassword(token, password)
                .then(() => setOutcome('done'))
                .catch((cause: unknown) => {
                  if (cause instanceof ApiError && ['INVALID_TOKEN', 'TOKEN_EXPIRED'].includes(cause.code)) setOutcome('expired');
                  else setError(formErrorFrom(cause, { weak_password: 'reset-password', PASSWORD_TOO_SHORT: 'reset-password', PASSWORD_TOO_LONG: 'reset-password' }, CONNECTION_ERROR));
                })
                .finally(() => setBusy(false));
            }}>
              <Field id="reset-password" label="Kata sandi baru" required error={messageOf(error, 'reset-password')} hint="Minimal 12 karakter; gunakan minimal 3 dari huruf kecil, huruf besar, angka, atau simbol.">{(aria) => <TextInput {...aria} type="password" autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); setError(null); }} />}</Field>
              <Field id="reset-confirmation" label="Ulangi kata sandi baru" required error={messageOf(error, 'reset-confirmation')}>{(aria) => <TextInput {...aria} type="password" autoComplete="new-password" value={confirmation} onChange={(event) => { setConfirmation(event.target.value); setError(null); }} />}</Field>
              <Button type="submit" block loading={busy} disabled={busy}>Simpan kata sandi baru</Button>
            </form>
          </>
        )}
        {outcome !== 'done' && <p className="mt-5 text-center text-body-sm"><PlainLink to={ROUTES.login} className="min-h-[44px]">Kembali masuk</PlainLink></p>}
      </div>
    </Shell>
  );
}

export function ResendVerificationPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useFormError();
  const generalError = messageOf(error, null);
  const [sent, setSent] = useState(false);
  return (
    <Shell kind="public" title="Kirim ulang verifikasi" chromeless>
      <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center px-5 py-10">
        <h1 className="text-center text-h2 font-bold text-ink">Kirim ulang verifikasi</h1>
        <p className="mt-3 text-center text-body-sm text-ink-muted">Masukkan email akun Anda. Bila akun belum diverifikasi, tautan baru akan dikirim.</p>
        {sent && <div className="mt-5"><Banner tone="success" title="Permintaan diterima">Bila akun belum diverifikasi, tautan baru sudah dikirim.</Banner></div>}
        {generalError && <div className="mt-5"><Banner tone="danger" title="Tidak dapat mengirim verifikasi">{generalError}</Banner></div>}
        <form className="mt-6 flex flex-col gap-4" noValidate onSubmit={(event) => {
          event.preventDefault();
          setSent(false);
          const invalid = emailError(email);
          setError(invalid ? { id: 'resend-email', message: invalid } : null);
          if (invalid) return;
          setBusy(true);
          void resendVerificationEmail(email.trim().toLowerCase()).then(() => setSent(true)).catch((cause: unknown) => setError(formErrorFrom(cause, emailFieldCodes('resend-email'), CONNECTION_ERROR))).finally(() => setBusy(false));
        }}>
          <Field id="resend-email" label="Email" required error={messageOf(error, 'resend-email')}>{(aria) => <TextInput {...aria} type="email" autoComplete="email" value={email} onChange={(event) => { setEmail(event.target.value); setError(null); }} />}</Field>
          <Button type="submit" block loading={busy} disabled={busy}>Kirim ulang tautan</Button>
        </form>
        <p className="mt-5 text-center text-body-sm"><PlainLink to={ROUTES.login} className="min-h-[44px]">Kembali masuk</PlainLink></p>
      </div>
    </Shell>
  );
}
