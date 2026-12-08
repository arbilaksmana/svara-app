'use client';

import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { BrandMark } from '../components/Brand';
import { Shell } from '../components/Shell';
import {
  Banner,
  Button,
  Checkbox,
  ErrorSummary,
  Field,
  PlainLink,
  TextInput,
} from '../components/ui';
import { useScreenState } from '../lib/state';
import { useToast } from '../components/Toast';
import { register } from '../lib/store';
import { ApiError, beginGoogleSignIn } from '../lib/api';
import { ROUTES } from '../lib/routes';
import { useGoogleSignInEnabled } from '../lib/auth-config';
import { GoogleLogo } from '../components/icons-local';

export function RegisterPage() {
  const { state } = useScreenState('register');
  const notify = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  // Pratinjau ?state=validation menampilkan keadaan yang sama dengan kirim formulir kosong.
  const [submitted, setSubmitted] = useState(state === 'validation');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const googleSignInEnabled = useGoogleSignInEnabled();

  const messages = {
    name: name.trim().length < 2 ? 'Nama minimal 2 karakter.' : undefined,
    email: !email.trim() ? 'Email wajib diisi.' : undefined,
    password: !password
      ? 'Kata sandi wajib diisi.'
      : password.length < 12
        ? 'Kata sandi minimal 12 karakter.'
        : undefined,
    confirmation: !confirmation
      ? 'Ulangi kata sandi wajib diisi.'
      : confirmation !== password
        ? 'Konfirmasi kata sandi tidak sama.'
        : undefined,
    terms: acceptedTerms ? undefined : 'Persetujuan kebijakan dan ketentuan wajib dicentang.',
  };
  const errors = Object.entries(messages).flatMap(([key, message]) => (message ? [{ id: `register-${key}`, message }] : []));
  const fieldErrors: Partial<typeof messages> = submitted ? messages : {};
  // Ringkasan dibekukan per percobaan kirim agar alert tidak diumumkan ulang setiap kali pengguna mengetik.
  const [summary, setSummary] = useState(() => (submitted ? errors : []));

  return (
    <Shell kind="public" title="Buat akun" chromeless>
      <div className="grid flex-1 lg:h-dvh lg:flex-none lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:overflow-hidden">
        <div className="relative z-10 flex flex-col bg-n0 lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="relative flex flex-1 flex-col px-5 pb-6 pt-5 lg:pb-3 lg:pt-3 sm:px-8 lg:px-14">
            <Link href={ROUTES.home} className="absolute left-5 top-5 inline-flex min-h-[44px] items-center gap-2 text-body font-bold text-ink sm:left-8 lg:left-14">
              <BrandMark className="size-6" />
              <span>Svara</span>
            </Link>
            <div className="mx-auto mt-10 flex w-full max-w-[380px] flex-col gap-4 lg:mt-[7vh]">
              <div className="flex flex-col gap-2 text-center">
                <h1 className="text-h2 font-bold text-ink">Buat akun</h1>
                <p className="text-body-sm text-ink-muted">Masukkan data Anda untuk membuat akun baru</p>
              </div>

              {summary.length > 0 && <ErrorSummary ref={summaryRef} title="Periksa data akun" errors={summary} />}
              {error && (
                <Banner tone="danger" title="Tidak dapat membuat akun">
                  {error}
                </Banner>
              )}

              {registeredEmail && (
                <Banner tone="success" title="Periksa email Anda">
                  Akun dibuat untuk {registeredEmail}. Buka tautan verifikasi di email sebelum masuk. Tautan memiliki batas waktu.
                </Banner>
              )}

              <form
                className="flex flex-col gap-3"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  flushSync(() => {
                    setSubmitted(true);
                    setError(null);
                    setSummary(errors);
                  });
                  if (errors.length > 0) {
                    summaryRef.current?.focus();
                    return;
                  }
                  setBusy(true);
                  void register({
                    name: name.trim().replace(/\s+/g, ' '),
                    email: email.trim().toLowerCase(),
                    password,
                    acceptTerms: acceptedTerms,
                    invite_code: inviteCode.trim() || undefined,
                  })
                    .then(() => {
                      setRegisteredEmail(email.trim().toLowerCase());
                      notify('Akun dibuat. Periksa email untuk verifikasi.');
                    })
                    .catch((cause: unknown) => {
                      setError(
                        cause instanceof ApiError
                          ? cause.message
                          : 'Koneksi ke server gagal. Coba lagi beberapa saat lagi.',
                      );
                    })
                    .finally(() => setBusy(false));
                }}
              >
                <Field id="register-name" label="Nama" required error={fieldErrors.name} announceError={false}>
                  {(aria) => (
                    <TextInput
                      {...aria}
                      autoComplete="name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Nama lengkap"
                    />
                  )}
                </Field>

                <Field id="register-email" label="Email" required error={fieldErrors.email} announceError={false}>
                  {(aria) => (
                    <TextInput
                      {...aria}
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="nama@organisasi.id"
                    />
                  )}
                </Field>

                <Field
                  id="register-password"
                  label="Kata sandi"
                  required
                  error={fieldErrors.password}
                  announceError={false}
                  hint={fieldErrors.password ? undefined : 'Minimal 12 karakter; gunakan minimal 3 dari huruf kecil, huruf besar, angka, atau simbol.'}
                >
                  {(aria) => (
                    <TextInput
                      {...aria}
                      type="password"
                      autoComplete="new-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="••••••••"
                    />
                  )}
                </Field>

                <Field id="register-confirmation" label="Ulangi kata sandi" required error={fieldErrors.confirmation} announceError={false}>
                  {(aria) => (
                    <TextInput
                      {...aria}
                      type="password"
                      autoComplete="new-password"
                      value={confirmation}
                      onChange={(event) => setConfirmation(event.target.value)}
                      placeholder="••••••••"
                    />
                  )}
                </Field>

                <div className="flex flex-col">
                  <button
                    type="button"
                    aria-expanded={inviteOpen}
                    aria-controls="register-invite-panel"
                    className="inline-flex min-h-[24px] cursor-pointer items-center gap-1.5 self-start text-body-sm font-bold text-ink underline decoration-1 underline-offset-4"
                    onClick={() => {
                      const next = !inviteOpen;
                      setInviteOpen(next);
                      if (next) window.setTimeout(() => document.getElementById('register-invite')?.focus(), 320);
                    }}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={inviteOpen ? 'rotate-180 transition-transform duration-300' : 'transition-transform duration-300'}>
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                    Punya kode undangan organisasi?
                  </button>
                  <div
                    id="register-invite-panel"
                    className={`grid transition-[grid-template-rows] duration-300 ${inviteOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
                  >
                    <div className="overflow-hidden">
                      <div className="pt-1.5">
                        <Field
                          id="register-invite"
                          label="Kode undangan organisasi"
                          hint="Opsional. Isi bila admin organisasi memberi kode agar akun Anda masuk ke organisasi tersebut."
                        >
                          {(aria) => (
                            <TextInput
                              {...aria}
                              autoComplete="off"
                              value={inviteCode}
                              onChange={(event) => setInviteCode(event.target.value.toUpperCase())}
                              placeholder="ORG-XXXX"
                            />
                          )}
                        </Field>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <Checkbox
                    id="register-terms"
                    checked={acceptedTerms}
                    onChange={setAcceptedTerms}
                    invalid={Boolean(fieldErrors.terms)}
                    describedBy={fieldErrors.terms ? 'register-terms-error' : undefined}
                    label={(
                      <>
                        Saya menyetujui{' '}
                        <Link href={ROUTES.privacy} className="font-bold text-ink underline decoration-1 underline-offset-4 hover:text-ink">
                          kebijakan privasi
                        </Link>{' '}
                        dan{' '}
                        <Link href={ROUTES.terms} className="font-bold text-ink underline decoration-1 underline-offset-4 hover:text-ink">
                          ketentuan layanan
                        </Link>.
                      </>
                    )}
                  />
                  {fieldErrors.terms && (
                    <p id="register-terms-error" className="text-caption font-bold text-danger">{fieldErrors.terms}</p>
                  )}
                </div>

                <Button type="submit" block loading={busy} disabled={busy || state === 'loading'}>
                  Buat akun
                </Button>
                {googleSignInEnabled && (
                  <>
                    <div className="flex items-center gap-3" aria-hidden="true">
                      <span className="h-px flex-1 bg-n200" />
                      <span className="text-caption text-ink-muted">Atau lanjutkan dengan</span>
                      <span className="h-px flex-1 bg-n200" />
                    </div>
                    <Button type="button" variant="secondary" block className="text-ink" disabled={busy} onClick={() => void beginGoogleSignIn()}>
                      <GoogleLogo size={18} />
                      Daftar dengan Google
                    </Button>
                  </>
                )}
              </form>

              <p className="text-center text-body-sm text-ink-muted">
                Sudah punya akun? <PlainLink to={ROUTES.login} className="min-h-[44px] text-ink hover:text-ink">Masuk</PlainLink>
              </p>
            </div>
          </div>
        </div>

        <div aria-hidden="true" className="relative hidden lg:block">
          {/* Foto: Declan Sun / Unsplash (lisensi Unsplash). */}
          <img
            src="/login-sky.jpg"
            alt=""
            width={1600}
            height={1200}
            decoding="async"
            className="absolute inset-3 h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] rounded-2xl object-cover"
          />
        </div>
      </div>
    </Shell>
  );
}
