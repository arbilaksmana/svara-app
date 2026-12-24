'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { BrandMark } from '../components/Brand';
import { Shell } from '../components/Shell';
import {
  ActionLink,
  Banner,
  Button,
  Card,
  ContactChannel,
  EmptyState,
  Field,
  PasswordInput,
  PlainLink,
  TextArea,
  TextInput,
} from '../components/ui';
import { NativeSelect } from '../components/ui/native-select';
import { StateView, SuccessBanner, ValidationSummary } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { useToast } from '../components/Toast';
import { signIn, useStore } from '../lib/store';
import { useGoogleSignInEnabled } from '../lib/auth-config';
import {
  ApiError,
  getPublicOrganizations,
  getPublicOrgPrivacy,
  getPublicPolicy,
  publicOrgPrivacyFileUrl,
  submitDataRequest,
  trackDataRequest,
  type DataRequestSubmission,
  type DataRequestTracking,
  type PublicOrganization,
  beginGoogleSignIn,
} from '../lib/api';
import { ROUTES, postLoginDestination } from '../lib/routes';
import { requestPasswordReset } from '../lib/api';
import { emailError, emailFieldCodes, formErrorFrom, messageOf, useFormError } from '../lib/form-error';
import { passwordResetAttemptCopy, readPasswordResetAttempts, recordPasswordResetAttempt } from '../lib/password-reset-attempts';
import type { PublicOrgPrivacy } from '../lib/types';
import { DATA_REQUEST_TYPE_LABEL } from '../lib/labels';
import { GoogleLogo } from '../components/icons-local';

/* ---------------- Login ---------------- */

