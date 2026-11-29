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
  Field,
  PlainLink,
  PolicyLinks,
  SectionTitle,
  TextInput,
} from '../components/ui';
import { StateView, SuccessBanner, ValidationSummary } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { useToast } from '../components/Toast';
import { signIn } from '../lib/store';
import {
  ApiError,
  getPublicOrgPrivacy,
  getPublicOrganizations,
  getPublicPolicy,
  publicOrgPrivacyFileUrl,
  submitDataRequest,
  trackDataRequest,
} from '../lib/api';
import type { PublicOrganizationOption } from '../lib/api';
import { ROUTES, homeForRole } from '../lib/routes';
import type { PublicOrgPrivacy } from '../lib/types';

/* ---------------- Login ---------------- */

export function LoginPage() {
  const { state } = useScreenState('login');
  const router = useRouter();
  const notify = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const formInvalid = !email || !password;

  return (
    <Shell kind="public" title="Masuk ke workspace" chromeless>
      <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        <div className="relative z-10 flex min-w-0 flex-col bg-n0 lg:rounded-tr-lg lg:rounded-br-lg">
          <div className="flex flex-1 flex-col justify-center px-5 pb-12 pt-6 sm:px-8 lg:px-14">
            <div className="mx-auto flex w-full max-w-[360px] flex-col gap-7">
              <div className="flex justify-center">
                <Link href={ROUTES.home} className="inline-flex min-h-[44px] items-center gap-2.5 text-h3 font-bold text-ink">
                  <BrandMark className="size-8" />
                  <span>Svara</span>
                </Link>
              </div>
              <StateView
        routeId="login"
        state={state}
        permissionDetail="Akun ini tidak memiliki peran pengelola."
        emptyAction={<ActionLink to={ROUTES.home}>Kembali ke beranda</ActionLink>}
        conflictTo={ROUTES.creator}
      >
              <div className="flex flex-col gap-5">
            <h1 className="text-center text-h2 font-bold text-ink wrap-break-word">Masuk ke workspace</h1>
            {state === 'success' && <SuccessBanner title="Berhasil masuk">Sesi Anda aktif pada peramban ini.</SuccessBanner>}
            {state === 'validation' && <ValidationSummary items={['Email wajib diisi.', 'Kata sandi wajib diisi.']} />}
            {state === 'expired' && <Banner tone="warning" title="Sesi berakhir">Silakan masuk kembali untuk melanjutkan.</Banner>}
            {state === 'revoked' && <Banner tone="danger" title="Sesi tidak berlaku">Sesi ini sudah dicabut atau tidak lagi berlaku. Silakan masuk kembali.</Banner>}
            {state === 'error' && <Banner tone="danger" title="Tidak dapat masuk">Periksa kembali alamat email dan kata sandi Anda.</Banner>}
            {state === 'loading' && <Banner tone="neutral" title="Memeriksa kredensial">Tombol masuk dinonaktifkan sementara.</Banner>}
            {state === 'permission-denied' && <Banner tone="danger" title="Peran tidak memadai">Akses workspace memerlukan peran pengelola.</Banner>}

            {authError && <Banner tone="danger" title="Tidak dapat masuk">{authError}</Banner>}
            <form
              className="flex flex-col gap-4"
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
                    router.push(homeForRole(session.role));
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
              <Field id="login-password" label="Kata sandi" required>
                {(aria) => (
                  <TextInput
                    {...aria}
                    type="password"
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

              <Button type="submit" block disabled={busy || state === 'loading'} loading={busy || state === 'loading'}>Masuk</Button>
            </form>

            <p className="text-center text-body-sm text-ink-muted">
              Belum punya akun? <PlainLink to={ROUTES.register} className="min-h-[44px]">Daftar</PlainLink>
            </p>

              </div>
            </StateView>
            </div>
          </div>
        </div>

        <div aria-hidden="true" className="relative hidden lg:-ml-4 lg:block">
          {/* Foto: Declan Sun / Unsplash (lisensi Unsplash). */}
          <img
            src="/login-sky.jpg"
            alt=""
            width={1600}
            height={1200}
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover"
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
      <Card>
        <p className="text-body text-ink">Halaman yang Anda cari tidak tersedia.</p>
        <p className="mt-2 text-body-sm text-ink-muted">Periksa kembali alamat tautan. Bila Anda menerima kode undangan survei, buka undangan dengan kode itu.</p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <ActionLink to={ROUTES.home}>Kembali ke beranda</ActionLink>
          <ActionLink to={ROUTES.respondentCode} variant="secondary">Buka undangan</ActionLink>
        </div>
      </Card>
      
    </Shell>
  );
}

/* ---------------- Kebijakan ---------------- */

const PRIVACY_SECTIONS = [
  { title: 'Identitas dan kontak', body: 'Pengendali data adalah organisasi yang menerbitkan survei. Kanal permintaan datanya ditampilkan pada kartu kanal di halaman ini; pemberitahuan tiap survei mencatat kanal organisasi yang sama.' },
  { title: 'Tujuan dan dasar pemrosesan', body: 'Mengumpulkan tanggapan survei untuk diringkas per versi. Dasar pemrosesan, termasuk persetujuan disertai bukti pendukung bila diwajibkan survei, ditetapkan pengendali sebelum data nyata.' },
  { title: 'Kategori data', body: 'Jawaban skala, isian teks singkat, kode acak peserta, waktu pengiriman, dan catatan persetujuan. Tidak meminta nama, tanggal lahir, atau nomor identitas secara default.' },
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



const TYPE_LABELS: Record<string, string> = {
  access: 'Akses data',
  correction: 'Koreksi data',
  withdrawal: 'Penarikan persetujuan',
  deletion: 'Penghapusan data',
};

const TRACK_STATUS_LABELS: Record<string, string> = {
  pending: 'Menunggu verifikasi pengelola',
  in_progress: 'Sedang diproses pengelola',
  handled: 'Selesai ditindaklanjuti',
  rejected: 'Ditolak — pengelola akan menghubungi lewat kontak Anda',
};

function DataRequestTracker() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<{ type: string; status: string; created_at: string } | null>(null);
  return (
    <div className="mt-3">
      <form
        className="flex gap-2"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = code.trim();
          if (!trimmed) return;
          setError(null);
          setFound(null);
          setBusy(true);
          void trackDataRequest(trimmed)
            .then((row) => setFound(row))
            .catch((err: unknown) => setError(err instanceof ApiError ? err.message : 'Status tidak dapat dimuat. Coba lagi.'))
            .finally(() => setBusy(false));
        }}
      >
        <label className="sr-only" htmlFor="tracking-code">Kode pelacakan</label>
        <TextInput
          id="tracking-code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="TD-XXXX-XXXX"
          autoComplete="off"
          className="font-mono"
        />
        <Button type="submit" variant="secondary" loading={busy} disabled={busy || !code.trim()}>Lacak</Button>
      </form>
      {error && <p className="mt-2 text-body-sm text-danger" role="alert">{error}</p>}
      {found && (
        <div className="mt-3 rounded-md border border-n200 bg-n0 p-3" aria-live="polite">
          <p className="text-caption text-ink-muted">
            {TYPE_LABELS[found.type] ?? found.type} · dikirim {new Date(found.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          <p className="mt-1 font-bold">{TRACK_STATUS_LABELS[found.status] ?? found.status}</p>
        </div>
      )}
    </div>
  );
}

function DataRequestForm({ organizationId }: { organizationId?: string | null }) {
  const fixedOrganizationId = organizationId ?? null;
  const [type, setType] = useState('access');
  const [contact, setContact] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ id: string; tracking_code?: string | null } | null>(null);
  const [organizations, setOrganizations] = useState<PublicOrganizationOption[] | null>(null);
  const [organizationsUnavailable, setOrganizationsUnavailable] = useState(false);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState('');

  useEffect(() => {
    if (fixedOrganizationId) return;
    let cancelled = false;
    setOrganizations(null);
    setOrganizationsUnavailable(false);
    void getPublicOrganizations()
      .then((rows) => {
        if (!cancelled) setOrganizations(rows);
      })
      .catch(() => {
        if (!cancelled) setOrganizationsUnavailable(true);
      });
    return () => {
      cancelled = true;
    };
  }, [fixedOrganizationId]);

  const showOrganizationPicker = !fixedOrganizationId
    && !organizationsUnavailable
    && (organizations === null || organizations.length > 0);

  if (result) {
    return (
      <div className="mt-4">
        <Banner tone="success" title="Permintaan diterima">
          Pengelola akan memverifikasi kontak sebelum menindaklanjuti. Log tidak memuat jawaban atau token.
        </Banner>
        {result.tracking_code && (
          <div className="mt-3 rounded-md border border-n200 bg-n0 p-4 text-center">
            <p className="text-caption text-ink-muted">Simpan kode pelacakan ini untuk mengecek status permintaan Anda:</p>
            <p className="mt-1 font-mono text-xl font-bold tracking-widest">{result.tracking_code}</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <form
      className="mt-4 flex flex-col gap-3 border-t border-n200 pt-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        if (!contact.trim()) {
          setError('Kontak wajib diisi agar pengelola dapat memverifikasi dan menindaklanjuti.');
          return;
        }
        setBusy(true);
        const requestedOrganizationId = fixedOrganizationId ?? (selectedOrganizationId || undefined);
        void submitDataRequest({ type, contact: contact.trim(), note: note.trim() || undefined, organization_id: requestedOrganizationId })
          .then((request) => setResult({ id: request.id, tracking_code: request.tracking_code ?? null }))
          .catch((err: unknown) => setError(err instanceof ApiError ? err.message : 'Permintaan tidak dapat dikirim. Coba lagi.'))
          .finally(() => setBusy(false));
      }}
    >
      <div>
        <Field id="data-request-type" label="Jenis permintaan" required>
          {(aria) => (
            <select
              {...aria}
              value={type}
              onChange={(event) => setType(event.target.value)}
              className="min-h-[44px] w-full rounded-md border border-control-border bg-n0 px-3 text-body text-ink"
            >
              <option value="access">Akses data</option>
              <option value="correction">Koreksi data</option>
              <option value="withdrawal">Penarikan persetujuan</option>
              <option value="deletion">Penghapusan data</option>
            </select>
          )}
        </Field>
      </div>
      {showOrganizationPicker && (
        <div>
          <Field
            id="data-request-organization"
            label="Organisasi terkait"
            hint="Pilih organisasi penerbit survei bila Anda mengetahuinya. Bila ragu atau permintaan tidak terkait organisasi, biarkan pilihan awal."
          >
            {(aria) => (
              <select
                {...aria}
                value={selectedOrganizationId}
                onChange={(event) => setSelectedOrganizationId(event.target.value)}
                disabled={organizations === null}
                className="min-h-[44px] w-full rounded-md border border-control-border bg-n0 px-3 text-body text-ink disabled:opacity-60"
              >
                <option value="">
                  {organizations === null ? 'Memuat daftar organisasi…' : 'Tidak tahu / tidak terkait organisasi'}
                </option>
                {(organizations ?? []).map((organization) => (
                  <option key={organization.id} value={organization.id}>{organization.name}</option>
                ))}
              </select>
            )}
          </Field>
        </div>
      )}
      <div>
        <Field id="data-request-contact" label="Kontak terverifikasi" hint="Email atau nomor yang dapat dihubungi pengelola." required>
          {(aria) => (
            <TextInput
              {...aria}
              value={contact}
              onChange={(event) => setContact(event.target.value)}
              autoComplete="email"
            />
          )}
        </Field>
      </div>
      <div>
        <Field id="data-request-note" label="Keterangan" hint="Jangan tulis jawaban survei atau data sensitif di sini.">
          {(aria) => (
            <textarea
              {...aria}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              className="w-full rounded-md border border-control-border bg-n0 px-3 py-2 text-body text-ink"
            />
          )}
        </Field>
      </div>
      {error && <Banner tone="danger" title="Permintaan gagal dikirim">{error}</Banner>}
      <Button type="submit" variant="secondary" block loading={busy} disabled={busy}>Kirim permintaan</Button>
    </form>
  );
}

function LegalPage({ which }: { which: 'privacy' | 'terms' }) {
  const routeId = which;
  const { state } = useScreenState(routeId);
  const isPrivacy = which === 'privacy';
  const title = isPrivacy ? 'Kebijakan privasi' : 'Ketentuan layanan';
  const sections = isPrivacy ? PRIVACY_SECTIONS : TERMS_SECTIONS;
  // UIX-08: kanal kontak deployment dibaca dari server; tidak ada alamat contoh yang ditebak di klien.
  const [contact, setContact] = useState<string | null | undefined>(undefined);
  // Kebijakan privasi per organisasi: tautan dari halaman survei organisasi membawa ?org=<id>;
  // tanpa parameter, atau bila organisasi belum menerbitkan dokumen, tampil kebijakan platform.
  const searchParams = useSearchParams();
  const orgId = isPrivacy ? (searchParams.get('org') ?? '').trim() : '';
  const [orgDoc, setOrgDoc] = useState<PublicOrgPrivacy | null | undefined>(undefined);
  useEffect(() => {
    if (!isPrivacy || !orgId) {
      setOrgDoc(undefined);
      return;
    }
    let cancelled = false;
    setOrgDoc(undefined);
    void getPublicOrgPrivacy(orgId)
      .then((doc) => {
        if (!cancelled) setOrgDoc(doc);
      })
      .catch(() => {
        if (!cancelled) setOrgDoc(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isPrivacy, orgId]);
  useEffect(() => {
    if (!isPrivacy) return;
    let cancelled = false;
    void getPublicPolicy()
      .then((policy) => {
        if (!cancelled) setContact(policy.data_request_contact);
      })
      .catch(() => {
        if (!cancelled) setContact(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isPrivacy]);
  const orgDocActive = Boolean(orgId && orgDoc && orgDoc.type !== 'none');
  const orgContextPending = Boolean(isPrivacy && orgId && orgDoc === undefined);
  const orgTitle = orgDocActive && orgDoc ? `Kebijakan privasi — ${orgDoc.organization_name}` : title;

  return (
    <Shell
      kind="public"
      title={orgTitle}
      subtitle={orgDocActive && orgDoc
        ? `Dokumen ini diterbitkan oleh ${orgDoc.organization_name} untuk survei yang mereka selenggarakan di workspace ini.`
        : 'Kebijakan dan ketentuan berlaku untuk seluruh survei pada workspace ini.'}
    >
      <StateView routeId={routeId} state={state}>
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div className="flex flex-col gap-6">
            {orgDocActive && orgDoc ? (
              orgDoc.type === 'text' ? (
                <section aria-label={`Kebijakan privasi ${orgDoc.organization_name}`}>
                  {(orgDoc.text ?? '').split(/\n\s*\n/u).filter((block) => block.trim()).map((block, index) => (
                    <p key={index} className="mt-2 max-w-[70ch] whitespace-pre-line text-body text-ink-muted">{block.trim()}</p>
                  ))}
                </section>
              ) : (
                <section aria-label={`Berkas kebijakan privasi ${orgDoc.organization_name}`} className="flex flex-col gap-3">
                  <p className="max-w-[70ch] text-body text-ink-muted">
                    {orgDoc.organization_name} menerbitkan kebijakan privasi sebagai berkas PDF
                    {orgDoc.file_name ? ` (${orgDoc.file_name})` : ''}.
                  </p>
                  <div className="flex flex-wrap gap-4">
                    {/* Berkas dibuka di tab baru lewat tautan biasa, bukan iframe atau router: respons API disetel X-Frame-Options/frame-ancestors 'none' dan rute /api bukan halaman Next. */}
                    <a
                      href={publicOrgPrivacyFileUrl(orgDoc.organization_id)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[44px] items-center font-bold text-action underline underline-offset-2 hover:text-action-dark"
                    >
                      Buka berkas PDF
                    </a>
                  </div>
                </section>
              )
            ) : (
              sections.map((section) => (
                <section key={section.title} aria-labelledby={`legal-${section.title.replace(/\s/g, '-')}`}>
                  <h2 id={`legal-${section.title.replace(/\s/g, '-')}`} className="text-h3 font-bold text-ink">{section.title}</h2>
                  <p className="mt-2 max-w-[70ch] text-body text-ink-muted">{section.body}</p>
                </section>
              ))
            )}
            <PolicyLinks className="border-t border-n200 pt-4" privacyTo={orgId ? `/privacy?org=${encodeURIComponent(orgId)}` : '/privacy'} />
          </div>
          <Card className="h-fit">
            <SectionTitle>Kanal permintaan data</SectionTitle>
            <p className="mt-2 text-body-sm text-ink-muted">
              Akses, koreksi, penarikan persetujuan, dan penghapusan melalui kanal pengendali berikut. Verifikasi pemohon dicatat; log tidak memuat jawaban atau token.
            </p>
            <p className="mt-2 text-body-sm font-bold text-ink">
              <ContactChannel
                contact={contact ?? null}
                empty={contact === undefined ? 'Memuat kanal kontak…' : 'Kanal kontak pengendali belum ditetapkan.'}
              />
            </p>
            <p className="mt-1 text-caption text-ink-muted">
              Jika halaman ini tidak dibuka dari tautan survei organisasi, pilih organisasi pada formulir bila Anda mengetahuinya. Bila ragu, kirim tanpa memilih; pengelola platform akan meminta klarifikasi bila perlu.
            </p>
            <div className="mt-3 flex flex-col gap-2">
              <PlainLink to={isPrivacy ? ROUTES.terms : ROUTES.privacy}>
                {isPrivacy ? 'Ketentuan layanan' : 'Kebijakan privasi'}
              </PlainLink>
              <PlainLink to={ROUTES.home}>Beranda</PlainLink>
            </div>
            {isPrivacy && !orgContextPending && <DataRequestForm organizationId={orgDocActive ? orgId : null} />}
            <div className="mt-4 border-t border-n200 pt-3">
              <p className="text-body-sm font-bold">Sudah mengirim permintaan?</p>
              <p className="text-caption text-ink-muted">Masukkan kode pelacakan yang Anda terima setelah mengirim permintaan.</p>
              <DataRequestTracker />
            </div>
          </Card>
        </div>
      </StateView>
      
    </Shell>
  );
}

export function PrivacyPage() { return <LegalPage which="privacy" />; }
export function TermsPage() { return <LegalPage which="terms" />; }
