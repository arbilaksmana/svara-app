'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Shell } from '../components/Shell';
import { Banner, Button, Field, PlainLink, TextInput } from '../components/ui';
import { ApiError, requestPasswordReset, resendVerificationEmail, resetPassword } from '../lib/api';
import { ROUTES } from '../lib/routes';

function messageFor(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Koneksi ke server gagal. Coba lagi beberapa saat lagi.';
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  return (
    <Shell kind="public" title="Lupa kata sandi" chromeless>
      <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center px-5 py-10">
        <h1 className="text-center text-h2 font-bold text-ink">Lupa kata sandi</h1>
        <p className="mt-3 text-center text-body-sm text-ink-muted">Masukkan email akun Anda. Bila email terdaftar, tautan atur ulang akan dikirim.</p>
        {sent && <div className="mt-5"><Banner tone="success" title="Permintaan diterima">Bila email terdaftar, tautan atur ulang sudah dikirim. Tautan memiliki batas waktu.</Banner></div>}
        {error && <div className="mt-5"><Banner tone="danger" title="Tidak dapat mengirim tautan">{error}</Banner></div>}
        <form className="mt-6 flex flex-col gap-4" noValidate onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          if (!email.trim()) { setError('Email wajib diisi.'); return; }
          setBusy(true);
          void requestPasswordReset(email.trim().toLowerCase()).then(() => setSent(true)).catch((cause) => setError(messageFor(cause))).finally(() => setBusy(false));
        }}>
          <Field id="forgot-email" label="Email" required>{(aria) => <TextInput {...aria} type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />}</Field>
          <Button type="submit" block loading={busy} disabled={busy}>Kirim tautan atur ulang</Button>
        </form>
        <p className="mt-5 text-center text-body-sm"><PlainLink to={ROUTES.login} className="min-h-[44px]">Kembali masuk</PlainLink></p>
      </div>
    </Shell>
  );
}

export function ResetPasswordPage() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <Shell kind="public" title="Atur ulang kata sandi" chromeless>
      <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center px-5 py-10">
        <h1 className="text-center text-h2 font-bold text-ink">Atur ulang kata sandi</h1>
        {!token && <div className="mt-5"><Banner tone="danger" title="Tautan tidak lengkap">Buka tautan atur ulang langsung dari email.</Banner></div>}
        {done && <div className="mt-5"><Banner tone="success" title="Kata sandi diganti">Masuk dengan kata sandi baru Anda.</Banner></div>}
        {error && <div className="mt-5"><Banner tone="danger" title="Tidak dapat mengatur ulang">{error}</Banner></div>}
        <form className="mt-6 flex flex-col gap-4" noValidate onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          if (!token) { setError('Tautan tidak lengkap. Buka tautan langsung dari email.'); return; }
          if (password.length < 12) { setError('Kata sandi minimal 12 karakter.'); return; }
          if (password !== confirmation) { setError('Konfirmasi kata sandi tidak sama.'); return; }
          setBusy(true);
          void resetPassword(token, password).then(() => setDone(true)).catch((cause) => setError(messageFor(cause))).finally(() => setBusy(false));
        }}>
          <Field id="reset-password" label="Kata sandi baru" required hint="Minimal 12 karakter; gunakan minimal 3 dari huruf kecil, huruf besar, angka, atau simbol.">{(aria) => <TextInput {...aria} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />}</Field>
          <Field id="reset-confirmation" label="Ulangi kata sandi baru" required>{(aria) => <TextInput {...aria} type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />}</Field>
          <Button type="submit" block loading={busy} disabled={busy || !token}>Simpan kata sandi baru</Button>
        </form>
        <p className="mt-5 text-center text-body-sm"><PlainLink to={ROUTES.login} className="min-h-[44px]">Kembali masuk</PlainLink></p>
      </div>
    </Shell>
  );
}

export function ResendVerificationPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  return (
    <Shell kind="public" title="Kirim ulang verifikasi" chromeless>
      <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center px-5 py-10">
        <h1 className="text-center text-h2 font-bold text-ink">Kirim ulang verifikasi</h1>
        <p className="mt-3 text-center text-body-sm text-ink-muted">Masukkan email akun Anda. Bila akun belum diverifikasi, tautan baru akan dikirim.</p>
        {sent && <div className="mt-5"><Banner tone="success" title="Permintaan diterima">Bila akun belum diverifikasi, tautan baru sudah dikirim.</Banner></div>}
        {error && <div className="mt-5"><Banner tone="danger" title="Tidak dapat mengirim verifikasi">{error}</Banner></div>}
        <form className="mt-6 flex flex-col gap-4" noValidate onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          if (!email.trim()) { setError('Email wajib diisi.'); return; }
          setBusy(true);
          void resendVerificationEmail(email.trim().toLowerCase()).then(() => setSent(true)).catch((cause) => setError(messageFor(cause))).finally(() => setBusy(false));
        }}>
          <Field id="resend-email" label="Email" required>{(aria) => <TextInput {...aria} type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />}</Field>
          <Button type="submit" block loading={busy} disabled={busy}>Kirim ulang tautan</Button>
        </form>
        <p className="mt-5 text-center text-body-sm"><PlainLink to={ROUTES.login} className="min-h-[44px]">Kembali masuk</PlainLink></p>
      </div>
    </Shell>
  );
}