export function LoginPage() {
  const { state } = useScreenState('login');
  const router = useRouter();
  const searchParams = useSearchParams();
  const notify = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const googleSignInEnabled = useGoogleSignInEnabled();
  const verificationError = searchParams.get('error');
  // Kode ini hanya keluar untuk tautan bertanda tangan sah, jadi tidak membocorkan email mana yang terdaftar.
  const alreadyVerified = verificationError === 'EMAIL_ALREADY_VERIFIED';
  const emailVerified = searchParams.get('verified') === '1' && !verificationError;
  const accountDeleted = searchParams.get('akun') === 'dihapus';
  // Teruskan email yang sudah diketik ke formulir daftar agar pengguna tidak mengetik ulang.
  const registerHref = email.trim()
    ? `${ROUTES.register}?email=${encodeURIComponent(email.trim().toLowerCase())}`
    : ROUTES.register;
  const [mode, setMode] = useState<'login' | 'forgot'>(() => (searchParams.get('forgot') === '1' ? 'forgot' : 'login'));
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const [forgotAttempts, setForgotAttempts] = useState(0);
  const [forgotError, setForgotError] = useFormError();
  const forgotGeneralError = messageOf(forgotError, null);
  const formInvalid = !email || !password;

  useEffect(() => {
    if (forgotCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setForgotCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [forgotCooldown]);

  // Hitungan disimpan per perangkat agar reload tidak mengosongkan indikasi percobaan yang sudah terkirim.
  useEffect(() => {
    if (mode !== 'forgot') return;
    const syncAttempts = () => setForgotAttempts(readPasswordResetAttempts().length);
    syncAttempts();
    const timer = window.setInterval(syncAttempts, 1000);
    return () => window.clearInterval(timer);
  }, [mode]);

  return (
    <Shell kind="public" title="Masuk ke workspace" chromeless>
      <div className="grid flex-1 lg:h-dvh lg:flex-none lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:overflow-hidden">
        <div className="relative z-10 flex min-w-0 flex-col bg-n0 lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="relative flex flex-1 flex-col px-5 pb-6 pt-5 lg:pb-3 lg:pt-3 sm:px-8 lg:px-14">
            <Link href={ROUTES.home} className="absolute left-5 top-5 inline-flex min-h-[44px] items-center gap-2 text-body font-bold text-ink sm:left-8 lg:left-14">
              <BrandMark className="size-6" />
              <span>Svara</span>
            </Link>
            <div className="mx-auto my-auto flex w-full max-w-[360px] flex-col gap-4">
              <StateView
        routeId="login"
        state={state}
        permissionDetail="Akun ini tidak memiliki peran pengelola."
        emptyAction={<ActionLink to={ROUTES.home}>Kembali ke beranda</ActionLink>}
        conflictTo={ROUTES.creator}
      >
              <div className="flex flex-col gap-5">
            {mode === 'forgot' ? (
              <>
                <div className="flex flex-col gap-2 text-center">
                  <h1 className="text-h2 font-bold text-ink wrap-break-word">Lupa kata sandi</h1>
                  <p className="text-body-sm text-ink-muted">
                    Masukkan email akun Anda. Bila terdaftar, tautan atur ulang akan dikirim.
                  </p>
                </div>

                {forgotSent && (
                  <Banner tone="success" title="Permintaan diterima">
                    Bila email terdaftar, tautan atur ulang sudah dikirim. Tautan memiliki batas waktu.
                  </Banner>
                )}

                {forgotGeneralError && (
                  <Banner tone="danger" title="Tidak dapat mengirim tautan">
                    {forgotGeneralError}
                  </Banner>
                )}

                <form
                  className="flex flex-col gap-3"
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    const normalized = email.trim().toLowerCase();
                    const invalid = emailError(email);
                    setForgotError(invalid ? { id: 'forgot-email', message: invalid } : null);
                    if (invalid) return;
                    if (forgotCooldown > 0) return;
                    setForgotBusy(true);
                    void requestPasswordReset(normalized)
                      .then(() => {
                        setForgotAttempts(recordPasswordResetAttempt().length);
                        setForgotSent(true);
                        setForgotCooldown(60);
                      })
                      .catch((cause: unknown) => {
                        // 4xx/5xx berarti permintaan mencapai server dan mengonsumsi kuota; kegagalan jaringan lokal tidak.
                        if (cause instanceof ApiError && cause.status !== 0) {
                          setForgotAttempts(recordPasswordResetAttempt().length);
                        }
                        setForgotError(formErrorFrom(cause, emailFieldCodes('forgot-email'), 'Koneksi ke server gagal. Coba lagi beberapa saat lagi.'));
                      })
                      .finally(() => setForgotBusy(false));
                  }}
                >
                  <Field id="forgot-email" label="Email" required error={messageOf(forgotError, 'forgot-email')}>
                    {(aria) => (
                      <TextInput
                        {...aria}
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          setForgotError(null);
                        }}
                        placeholder="nama@organisasi.id"
                      />
                    )}
                  </Field>
                  <Button
                    type="submit"
                    block
                    weight="medium"
                    disabled={forgotBusy || forgotCooldown > 0}
                    loading={forgotBusy}
                  >
                    Kirim tautan atur ulang
                  </Button>
                  {(forgotCooldown > 0 || forgotAttempts > 0) && (
                    <p role="status" aria-live="polite" className="text-center text-caption text-ink-muted">
                      {passwordResetAttemptCopy(forgotAttempts, forgotCooldown)}
                    </p>
                  )}
                </form>

                <p className="text-center text-body-sm text-ink-muted">
                  <button
                    type="button"
                    className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-sm px-2 font-normal text-ink underline decoration-1 underline-offset-4 focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring,var(--color-action))]"
                    onClick={() => {
                      setMode('login');
                      setForgotError(null);
                      setForgotSent(false);
                      window.setTimeout(() => document.getElementById('login-email')?.focus(), 0);
                    }}
                  >
                    Kembali ke masuk
                  </button>
                </p>
              </>
            ) : (
              <>
            <div className="flex flex-col gap-2 text-center">
              <h1 className="text-h2 font-bold text-ink wrap-break-word">Masuk ke workspace</h1>
              <p className="text-body-sm text-ink-muted">Masukkan email Anda untuk masuk ke akun Anda</p>
            </div>
            {state === 'success' && <SuccessBanner title="Berhasil masuk">Sesi Anda aktif pada peramban ini.</SuccessBanner>}
            {accountDeleted && (
              <Banner tone="success" title="Akun dihapus">
                Akun dan data yang tercantum pada konfirmasi sudah dihapus. Anda dapat membuat akun baru dengan email lain atau menghubungi pengelola bila perlu.
              </Banner>
            )}
            {(emailVerified || alreadyVerified) && (
              <p role="status" className="rounded-md border border-success-soft bg-success-soft p-4 text-body-sm font-bold text-success">
                {alreadyVerified ? 'Email Anda sudah terverifikasi. Silakan masuk.' : 'Email terverifikasi. Silakan masuk.'}
              </p>
            )}
            {verificationError && !alreadyVerified && (
              <div role="alert" className="rounded-md border border-danger-soft bg-danger-soft p-4">
                <p className="text-body font-bold text-ink">
                  {verificationError === 'TOKEN_EXPIRED' ? 'Tautan verifikasi sudah kedaluwarsa' : 'Tautan verifikasi tidak berlaku'}
                </p>
                <p className="mt-1 text-body-sm text-ink">
                  {verificationError === 'TOKEN_EXPIRED'
                    ? 'Masa berlakunya sudah habis. Kirim ulang verifikasi email untuk mendapatkan tautan baru.'
                    : 'Alamatnya tidak lengkap atau tidak sah. Buka tautan langsung dari email, atau kirim ulang verifikasi.'}
                </p>
                <PlainLink to={ROUTES.resendVerification} className="mt-2 inline-flex min-h-[44px] text-ink hover:text-ink">Kirim ulang verifikasi email</PlainLink>
              </div>
            )}
            {state === 'validation' && <ValidationSummary items={['Email wajib diisi.', 'Kata sandi wajib diisi.']} />}
            {state === 'expired' && <Banner tone="warning" title="Sesi berakhir">Silakan masuk kembali untuk melanjutkan.</Banner>}
            {state === 'revoked' && <Banner tone="danger" title="Sesi tidak berlaku">Sesi ini sudah dicabut atau tidak lagi berlaku. Silakan masuk kembali.</Banner>}
            {state === 'error' && <Banner tone="danger" title="Tidak dapat masuk">Periksa kembali alamat email dan kata sandi Anda.</Banner>}
            {state === 'loading' && <Banner tone="neutral" title="Memeriksa kredensial">Tombol masuk dinonaktifkan sementara.</Banner>}
            {state === 'permission-denied' && <Banner tone="danger" title="Peran tidak memadai">Akses workspace memerlukan peran pengelola.</Banner>}

            {authError && (
              <Banner tone="danger" title="Tidak dapat masuk">
                {authError}
                {authError.includes('belum diverifikasi') && (
                  <>
                    {' '}
                    <PlainLink to={ROUTES.resendVerification} className="text-ink hover:text-ink">Kirim ulang tautan verifikasi</PlainLink>
                  </>
                )}
                <span className="mt-2 block">
                  Periksa kembali email dan kata sandi Anda. Anda juga dapat{' '}
                  <button
                    type="button"
                    className="inline-flex min-h-[44px] cursor-pointer items-center rounded-sm px-1 font-bold text-ink underline decoration-1 underline-offset-4 focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring,var(--color-action))]"
                    onClick={() => {
                      setMode('forgot');
                      setAuthError(null);
                      setForgotError(null);
                      setForgotSent(false);
                      window.setTimeout(() => document.getElementById('forgot-email')?.focus(), 0);
                    }}
                  >
                    atur ulang kata sandi
                  </button>{' '}
                  atau <PlainLink to={registerHref} className="inline-flex min-h-[44px] px-1 font-bold text-ink hover:text-ink">buat akun</PlainLink>.
                </span>
              </Banner>
            )}
            <form
              className="flex flex-col gap-3"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                setSubmitted(true);
                setAuthError(null);
                if (formInvalid) return;
                setBusy(true);
                void signIn(email, password)
                  .then((session) => {
                    notify('Berhasil masuk. Selamat datang kembali.');
                    router.push(postLoginDestination(session, searchParams.get('next')));
                  })
                  .catch((error: unknown) => {
                    setAuthError(
                      error instanceof ApiError
                        ? error.message
                        : 'Koneksi ke server gagal. Periksa kembali alamat email dan kata sandi Anda.',
                    );
                  })
                  .finally(() => setBusy(false));
              }}
            >
              <Field id="login-email" label="Email" required>
                {(aria) => (
                  <TextInput
                    {...aria}
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@organisasi.id"
                    aria-invalid={submitted && !email}
                    aria-describedby={submitted && !email ? 'login-email-error' : aria['aria-describedby']}
                  />
                )}
              </Field>
              {submitted && !email && (
                <p id="login-email-error" role="alert" className="text-caption font-bold text-danger">Email wajib diisi.</p>
              )}
              <Field
                id="login-password"
                label="Kata sandi"
                required
                labelExtra={
                  <button
                    type="button"
                    className="inline-flex min-h-[44px] cursor-pointer items-center rounded-sm text-caption font-bold text-ink underline-offset-4 hover:underline focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring,var(--color-action))]"
                    onClick={() => {
                      setMode('forgot');
                      setAuthError(null);
                      setForgotError(null);
                      setForgotSent(false);
                      window.setTimeout(() => document.getElementById('forgot-email')?.focus(), 0);
                    }}
                  >
                    Lupa kata sandi?
                  </button>
                }
              >
                {(aria) => (
                  <PasswordInput
                    {...aria}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    aria-invalid={submitted && !password}
                    aria-describedby={submitted && !password ? 'login-password-error' : aria['aria-describedby']}
                  />
                )}
              </Field>
              {submitted && !password && (
                <p id="login-password-error" role="alert" className="text-caption font-bold text-danger">Kata sandi wajib diisi.</p>
              )}

              <Button type="submit" block weight="medium" disabled={busy || state === 'loading'} loading={busy || state === 'loading'}>Masuk</Button>
              {googleSignInEnabled && (
                <>
                  <div className="flex items-center gap-3" aria-hidden="true">
                    <span className="h-px flex-1 bg-n200" />
                    <span className="text-caption text-ink-muted">Atau lanjutkan dengan</span>
                    <span className="h-px flex-1 bg-n200" />
                  </div>
                  <Button type="button" variant="secondary" block weight="medium" className="text-ink" disabled={busy || state === 'loading'} onClick={() => void beginGoogleSignIn()}>
                    <GoogleLogo size={18} />
                    Masuk dengan Google
                  </Button>
                </>
              )}
            </form>

            <p className="text-center text-body-sm text-ink-muted">
              Belum punya akun? <PlainLink to={registerHref} className="min-h-[44px] font-normal text-ink hover:text-ink">Daftar</PlainLink>
            </p>
              </>
            )}

              </div>
            </StateView>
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

/* ---------------- 404 ---------------- */

export function NotFoundPage() {
  return (
    <Shell kind="public" title="Halaman tidak ditemukan">
      <div className="mx-auto w-full max-w-[720px]">
        <EmptyState
          title="Halaman tidak ditemukan"
          action={(
            <div className="flex flex-col gap-2 sm:flex-row">
              <ActionLink to={ROUTES.home}>Kembali ke beranda</ActionLink>
              <ActionLink to={ROUTES.respondentCode} variant="secondary">Buka undangan</ActionLink>
            </div>
          )}
        >
          Halaman yang Anda cari tidak tersedia. Periksa kembali alamat tautan. Bila Anda menerima kode undangan survei, buka undangan dengan kode itu.
        </EmptyState>
      </div>
    </Shell>
  );
}

/* ---------------- Kebijakan ---------------- */

const PRIVACY_SECTIONS = [
  { title: 'Identitas dan kontak', body: 'Pengendali data adalah organisasi yang menerbitkan survei. Kanal permintaan datanya tercatat pada pemberitahuan tiap survei dan dapat dibuka dari tautan survei.' },
  { title: 'Tujuan dan dasar pemrosesan', body: 'Mengumpulkan tanggapan survei untuk diringkas per versi. Dasar pemrosesan, termasuk persetujuan disertai bukti pendukung bila diwajibkan survei, ditetapkan pengendali sebelum data nyata.' },
  { title: 'Kategori data', body: 'Nama dan alamat email responden, jawaban survei, kode acak peserta, waktu pengiriman, dan catatan persetujuan. Jenis kelamin dan usia ikut dikumpulkan hanya bila pembuat survei mengaktifkannya.' },
  { title: 'Penerima', body: 'Pembuat survei, petugas berizin, dan sistem mitra yang terhubung sesuai cakupan dan izin terpisah.' },
  { title: 'Retensi', body: 'Masa simpan mengikuti kebijakan retensi pengendali dan ditampilkan pada pemberitahuan tiap survei.' },
  { title: 'Hak subjek dan prosedur permintaan', body: 'Akses, koreksi, penarikan persetujuan, dan penghapusan melalui kanal resmi pengendali dengan verifikasi pemohon. Tindak lanjut dicatat tanpa memuat jawaban atau token.' },
  { title: 'Transfer lintas negara', body: 'Data diproses di dalam wilayah yang ditetapkan pengendali.' },
  { title: 'Persetujuan dengan bukti pendukung', body: 'Bila survei mewajibkan bukti pendukung, kiriman baru ditolak sampai pernyataan persetujuan dan referensi buktinya diisi. Referensi dan berkas dicatat apa adanya dan tidak diverifikasi aplikasi.' },
];

const TERMS_SECTIONS = [
  { title: 'Aturan penggunaan', body: 'Gunakan layanan untuk menyusun survei, membagikan tautan, dan mengolah jawaban sesuai pemberitahuan yang berlaku.' },
  { title: 'Tanggung jawab akun creator/admin', body: 'Pembuat survei bertanggung jawab atas instrumen, pemberitahuan, dan penerima data. Hak akses diberikan per survei.' },
  { title: 'Kepemilikan konten', body: 'Konfigurasi survei milik pembuatnya. Respons final terkunci bagi responden, tetapi permintaan data oleh pihak berwenang tetap dapat diproses.' },
  { title: 'Ketersediaan', body: 'Ketersediaan layanan mengikuti kesepakatan dengan pengendali. Gangguan diumumkan melalui kanal resmi.' },
  { title: 'Batas tanggung jawab', body: 'Layanan diberikan sesuai ketentuan yang berlaku. Pertanyaan dan permintaan data disalurkan melalui kanal resmi pengendali.' },
  { title: 'Penghentian', body: 'Versi dapat ditutup atau diarsipkan. Riwayat dipertahankan sesuai retensi yang ditetapkan pengendali.' },
];


const DATA_REQUEST_TRACK_STATUS: Record<string, string> = {
  pending: 'Menunggu verifikasi pengelola',
  in_progress: 'Sedang diproses pengelola',
  handled: 'Selesai ditindaklanjuti',
  rejected: 'Ditolak atau tidak dapat diproses',
};

export function DataRequestOrganizationControl({
  organizations,
  organizationId,
  onOrganizationChange,
}: {
  organizations: PublicOrganization[] | null;
  organizationId: string;
  onOrganizationChange: (value: string) => void;
}) {
  if (organizations === null) {
    return (
      <div data-testid="organizations-loading">
        <Field id="data-request-organization" label="Organisasi tujuan" hint="Tunggu sampai daftar selesai dimuat agar permintaan dapat dirutekan dengan benar.">
          {(aria) => (
            <NativeSelect
              {...aria}
              disabled
              aria-busy="true"
              value=""
              onChange={() => undefined}
            >
              <option value="">Memuat daftar organisasi…</option>
            </NativeSelect>
          )}
        </Field>
      </div>
    );
  }
  if (organizations.length === 0) {
    return (
      <p className="text-body-sm text-ink-muted" data-testid="organizations-unavailable">
        Permintaan akan diteruskan ke pengelola platform bila tidak ada konteks organisasi.
      </p>
    );
  }
  return (
    <div>
      <Field id="data-request-organization" label="Organisasi tujuan" hint="Pilih organisasi yang menerbitkan survei Anda, atau biarkan sebagai permintaan platform.">
        {(aria) => (
          <NativeSelect
            {...aria}
            value={organizationId}
            onChange={(event) => onOrganizationChange(event.target.value)}
          >
            <option value="">Platform Svara / tidak yakin</option>
            {organizations.map((organization) => (
              <option key={organization.id} value={organization.id}>{organization.name}</option>
            ))}
          </NativeSelect>
        )}
      </Field>
    </div>
  );
}

function DataRequestForm({ fixedOrgId, fixedOrgName }: { fixedOrgId?: string | null; fixedOrgName?: string | null }) {
  const [type, setType] = useState('access');
  const [contact, setContact] = useState('');
  const [note, setNote] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [organizations, setOrganizations] = useState<PublicOrganization[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);
  const [result, setResult] = useState<DataRequestSubmission | null>(null);

  useEffect(() => {
    if (fixedOrgId) return;
    let cancelled = false;
    void getPublicOrganizations()
      .then((rows) => {
        if (!cancelled) setOrganizations(rows);
      })
      .catch(() => {
        // Fallback yang disengaja: formulir tetap mengirim permintaan platform-level tanpa pemilih.
        if (!cancelled) setOrganizations([]);
      });
    return () => {
      cancelled = true;
    };
  }, [fixedOrgId]);

  if (result) {
    return (
      <div className="mt-4" data-testid="data-request-success">
        <Banner tone="success" title="Permintaan diterima">
          Simpan kode pelacakan ini baik-baik. Kode hanya ditampilkan sekali dan diperlukan untuk melihat status permintaan.
        </Banner>
        <p className="mt-3 rounded-md border border-n200 bg-n50 p-3 text-center font-mono text-h3 font-bold tracking-wide text-ink" data-testid="tracking-code">
          {result.tracking_code}
        </p>
        <p className="mt-2 text-body-sm text-ink-muted">
          Pengelola akan memverifikasi kontak sebelum menindaklanjuti. Jangan membagikan kode ini kepada pihak lain.
        </p>
      </div>
    );
  }

  const organizationsLoading = !fixedOrgId && organizations === null;

  return (
    <form
      className="mt-5 flex flex-col gap-4 border-t border-n200 pt-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        setContactError(null);
        if (organizationsLoading) {
          setError('Daftar organisasi masih dimuat. Tunggu sebentar sebelum mengirim permintaan.');
          return;
        }
        if (!contact.trim()) {
          setContactError('Kontak wajib diisi agar pengelola dapat memverifikasi dan menindaklanjuti.');
          window.setTimeout(() => document.getElementById('data-request-contact')?.focus(), 0);
          return;
        }
        setBusy(true);
        const routedOrganization = fixedOrgId ?? (organizationId || null);
        void submitDataRequest({
          type,
          contact: contact.trim(),
          note: note.trim() || undefined,
          organization_id: routedOrganization,
        })
          .then((request) => setResult(request))
          .catch((err: unknown) => setError(err instanceof ApiError ? err.message : 'Permintaan tidak dapat dikirim. Coba lagi.'))
          .finally(() => setBusy(false));
      }}
    >
      {fixedOrgId ? (
        <p className="rounded-md bg-n50 px-3 py-2 text-body-sm text-ink" data-testid="fixed-org-context">
          Permintaan ini ditujukan kepada <span className="font-bold">{fixedOrgName ?? 'organisasi pada tautan ini'}</span>.
        </p>
      ) : (
        <DataRequestOrganizationControl
          organizations={organizations}
          organizationId={organizationId}
          onOrganizationChange={setOrganizationId}
        />
      )}
      <div>
        <Field id="data-request-type" label="Jenis permintaan" required>
          {(aria) => (
            <NativeSelect
              {...aria}
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              <option value="access">Akses data</option>
              <option value="correction">Koreksi data</option>
              <option value="withdrawal">Penarikan persetujuan</option>
              <option value="deletion">Penghapusan data</option>
            </NativeSelect>
          )}
        </Field>
      </div>
      <div>
        <Field id="data-request-contact" label="Kontak terverifikasi" hint="Email atau nomor yang dapat dihubungi pengelola." required error={contactError ?? undefined}>
          {(aria) => (
            <TextInput
              {...aria}
              value={contact}
              onChange={(event) => {
                setContact(event.target.value);
                if (contactError) setContactError(null);
              }}
              autoComplete="email"
            />
          )}
        </Field>
      </div>
      <div>
        <Field id="data-request-note" label="Keterangan" hint="Jangan tulis jawaban survei atau data sensitif di sini.">
          {(aria) => (
            <TextArea
              {...aria}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
            />
          )}
        </Field>
      </div>
      {error && <Banner tone="danger" title="Permintaan gagal dikirim">{error}</Banner>}
      <Button type="submit" variant="secondary" block loading={busy} disabled={busy || organizationsLoading}>Kirim permintaan</Button>
    </form>
  );
}

function DataRequestTracker() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [result, setResult] = useState<DataRequestTracking | null>(null);

  return (
    <form
      className="mt-5 flex flex-col gap-4 border-t border-n200 pt-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        setCodeError(null);
        setResult(null);
        if (!code.trim()) {
          setCodeError('Masukkan kode pelacakan yang Anda terima setelah mengirim permintaan.');
          window.setTimeout(() => document.getElementById('data-request-track-code')?.focus(), 0);
          return;
        }
        setBusy(true);
        void trackDataRequest(code.trim())
          .then(setResult)
          .catch(() => setError('Kode pelacakan tidak ditemukan atau sudah tidak berlaku. Periksa kembali penulisannya.'))
          .finally(() => setBusy(false));
      }}
    >
      <Field id="data-request-track-code" label="Lacak status permintaan" hint="Contoh format: TD-XXXX-XXXX." required error={codeError ?? undefined}>
        {(aria) => (
          <TextInput
            {...aria}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              if (codeError) setCodeError(null);
            }}
            autoComplete="off"
            placeholder="TD-XXXX-XXXX"
          />
        )}
      </Field>
      {error && <Banner tone="danger" title="Status tidak ditemukan">{error}</Banner>}
      <div role="status" aria-live="polite" aria-atomic="true">
        {result && (
          <div className="rounded-md border border-n200 bg-n50 p-3" data-testid="tracking-result">
            <p className="text-body-sm text-ink-muted">{DATA_REQUEST_TYPE_LABEL[result.type] ?? result.type}</p>
            <p className="mt-1 text-body font-bold text-ink">{DATA_REQUEST_TRACK_STATUS[result.status] ?? result.status}</p>
            <p className="mt-1 text-caption text-ink-muted">Diajukan {new Date(result.created_at).toLocaleString('id-ID')}</p>
          </div>
        )}
      </div>
      <Button type="submit" variant="secondary" block loading={busy} disabled={busy}>Lacak status</Button>
    </form>
  );
}

type LegalSectionText = { title: string; body: string };
type LegalTocEntry = { id: string; label: string };

/** Anchor stabil untuk section legal; judul tetap menjadi sumber tunggal agar teks hukum tidak digandakan. */
export function legalAnchorId(which: 'privacy' | 'terms', title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${which}-${slug || 'bagian'}`;
}

/** Presentasi daftar isi dipisah agar status aria-current dapat diuji secara deterministik. */
export function LegalTocNav({
  entries,
  activeId,
  ariaLabel,
}: {
  entries: LegalTocEntry[];
  activeId: string | null;
  ariaLabel: string;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className="hidden @4xl/legal:block @4xl/legal:sticky @4xl/legal:top-28 @4xl/legal:self-start"
    >
      <p className="font-mono text-caption font-semibold tracking-mono text-ink-muted">ISI DOKUMEN</p>
      <ul className="mt-3 grid gap-0.5 border-s border-n200">
        {entries.map((entry) => (
          <li key={entry.id}>
            <a
              href={`#${entry.id}`}
              aria-current={activeId === entry.id ? 'location' : undefined}
              className={
                '-ms-px flex min-h-10 items-center border-s-2 py-1 ps-4 text-body-sm no-underline transition-colors duration-150 ' +
                (activeId === entry.id ? 'border-action font-semibold text-ink' : 'border-transparent text-ink-muted hover:text-ink')
              }
            >
              {entry.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/* Scroll-spy mengikuti pola IntegrationDocs: section terakhir yang melintasi 30% viewport menjadi lokasi aktif. */
function LegalToc({ entries, ariaLabel }: { entries: LegalTocEntry[]; ariaLabel: string }) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    const ids = new Set(entries.map((entry) => entry.id));
    const update = () => {
      const line = window.innerHeight * 0.3;
      let found: string | null = null;
      document.querySelectorAll<HTMLElement>('[data-legal-section]').forEach((element) => {
        const id = element.dataset.legalSection ?? null;
        if (id && ids.has(id) && element.getBoundingClientRect().top <= line) found = id;
      });
      setActive(found);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [entries]);
  return <LegalTocNav entries={entries} activeId={active} ariaLabel={ariaLabel} />;
}

function LegalDocumentSection({ which, section }: { which: 'privacy' | 'terms'; section: LegalSectionText }) {
  const id = legalAnchorId(which, section.title);
  return (
    <section data-legal-section={id} aria-labelledby={id} className="border-t border-n200 pt-10">
      <h2 id={id} className="scroll-mt-28 wrap-break-word text-h2 font-semibold tracking-tight text-ink">{section.title}</h2>
      <p className="mt-4 max-w-[68ch] text-pretty text-body text-ink-muted">{section.body}</p>
    </section>
  );
}

function LegalPage({ which, initialOrgPrivacy }: { which: 'privacy' | 'terms'; initialOrgPrivacy?: PublicOrgPrivacy }) {
  const routeId = which;
  const { state } = useScreenState(routeId);
  const { session } = useStore();
  // Pengguna yang sudah masuk tetap berada di chrome ruang kerjanya; halaman legal tidak boleh
  // kembali ke navbar landing. Tamu (belum ada sesi) tetap memakai chrome publik.
  const shellKind = session?.role === 'creator'
    ? 'creator'
    : session?.role === 'admin' || session?.role === 'org_admin'
      ? 'admin'
      : 'public';
  const showDataRequest = !session;
  const isPrivacy = which === 'privacy';
  const title = isPrivacy ? 'Kebijakan privasi' : 'Ketentuan layanan';
  const sections = isPrivacy ? PRIVACY_SECTIONS : TERMS_SECTIONS;
  const subtitle = 'Kebijakan dan ketentuan berlaku untuk seluruh survei pada workspace ini.';
  // UIX-08: kanal kontak deployment dibaca dari server; tidak ada alamat contoh yang ditebak di klien.
  const searchParams = useSearchParams();
  const rawOrgId = isPrivacy ? searchParams.get('org')?.trim() : null;
  const orgId = rawOrgId && /^[A-Za-z0-9_-]{3,80}$/.test(rawOrgId) ? rawOrgId : null;
  const initialForQuery = orgId && initialOrgPrivacy?.organization_id === orgId ? initialOrgPrivacy : null;
  const [contact, setContact] = useState<string | null | undefined>(initialForQuery?.data_request_contact);
  const [orgPrivacy, setOrgPrivacy] = useState<PublicOrgPrivacy | null>(initialForQuery);
  const [orgPrivacyResolved, setOrgPrivacyResolved] = useState(!orgId || initialForQuery !== null);
  useEffect(() => {
    // Kartu permintaan data hanya untuk tamu; pengguna masuk tanpa konteks organisasi tidak perlu
    // memuat kanal kontak yang tidak akan ditampilkan.
    if (!isPrivacy || (session && !orgId)) return;
    let cancelled = false;
    if (orgId && initialOrgPrivacy?.organization_id === orgId) {
      setOrgPrivacy(initialOrgPrivacy);
      setOrgPrivacyResolved(true);
      setContact(initialOrgPrivacy.data_request_contact);
      return;
    }
    setContact(undefined);
    setOrgPrivacy(null);
    setOrgPrivacyResolved(!orgId);
    const load = orgId
      ? getPublicOrgPrivacy(orgId).then((privacy) => {
          if (!cancelled) {
            setOrgPrivacy(privacy);
            setOrgPrivacyResolved(true);
            setContact(privacy.data_request_contact);
          }
        })
      : getPublicPolicy().then((policy) => {
          if (!cancelled) setContact(policy.data_request_contact);
        });
    void load.catch(() => {
      if (!cancelled) {
        setOrgPrivacy(null);
        setOrgPrivacyResolved(true);
        setContact(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isPrivacy, orgId, initialOrgPrivacy, session]);
  const orgPrivacyActive = orgPrivacy?.type === 'text' || orgPrivacy?.type === 'file';
  const orgContextPending = Boolean(orgId && !orgPrivacyResolved);
  const fixedOrgId = orgId && orgPrivacyActive && orgPrivacyResolved ? orgId : null;
  const tocEntries: LegalTocEntry[] = orgPrivacyActive
    ? [{ id: 'legal-org-document', label: 'Dokumen organisasi' }]
    : sections.map((section) => ({ id: legalAnchorId(which, section.title), label: section.title }));

  return (
    <Shell kind={shellKind} title={title} hideHeading>
      <div className="flex flex-col gap-10 pb-16 lg:gap-14">
        <header className="flex flex-col items-start gap-4">
          <p className="rounded-full bg-action-soft px-3 py-1 text-caption font-semibold text-action">Dokumen hukum</p>
          <h1 className="wrap-break-word text-balance text-[clamp(1.85rem,3.8vw,3rem)] font-bold leading-[1.08] tracking-[-0.03em] text-ink">
            {title}
          </h1>
          <p className="max-w-[70ch] text-pretty text-body text-ink-muted">{subtitle}</p>
        </header>

        <StateView routeId={routeId} state={state}>
          <div className="@container/legal">
            <div className="grid gap-10 @4xl/legal:grid-cols-[160px_minmax(0,1fr)] @4xl/legal:gap-4 @6xl/legal:grid-cols-[200px_minmax(0,1fr)] @6xl/legal:gap-6">
              <LegalToc entries={tocEntries} ariaLabel={`Daftar isi ${title}`} />
              <div className={`grid min-w-0 gap-10 ${showDataRequest ? '@4xl/legal:grid-cols-[minmax(0,1fr)_220px] @4xl/legal:gap-4 @6xl/legal:grid-cols-[minmax(0,1fr)_260px] @6xl/legal:gap-6' : ''}`}>
                <div className="flex min-w-0 max-w-[760px] flex-col gap-12">
                  {orgPrivacy?.type === 'text' ? (
                    <section data-legal-section="legal-org-document" aria-labelledby="legal-org-document" className="border-t border-n200 pt-10">
                      <h2 id="legal-org-document" className="scroll-mt-28 wrap-break-word text-h2 font-semibold tracking-tight text-ink">Kebijakan privasi {orgPrivacy.organization_name}</h2>
                      <p className="mt-3 text-caption text-ink-muted">Versi {orgPrivacy.version} · diperbarui {orgPrivacy.updated_at ? new Date(orgPrivacy.updated_at).toLocaleString('id-ID') : '—'}</p>
                      <p className="mt-5 max-w-[68ch] whitespace-pre-wrap text-pretty text-body text-ink-muted">{orgPrivacy.text}</p>
                    </section>
                  ) : orgPrivacy?.type === 'file' ? (
                    <section data-legal-section="legal-org-document" aria-labelledby="legal-org-document" className="border-t border-n200 pt-10">
                      <h2 id="legal-org-document" className="scroll-mt-28 wrap-break-word text-h2 font-semibold tracking-tight text-ink">Kebijakan privasi {orgPrivacy.organization_name}</h2>
                      <p className="mt-4 max-w-[68ch] text-pretty text-body text-ink-muted">
                        Organisasi ini menerbitkan kebijakan privasi sebagai PDF versi {orgPrivacy.version}. Dokumen dibuka di tab baru karena kebijakan keamanan situs tidak mengizinkan penyematan bingkai.
                      </p>
                      <a className="mt-4 inline-flex min-h-[44px] items-center font-medium text-action underline underline-offset-4" href={publicOrgPrivacyFileUrl(orgPrivacy.organization_id)} target="_blank" rel="noreferrer">
                        Buka PDF kebijakan privasi
                      </a>
                      {orgPrivacy.file_available === false && <p className="mt-2 text-body-sm text-danger">Berkas tidak ditemukan di penyimpanan; hubungi kanal kontak organisasi.</p>}
                    </section>
                  ) : (
                    sections.map((section) => (
                      <LegalDocumentSection key={section.title} which={which} section={section} />
                    ))
                  )}
                </div>

                {/* Kanal permintaan data hanya untuk tamu; pengguna yang sudah masuk memakai chrome ruang kerja,
                    sehingga kartu pengendali ini tidak relevan dan tidak ditampilkan. */}
                {showDataRequest && (
                <aside id="kanal-permintaan-data" aria-labelledby="legal-data-request" className="min-w-0 self-start">
                  <Card className="h-fit scroll-mt-28">
                    <h2 id="legal-data-request" className="text-h3 font-bold text-ink">Kanal permintaan data</h2>
                    <p className="mt-3 text-body-sm text-ink-muted">
                      Akses, koreksi, penarikan persetujuan, dan penghapusan melalui kanal pengendali berikut. Verifikasi pemohon dicatat; log tidak memuat jawaban atau token.
                    </p>
                    <p className="mt-3 text-body-sm font-bold text-ink">
                      <ContactChannel
                        contact={contact ?? null}
                        empty={contact === undefined ? 'Memuat kanal kontak…' : 'Kanal kontak pengendali belum ditetapkan.'}
                      />
                    </p>
                    <p className="mt-2 text-caption text-ink-muted">
                      Kanal organisasi yang menerbitkan survei Anda tercatat pada pemberitahuan sebelum item pertama dan dapat dibuka dari tautan survei.
                    </p>
                    {isPrivacy && (
                      <>
                        {orgContextPending ? (
                          <p className="mt-5 text-body-sm text-ink-muted" role="status" aria-live="polite">
                            Memeriksa konteks organisasi…
                          </p>
                        ) : (
                          <DataRequestForm fixedOrgId={fixedOrgId} fixedOrgName={fixedOrgId ? orgPrivacy?.organization_name : undefined} />
                        )}
                        <DataRequestTracker />
                      </>
                    )}
                  </Card>
                </aside>
                )}
              </div>
            </div>
          </div>
        </StateView>
      </div>
    </Shell>
  );
}

export interface PrivacyPageProps {
  initialOrgPrivacy?: PublicOrgPrivacy;
}

export function PrivacyPage(props: PrivacyPageProps) {
  return <LegalPage which="privacy" initialOrgPrivacy={props.initialOrgPrivacy} />;
}
export function TermsPage() { return <LegalPage which="terms" />; }
