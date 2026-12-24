'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowLeft as ArrowLeftRune } from 'runeicons-react/icons/ArrowLeft';
import { ArrowRight as ArrowRightRune } from 'runeicons-react/icons/ArrowRight';
import { ChevronDown as ChevronDownRune } from 'runeicons-react/icons/ChevronDown';
import { Copy as CopyRune } from 'runeicons-react/icons/Copy';
import { withIconClass } from '../components/rune-icon';
import { UploadLocal } from '../components/icons-local';
import { Shell } from '../components/Shell';
import {
  ActionLink,
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  Code,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  PlainLink,
  ContactChannel,
  SectionTitle,
  TextArea,
  TextInput,
} from '../components/ui';
import { focusMain } from '../components/ui/return-focus';
import { StateView, SuccessBanner } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { ROUTES, privacyRouteForOrganization } from '../lib/routes';
import { useToast } from '../components/Toast';
import { GuardianEvidenceSummary } from '../components/GuardianEvidence';
import { formatBytes, formatPlainDate, formatWIB } from '../lib/summary';
import { QuestionChoiceOptions, QuestionHeading, QuestionHint, SURVEY_TITLE_CLASS, SurveySectionHeader, groupQuestionsBySection } from '../components/survey-render';
import { RichText } from '../components/RichText';
import { SURVEY_BANNER_CLASS, SurveyImageFigure } from '../components/SurveyImage';
import { RespondentIdentity } from '../components/RespondentIdentity';
import { FeedbackPopup } from '../components/FeedbackPopup';
import { CONSENT_BASIS_LABEL, RECEIPT_STATUS_LABEL } from '../lib/labels';
import {
  attemptGateNeeded,
  clearFlowEntry,
  completeSubmission,
  consumeFeedbackHandoff,
  consumeFeedbackPending,
  clearRespondentIdentity,
  discardAttempt,
  hasDraft,
  hasUnsentAttempt,
  invalidateConsent,
  markConsentRenewal,
  markFeedbackPending,
  markFlowEntry,
  markSurveyUpdated,
  markSurveyUpdatedQuestions,
  consumeConsentRenewal,
  consumeSurveyUpdated,
  consumeSurveyUpdatedQuestions,
  readConsent,
  readReceipt,
  saveReceipt,
  submissionKey,
  updateConsentVersion,
  useDraft,
  writeConsent,
  writeRespondentIdentity,
  useRespondentIdentity,
  type DraftValue,
  type FeedbackIdentity,
  type StoredReceipt,
} from '../lib/draft';
import {
  ApiError,
  createConsent,
  getReceipt,
  publicContext,
  publicForm,
  submitResponse,
  type AnswerPayload,
  type ConsentPayload,
  publicSurveyImageUrl,
  type PublicContextData,
  type ReceiptData,
} from '../lib/api';
import { isDemoSurveyToken } from '../lib/demo-survey';
import { identityDisplayValue, identityFieldLabel, identityPayload, validateIdentity, type IdentityDraft, type IdentityFields } from '../lib/respondent-identity';
import { legacyNamelessRetry, visibleIdentityFields } from '../../server/identity-schema';

/** Batas unggahan bukti pendukung sama dengan server: 5 MB dan empat jenis berkas. */
const ArrowLeft = withIconClass(ArrowLeftRune);
const ArrowRight = withIconClass(ArrowRightRune);
const ChevronDown = withIconClass(ChevronDownRune);
const CopyIcon = withIconClass(CopyRune);
const Upload = withIconClass(UploadLocal);

const GUARDIAN_FILE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

function PublicSurveyBanner({ token, images }: { token: string; images?: PublicContextData['images'] }) {
  const banner = images?.find((image) => image.owner_type === 'survey' && image.owner_key === 'banner');
  if (!banner) return null;
  return (
    <SurveyImageFigure
      image={banner}
      src={publicSurveyImageUrl(token, banner.id)}
      className={SURVEY_BANNER_CLASS}
      fallbackAlt="Banner survei"
      priority
    />
  );
}
const GUARDIAN_FILE_MAX_BYTES = 5 * 1024 * 1024;

function guardianFileProblem(file: File): string | null {
  if (file.type && !GUARDIAN_FILE_MIME.has(file.type)) return 'Pilih berkas JPG, PNG, WebP, atau PDF.';
  if (file.size > GUARDIAN_FILE_MAX_BYTES) return 'Berkas melebihi 5 MB. Pilih berkas yang lebih kecil.';
  if (file.size === 0) return 'Berkas kosong. Pilih berkas lain.';
  return null;
}

interface PublicPage {
  token: string;
  ctx: PublicContextData | null;
  loading: boolean;
  loadError: Error | null;
  reload: () => void;
}

function usePublicPage(token: string, view: 'intro' | 'form' | 'review' = 'intro', initialContext?: PublicContextData): PublicPage {
  const [ctx, setCtx] = useState<PublicContextData | null>(initialContext ?? null);
  const [loading, setLoading] = useState(!initialContext);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    const consent = view === 'intro' ? null : readConsent(token);
    const request = consent && view !== 'intro' ? publicForm(token, consent.consent_id, view, consent.consent_version) : publicContext(token);
    void request
      .then((data) => {
        if (!cancelled) setCtx(data);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          // Penolakan persetujuan bersifat final untuk consent yang dikirim: buang consent basinya
          // (draft tetap utuh) agar pengantar tidak lagi meneruskan responden ke formulir yang menolaknya.
          if (view !== 'intro') discardRejectedConsent(token, error);
          setCtx(null);
          setLoadError(error instanceof Error ? error : new Error('Tautan tidak dapat dimuat.'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, view, reloadCount]);

  return { token, ctx, loading, loadError, reload: () => setReloadCount((count) => count + 1) };
}

function isInvitationUsed(ctx: PublicContextData): boolean {
  return ctx.state === 'used' || ctx.invitation?.status === 'used';
}

/** Tautan privasi kontekstual responden; survei personal tetap memakai dokumen platform generik. */
export function privacyRouteForContext(ctx: PublicContextData): string {
  const organizationId = ctx.survey.organization_id;
  return organizationId ? privacyRouteForOrganization(organizationId) : ROUTES.privacy;
}

function RespondentPolicyLinks({ privacyHref }: { privacyHref: string }) {
  return (
    <nav aria-label="Dokumen legal" className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-n200 pt-3">
      {[
        { label: 'Kebijakan privasi', to: privacyHref },
        { label: 'Ketentuan layanan', to: ROUTES.terms },
      ].map(({ label, to }) => (
        <PlainLink
          key={label}
          to={to}
          className="min-h-11 text-body-sm font-medium text-ink underline decoration-1 underline-offset-4 hover:text-action"
        >
          {label}
        </PlainLink>
      ))}
    </nav>
  );
}

function serverState(ctx: PublicContextData): 'default' | 'closed' | 'expired' | 'revoked' {
  if (ctx.state === 'active' || ctx.state === 'used') return 'default';
  return ctx.state;
}

function PublicLoading({ hideFooter = false }: { hideFooter?: boolean }) {
  return (
    <Shell kind="respondent" title="Memuat tautan" hideFooter={hideFooter}>
      <Card>
        <LoadingState label="Memeriksa tautan dan versi…" rows={2} />
      </Card>
    </Shell>
  );
}

interface LoadFailure {
  title: string;
  detail: string;
  retry?: boolean;
  next?: 'intro' | 'receipt';
}

const EXPIRED_DETAIL = 'Masa berlaku tautan ini sudah habis. Minta tautan baru dari pengelola survei.';

/** Tautan yang tidak lagi menerima jawaban, beserta langkah berikutnya bagi responden. */
const BLOCKED_DETAIL: Record<string, string> = {
  link_revoked: 'Tautan ini sudah dinonaktifkan. Minta tautan baru dari pengelola survei.',
  link_expired: EXPIRED_DETAIL,
  submission_revoked: 'Undangan ini sudah dicabut. Minta undangan baru dari pengelola survei.',
  submission_expired: EXPIRED_DETAIL,
  submission_closed: 'Survei ini sudah ditutup dan tidak menerima jawaban baru. Hubungi pengelola survei bila Anda masih perlu mengisinya.',
};

/** Bukti hanya bisa dibuka dari tab yang mengirimnya, jadi tautannya hanya tampil bila bukti ada di tab ini. */
function StoredReceiptLink({ token }: { token: string }) {
  const [stored] = useState(() => readReceipt(token) !== null);
  return stored ? <ActionLink to={ROUTES.respondentReceipt(token)}>Lihat bukti pengiriman</ActionLink> : null;
}

function OrganizerContact({ contact }: { contact: string | null }) {
  return contact?.trim() ? <p className="mt-2">Kontak pengelola: <ContactChannel contact={contact} /></p> : null;
}

function UsedInviteNotice({ token, contact }: { token: string; contact: string | null }) {
  return (
    <Banner tone="warning" title="Undangan sudah dipakai">
      <p>Undangan ini sudah dipakai untuk mengirim jawaban. Bila bukan Anda yang mengirimnya, hubungi pengelola survei.</p>
      <OrganizerContact contact={contact} />
      <div className="mt-3 empty:hidden"><StoredReceiptLink token={token} /></div>
    </Banner>
  );
}

const CONSENT_CODES = new Set([
  'consent_required', 'consent_context_mismatch', 'consent_already_used', 'consent_expired', 'guardian_evidence_required',
  'consent_renewal_required',
]);

export function isSurveyUpdatedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.code === 'survey_updated';
}

export function isConsentRenewalError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.code === 'consent_renewal_required';
}

/**
 * Penolakan persetujuan oleh server bersifat final untuk consent lokal ini: consent yang sama tidak akan
 * pernah diterima lagi, jadi consent basi dibuang — draft jawaban dan kunci kirim tidak ikut dihapus.
 * Tanpa ini pengantar menganggap consent lokal masih sah dan meneruskan responden langsung ke formulir,
 * yang menolaknya lagi, sehingga responden terjebak bolak-balik kecuali membuang seluruh isiannya.
 * Untuk pembaruan pemberitahuan penanda pembaruan ikut dipasang agar persetujuan ulang mempertahankan draft.
 * Mengembalikan true bila galatnya memang penolakan persetujuan; galat lain (jaringan, survey_updated) tidak menyentuh consent.
 */
export function discardRejectedConsent(token: string, error: unknown): boolean {
  if (!(error instanceof ApiError) || !CONSENT_CODES.has(error.code)) return false;
  invalidateConsent(token);
  if (isConsentRenewalError(error)) {
    if (error.details && typeof error.details === 'object' && 'identity_changed' in error.details && error.details.identity_changed === true) {
      clearRespondentIdentity(token);
    }
    markConsentRenewal(token);
  }
  return true;
}

function apiCodeList(error: ApiError, key: string): string[] {
  if (!error.details || typeof error.details !== 'object') return [];
  const value = (error.details as Record<string, unknown>)[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** Siapkan draft/consent lokal sebelum alih rute; jawaban tidak dibuang pada pembaruan survei. */
export async function prepareUpdatedSurveyRedirect(token: string, error: unknown): Promise<'form' | 'intro' | null> {
  if (isSurveyUpdatedError(error)) {
    const latest = await publicContext(token);
    updateConsentVersion(token, latest.consent_version);
    const apiError = error as ApiError;
    markSurveyUpdated(token);
    markSurveyUpdatedQuestions(token, {
      changed: apiCodeList(apiError, 'changed_question_codes'),
      added: apiCodeList(apiError, 'new_question_codes'),
    });
    markFlowEntry(token);
    return 'form';
  }
  if (isConsentRenewalError(error)) {
    // Consent lintas versi yang ditolak tidak akan pernah berlaku lagi: buang consent basinya
    // (bukan draftnya) dan pasang penanda agar persetujuan ulang di pengantar mempertahankan isian.
    discardRejectedConsent(token, error);
    markFlowEntry(token);
    return 'intro';
  }
  return null;
}

/** UIX-07: hanya gangguan jaringan atau server sementara yang ditawari "Coba lagi"; status tautan final tidak. */
function loadFailure(error: Error): LoadFailure {
  if (!(error instanceof ApiError) || error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500) {
    return {
      title: 'Gangguan koneksi atau server',
      detail: 'Periksa koneksi internet Anda, lalu coba lagi.',
      retry: true,
    };
  }
  if (error.status === 404) {
    return {
      title: 'Tautan tidak dikenal',
      detail: 'Alamat ini tidak cocok dengan survei mana pun. Periksa kembali tautannya atau minta tautan baru dari pengelola survei.',
    };
  }
  const blockedDetail = BLOCKED_DETAIL[error.code];
  if (blockedDetail) return { title: 'Tautan sudah tidak aktif', detail: blockedDetail };
  if (error.code === 'submission_used') {
    return {
      title: 'Undangan sudah dipakai',
      detail: 'Undangan ini sudah dipakai untuk mengirim jawaban. Bila bukan Anda yang mengirimnya, hubungi pengelola survei.',
      next: 'receipt',
    };
  }
  if (CONSENT_CODES.has(error.code)) {
    return {
      title: 'Persetujuan perlu dicatat ulang',
      detail: 'Persetujuan untuk sesi ini tidak berlaku lagi. Buka pengantar, baca pemberitahuan, lalu setujui kembali untuk melanjutkan.',
      next: 'intro',
    };
  }
  return {
    title: 'Tautan tidak dapat dibuka',
    detail: 'Tautan ini tidak dapat dipakai saat ini. Hubungi pengelola survei bila Anda yakin tautannya benar.',
  };
}

export function PublicLoadError({ token, error, onRetry, hideFooter = false }: { token: string; error: Error; onRetry: () => void; hideFooter?: boolean }) {
  const failure = loadFailure(error);
  return (
    <Shell kind="respondent" title={failure.retry ? 'Survei belum dapat dimuat' : 'Tautan tidak dapat dibuka'} hideFooter={hideFooter} hideProgress>
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4">
        <ErrorState title={failure.title} detail={failure.detail} />
        <div className="flex flex-wrap gap-3">
          {failure.retry && <Button onClick={onRetry}>Coba lagi</Button>}
          {failure.next === 'intro' && <ActionLink to={ROUTES.respondentIntro(token)}>Buka pengantar</ActionLink>}
          {failure.next === 'receipt' && <StoredReceiptLink token={token} />}
          <ActionLink to={ROUTES.home} variant="secondary">Kembali ke beranda</ActionLink>
        </div>
      </div>
    </Shell>
  );
}

function MissingToken({ hideFooter = false }: { hideFooter?: boolean }) {
  return (
    <Shell kind="respondent" title="Tautan tidak dikenal" hideFooter={hideFooter} hideProgress>
      <div className="mx-auto w-full max-w-[720px]">
        <EmptyState
          title="Tautan tidak dikenal"
          action={<ActionLink to={ROUTES.home} variant="secondary">Kembali ke beranda</ActionLink>}
        >
          Alamat ini tidak cocok dengan survei mana pun. Periksa lagi tautannya atau minta tautan baru dari pembuat survei.
        </EmptyState>
      </div>
    </Shell>
  );
}

/* ---------------- Pengantar + notice ---------------- */

/** `unsent`: tab menyimpan isian token ini yang belum dikirim dan responden belum memilih; `resumed`: memilih melanjutkan. */
export type IntroAttempt = 'none' | 'unsent' | 'resumed';

export function IntroPage({ token }: { token: string }) {
  const { ctx, loading, loadError, reload } = usePublicPage(token);
  // Dibaca dari penyimpanan tab sesudah mount; disimpan di sini agar pilihan responden bertahan saat konteks dimuat ulang.
  const [attempt, setAttempt] = useState<IntroAttempt | null>(null);

  useEffect(() => {
    setAttempt(hasUnsentAttempt(token) ? 'unsent' : 'none');
  }, [token]);

  if (loading || attempt === null) return <PublicLoading />;
  if (loadError) return <PublicLoadError token={token} error={loadError} onRetry={reload} />;
  if (!ctx) return <MissingToken />;
  return (
    <IntroView
      token={token}
      ctx={ctx}
      attempt={attempt}
      onChoose={(choice) => setAttempt(choice === 'resume' ? 'resumed' : 'none')}
      reload={reload}
    />
  );
}

/**
 * SEC-07/BF-08: isian yang ditinggalkan sebelum bukti tidak diteruskan diam-diam ke orang berikutnya di tab yang sama.
 * "Mulai sebagai responden baru" menghapus persetujuan, draft, dan kunci kirim token ini; "Lanjutkan" mempertahankannya
 * sehingga retry identik sebelum bukti tetap memakai kunci yang sama.
 */
export function UnsentAttemptChoice({ token, onChoose }: { token: string; onChoose: (choice: 'resume' | 'restart') => void }) {
  const [confirming, setConfirming] = useState(false);

  const restart = () => {
    setConfirming(false);
    discardAttempt(token);
    onChoose('restart');
  };

  return (
    <UnsentAttemptChoiceView
      confirming={confirming}
      onResume={() => {
        // Tombol ini hilang bersama pilihannya; tanpa ini fokus jatuh ke body.
        focusMain();
        onChoose('resume');
      }}
      onRequestRestart={() => {
        // Persetujuan atau kunci kirim saja tidak memuat jawaban, jadi tidak perlu konfirmasi.
        if (hasDraft(token)) setConfirming(true);
        else restart();
      }}
      onCancelRestart={() => setConfirming(false)}
      onConfirmRestart={restart}
    />
  );
}

export function UnsentAttemptChoiceView({
  confirming,
  onResume,
  onRequestRestart,
  onCancelRestart,
  onConfirmRestart,
}: {
  confirming: boolean;
  onResume: () => void;
  onRequestRestart: () => void;
  onCancelRestart: () => void;
  onConfirmRestart: () => void;
}) {
  return (
    <>
      <Card className="flex flex-col gap-3">
        <SectionTitle>Ada isian yang belum dikirim</SectionTitle>
        <p className="text-body-sm text-ink-muted">
          Draf isian untuk survei ini tersimpan di perangkat ini dan belum terkirim. Lanjutkan isian itu, atau mulai
          sebagai responden baru untuk menghapusnya.
        </p>
        {/* Urutan DOM mengikuti urutan visual mobile (aksi utama di atas); di desktop row-reverse + justify-end
            mengembalikan susunan visual semula (rapat kiri) sehingga urutan fokus keyboard tidak terbalik. */}
        <div className="flex flex-col gap-2 sm:flex-row-reverse sm:items-center sm:justify-end">
          <Button weight="medium" className="w-full px-4 text-body-sm sm:w-auto" onClick={onResume}>
            Lanjutkan isian sebelumnya
          </Button>
          <Button variant="secondary" weight="medium" className="w-full px-4 text-body-sm text-ink sm:w-auto" onClick={onRequestRestart}>
            Mulai sebagai responden baru
          </Button>
        </div>
      </Card>
      <ConfirmDialog
        open={confirming}
        title="Hapus isian yang belum dikirim?"
        detail="Draf untuk survei ini akan dihapus dari perangkat ini dan tidak bisa dipulihkan. Isian yang sudah terkirim tidak terpengaruh."
        confirmLabel="Hapus isian"
        onClose={onCancelRestart}
        onConfirm={onConfirmRestart}
      />
    </>
  );
}


function NoticeDetailsAccordion({ notice }: { notice: { module15_usage: string; retention_text: string; recipients: string; child_data_text: string; cross_border_text: string } }) {
  const [open, setOpen] = useState(false);
  // Konten hanya ada di DOM saat terbuka atau sedang menjalankan transisi tutup;
  // setelah benar-benar tertutup ia keluar dari accessibility tree.
  const [detailsMounted, setDetailsMounted] = useState(false);
  const openFrame = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (openFrame.current !== null) window.cancelAnimationFrame(openFrame.current);
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
  }, []);

  const finishClose = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setDetailsMounted(false);
  };

  const toggle = () => {
    if (open || openFrame.current !== null) {
      if (openFrame.current !== null) {
        window.cancelAnimationFrame(openFrame.current);
        openFrame.current = null;
      }
      setOpen(false);
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
      // Cadangan bila transitionend tidak terpancar; durasi sedikit di atas --duration-base (200ms).
      closeTimer.current = window.setTimeout(finishClose, 220);
      return;
    }

    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setDetailsMounted(true);
    if (openFrame.current !== null) window.cancelAnimationFrame(openFrame.current);
    // Dua frame: pertama memasang grid-rows-[0fr], kedua mengubahnya ke 1fr agar transisi pemilik desain tetap terlihat.
    openFrame.current = window.requestAnimationFrame(() => {
      openFrame.current = window.requestAnimationFrame(() => {
        setOpen(true);
        openFrame.current = null;
      });
    });
  };

  return (
    <div className="mt-4 rounded-xl border border-n200">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsMounted ? 'survey-notice-details' : undefined}
        onClick={toggle}
        className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-body-sm font-medium text-ink outline-none focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring,var(--color-action))]"
      >
        <span>Lihat rincian penggunaan data</span>
        <ChevronDown
          aria-hidden="true"
          className={`size-4 shrink-0 text-ink-muted transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {detailsMounted && (
        <div
          id="survey-notice-details"
          aria-hidden={!open}
          onTransitionEnd={(event) => {
            if (!open && event.propertyName === 'grid-template-rows') finishClose();
          }}
          className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
        >
          <div className="overflow-hidden">
            <dl className="divide-y divide-n200 border-t border-n200 px-4">
              {[
                ['Penerusan data ke pihak lain', notice.module15_usage],
                ['Masa simpan data', notice.retention_text],
                ['Penerima data', notice.recipients],
                ['Persetujuan dengan bukti pendukung', notice.child_data_text],
                ['Transfer lintas negara', notice.cross_border_text],
              ].map(([term, detail]) => (
                <div key={term} className="py-3">
                  <dt className="text-body-sm font-semibold text-ink">{term}</dt>
                  <dd className="mt-1 wrap-break-word text-body-sm text-ink-muted">{detail}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
/** Bagian pemberitahuan penggunaan data pada pengantar responden; dipakai ulang oleh pratinjau creator. */
export function RespondentNoticeSection({ notice, contact, privacyHref, identity }: { notice: { version: string; effective_date: string; data_categories: string; purpose: string; rights: string; module15_usage: string; retention_text: string; recipients: string; child_data_text: string; cross_border_text: string }; contact: string | null; privacyHref: string; identity?: IdentityFields }) {
  const fields = identity ? visibleIdentityFields(identity) : [];
  return (
  <section aria-labelledby="survey-notice-title" className="rounded-2xl border border-n200 bg-n0 p-5 sm:p-7">
    <div>
      <h2 id="survey-notice-title" className="text-h3 font-bold text-ink">Penggunaan data Anda</h2>
      <p className="mt-1 text-caption text-ink-muted">Pemberitahuan versi {notice.version} · berlaku {formatPlainDate(notice.effective_date)}</p>
    </div>
    <dl className="mt-5 grid gap-x-6 gap-y-4 border-t border-n200 pt-4 sm:grid-cols-2">
      <div className="min-w-0">
        <dt className="text-body-sm font-semibold text-ink">Data yang dikumpulkan</dt>
        {identity?.identity_schema && (
          <dd className="mt-1 wrap-anywhere text-body-sm text-ink">
            {fields.length ? `Kolom identitas pada formulir ini: ${fields.map(({ label, mode }) => `${label} (${mode === 'required' ? 'wajib' : 'opsional'})`).join(', ')}.` : 'Formulir ini tidak meminta identitas responden.'}
          </dd>
        )}
        <dd className="mt-1 wrap-break-word text-body-sm text-ink-muted">{identity?.identity_schema && 'Keterangan kebijakan umum (tidak semua kategori berlaku untuk survei ini): '}{notice.data_categories}</dd>
        {identity && !identity.identity_schema && <dd className="mt-1 text-body-sm text-ink-muted">Identitas: nama dan email (wajib){identity.identity_gender_enabled ? ', jenis kelamin (opsional)' : ''}{identity.identity_age_enabled ? ', usia (opsional)' : ''}.</dd>}
      </div>
      <div className="min-w-0">
        <dt className="text-body-sm font-semibold text-ink">Untuk apa data digunakan</dt>
        <dd className="mt-1 wrap-break-word text-body-sm text-ink-muted">{notice.purpose}</dd>
      </div>
      <div className="min-w-0 border-t border-n100 pt-4 sm:col-span-2">
        <dt className="text-body-sm font-semibold text-ink">Hak dan kontak Anda</dt>
        <dd className="mt-1 wrap-break-word text-body-sm text-ink-muted">
          <p>{notice.rights}</p>
          <p className="mt-1.5 wrap-anywhere">
            <ContactChannel contact={contact} empty="Hubungi pengelola survei melalui kanal resmi organisasi." />
          </p>
        </dd>
      </div>
    </dl>
    <NoticeDetailsAccordion notice={notice} />
    <RespondentPolicyLinks privacyHref={privacyHref} />
  </section>
  );
}

/** Label pernyataan kelayakan pada blok persetujuan; satu sumber untuk responden dan pratinjau. */
export function consentEligibilityLabel(isInvitation: boolean): string {
  return isInvitation ? 'Saya adalah penerima undangan survei ini.' : 'Saya termasuk peserta yang dituju oleh survei ini.';
}

/** Label persetujuan utama; satu sumber untuk responden dan pratinjau. */
export const CONSENT_MAIN_LABEL = 'Saya sudah membaca pemberitahuan dan setuju jawaban saya digunakan untuk tujuan survei ini.';

/**
 * Pratinjau baca-saja langkah pengantar sebagaimana dilihat responden: penyelenggara, pemberitahuan
 * penggunaan data, dan blok persetujuan nonaktif. Tidak ada unggah maupun pencatatan persetujuan.
 */
export function RespondentIntroPreview({
  title,
  purpose,
  organizer,
  organizationScoped,
  objectLabel,
  notice,
  contact,
  guardianRequired,
  privacyHref,
  identity,
}: {
  title: string;
  purpose: string;
  organizer: string | null;
  organizationScoped: boolean;
  objectLabel: string;
  notice: Parameters<typeof RespondentNoticeSection>[0]['notice'];
  contact: string | null;
  guardianRequired: boolean;
  privacyHref: string;
  identity: IdentityFields;
}) {
  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <section aria-label="Kartu pengantar" className="@container rounded-2xl border border-n200 bg-n0 p-5 sm:p-8">
        <p className={SURVEY_TITLE_CLASS}>{title}</p>
        {purpose.trim() && <RichText value={purpose} className="mt-3 max-w-[58ch] text-body text-ink-muted" />}
        <dl className="mt-5 grid gap-x-6 gap-y-3 border-t border-n200 pt-4 text-body-sm sm:grid-cols-3">
          {organizer && (
            <div className="min-w-0">
              <dt className="text-caption font-bold text-ink-muted">{organizationScoped ? 'Penyelenggara' : 'Pengendali data'}</dt>
              <dd className="mt-0.5 wrap-break-word font-semibold text-ink">{organizer}</dd>
            </div>
          )}
          <div className="min-w-0">
            <dt className="text-caption font-bold text-ink-muted">Jenis akses</dt>
            <dd className="mt-0.5 wrap-break-word font-semibold text-ink">Tautan umum</dd>
          </div>
          {guardianRequired && (
            <div className="min-w-0">
              <dt className="text-caption font-bold text-ink-muted">Bukti pendukung</dt>
              <dd className="mt-0.5 wrap-break-word font-semibold text-ink">Wajib diunggah</dd>
            </div>
          )}
          {objectLabel.trim() && (
            <div className="min-w-0">
              <dt className="text-caption font-bold text-ink-muted">Objek survei</dt>
              <dd className="mt-0.5 wrap-break-word font-semibold text-ink">{objectLabel}</dd>
            </div>
          )}
        </dl>
      </section>
      <RespondentNoticeSection notice={notice} contact={contact} privacyHref={privacyHref} identity={identity} />
      <section aria-label="Persetujuan" className="overflow-hidden rounded-2xl border border-n200 bg-n0">
        <div className="flex flex-col gap-4 p-5 sm:p-7">
          <p className="text-h3 font-bold text-ink">Persetujuan</p>
          <div className="grid gap-2">
            {[consentEligibilityLabel(false), CONSENT_MAIN_LABEL].map((label) => (
              <div key={label} className="rounded-xl border border-n200 px-3 py-1.5">
                <span className="flex min-h-[44px] items-center gap-2 text-body-sm text-ink-muted">
                  <input type="checkbox" disabled aria-hidden="true" tabIndex={-1} className="size-5" />
                  {label}
                </span>
              </div>
            ))}
          </div>
          {guardianRequired && (
            <p className="rounded-xl bg-n50 px-4 py-3 text-body-sm text-ink-muted">
              Responden diminta mengunggah bukti pendukung persetujuan sebelum melanjutkan.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

export function IntroView({
  token,
  ctx,
  attempt,
  onChoose,
  reload,
}: {
  token: string;
  ctx: PublicContextData;
  attempt: IntroAttempt;
  onChoose: (choice: 'resume' | 'restart') => void;
  reload: () => void;
}) {
  // Muat ulang intro membatalkan konteks lama: kosongkan pilihan agar responden menyetujui ulang notice yang tampil.
  const consentVersion = ctx.consent_version;
  const guardianFileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setConsent(false);
    setEligibility(false);
    setGuardianRef('');
    setGuardianFile(null);
    setGuardianFileError(null);
    if (guardianFileInput.current) guardianFileInput.current.value = '';
    setConsentError(null);
  }, [consentVersion]);
  const { state } = useScreenState('respondent-intro');
  const router = useRouter();
  const notify = useToast();
  const [consent, setConsent] = useState(false);
  const [guardianRef, setGuardianRef] = useState('');
  const [guardianFile, setGuardianFile] = useState<File | null>(null);
  const [guardianFileError, setGuardianFileError] = useState<string | null>(null);
  const [eligibility, setEligibility] = useState(false);
  const [busy, setBusy] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);

  const { survey, isPublicLink, invitation, notice, guardianRequired } = ctx;
  const organizer = ctx.profile.organization_name?.trim();
  const privacyHref = privacyRouteForContext(ctx);
  // Kanal kontak pengendali: kolom organisasi survei, dengan platform sebagai cadangan saat kosong.
  const profileContact = ctx.profile.data_request_contact;
  const effectiveState = state === 'default' ? serverState(ctx) : state;
  const usedInvite = isInvitationUsed(ctx);
  const blocked = ['closed', 'expired', 'revoked', 'permission-denied', 'error', 'loading'].includes(effectiveState) || usedInvite;
  const consentComplete = state === 'success' || (consent && eligibility && (
    !guardianRequired || (guardianFile !== null && guardianFileError === null)
  ));
  // Persetujuan baru tidak dapat dicatat sebelum responden memilih nasib isian yang tertinggal di tab ini.
  const choosing = attempt === 'unsent' && !blocked;
  const wasChoosing = useRef(choosing);
  useEffect(() => {
    // Kartu pilihan diganti kartu persetujuan: pindahkan fokus agar tidak jatuh ke body.
    if (wasChoosing.current && !choosing) document.getElementById('consent-kelayakan')?.focus();
    wasChoosing.current = choosing;
  }, [choosing]);

  const nextConsentAction = !eligibility && !consent
    ? 'Centang kedua pernyataan untuk melanjutkan.'
    : !eligibility
      ? 'Konfirmasikan bahwa survei ini ditujukan untuk Anda.'
      : !consent
        ? 'Centang persetujuan penggunaan jawaban.'
        : guardianFileError
          ? 'Pilih berkas bukti yang memenuhi ketentuan.'
          : 'Pilih berkas bukti untuk melanjutkan.';

  return (
    <Shell kind="respondent" title={survey.title} hideHeading hideFooter privacyHref={privacyHref}>
      <div className="flex flex-col gap-5 sm:gap-6">
        <PublicSurveyBanner token={token} images={ctx.images} />
        {isDemoSurveyToken(token) && (
          <Banner tone="info" title="Mode contoh formulir">
            Ini adalah simulasi alur responden Svara. Jawaban hanya diproses sementara di peramban ini dan tidak disimpan ke server.
          </Banner>
        )}
        <section aria-labelledby="survey-intro-title" className="@container rounded-2xl border border-n200 bg-n0 p-5 sm:p-8">
          <h1 id="survey-intro-title" className={SURVEY_TITLE_CLASS}>{survey.title}</h1>
          {survey.purpose.trim() && <RichText value={survey.purpose} className="mt-3 max-w-[58ch] text-body text-ink-muted" />}
          <dl className="mt-5 grid gap-x-6 gap-y-3 border-t border-n200 pt-4 text-body-sm sm:grid-cols-3">
            {organizer && (
              <div className="min-w-0">
                <dt className="text-caption text-ink-muted">
                  {survey.organization_id ? 'Penyelenggara' : 'Pengendali data'}
                </dt>
                <dd className="mt-0.5 wrap-break-word font-medium text-ink">{organizer}</dd>
              </div>
            )}
            <div className="min-w-0">
              <dt className="text-caption text-ink-muted">Jenis akses</dt>
              <dd className="mt-0.5 wrap-break-word font-medium text-ink">{isPublicLink ? 'Tautan umum' : 'Undangan individual'}</dd>
            </div>
            {guardianRequired && (
              <div className="min-w-0">
                <dt className="text-caption text-ink-muted">Bukti pendukung</dt>
                <dd className="mt-0.5 wrap-break-word font-medium text-ink">Wajib diunggah</dd>
              </div>
            )}
            {survey.object_label.trim() && (
              <div className="min-w-0">
                <dt className="text-caption text-ink-muted">Objek survei</dt>
                <dd className="mt-0.5 wrap-break-word font-medium text-ink">{survey.object_label}</dd>
              </div>
            )}
          </dl>
        </section>
        <StateView routeId="respondent-intro" state={effectiveState} permissionDetail="Akses ke tautan ini tidak tersedia untuk konteks Anda." blockedHelp={<OrganizerContact contact={ctx.profile.data_request_contact} />}>
          <div className="flex flex-col gap-5 sm:gap-6">
            {usedInvite && <UsedInviteNotice token={token} contact={ctx.profile.data_request_contact} />}
            {effectiveState === 'success' && <SuccessBanner title="Persetujuan tercatat">Lanjutkan ke formulir.</SuccessBanner>}
            {effectiveState === 'validation' && <Banner tone="warning" title="Persetujuan belum lengkap">Lengkapi konfirmasi dan persetujuan di bawah.</Banner>}

            <RespondentNoticeSection notice={notice} contact={profileContact} privacyHref={privacyHref} identity={ctx.version} />
            {!blocked && (choosing ? (
              <UnsentAttemptChoice
                token={token}
                onChoose={(choice) => {
                  if (choice === 'restart') {
                    notify('Isian sebelumnya dihapus dari tab ini.');
                    onChoose(choice);
                    return;
                  }
                  if (readConsent(token)) {
                    markFlowEntry(token);
                    notify('Isian sebelumnya masih tersimpan. Silakan lanjutkan pengisian.', 'info');
                    router.push(ROUTES.respondentForm(token));
                    return;
                  }
                  notify('Isian sebelumnya tersimpan. Setujui pemberitahuan untuk melanjutkan.', 'info');
                  onChoose(choice);
                }}
              />
            ) : (
              <section aria-label="Persetujuan" className="flex flex-col gap-4 px-1 pt-1">
                <div className="flex flex-col gap-1">
                  <Checkbox
                    id="consent-kelayakan"
                    label={consentEligibilityLabel(Boolean(invitation))}
                    checked={eligibility}
                    onChange={setEligibility}
                  />
                  <Checkbox
                    id="consent-utama"
                    label={CONSENT_MAIN_LABEL}
                    checked={consent}
                    onChange={setConsent}
                  />
                </div>
                  {guardianRequired && (
                    <section aria-labelledby="guardian-evidence-title" className="flex flex-col gap-4 rounded-xl border border-n200 bg-n50 p-4 sm:p-5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3 id="guardian-evidence-title" className="text-body font-bold text-ink">Bukti pendukung</h3>
                          <Badge tone="warning">Wajib</Badge>
                        </div>
                        <p className="mt-1 text-body-sm text-ink-muted">
                          Unggah bukti persetujuan untuk melanjutkan ke formulir.
                        </p>
                      </div>
                      <div className="flex flex-col gap-4">
                        <Field
                          id="guardian-file"
                          label="Berkas bukti pendukung"
                          hint="JPG, PNG, WebP, atau PDF, maksimal 5 MB."
                          error={guardianFileError ?? undefined}
                          required
                        >
                          {(aria) => (
                            <div className="flex flex-col gap-2 rounded-lg border border-n200 bg-n0 p-2 has-aria-invalid:border-danger-fill sm:flex-row sm:items-center sm:gap-3">
                              <div className="relative self-start sm:shrink-0">
                                <input
                                  {...aria}
                                  ref={guardianFileInput}
                                  type="file"
                                  accept="image/jpeg,image/png,image/webp,application/pdf"
                                  className="peer absolute inset-0 size-full cursor-pointer opacity-0 file:size-full file:cursor-pointer"
                                  onChange={(event) => {
                                    const next = event.currentTarget.files?.[0] ?? null;
                                    const problem = next ? guardianFileProblem(next) : null;
                                    if (problem) event.currentTarget.value = '';
                                    setGuardianFile(problem ? null : next);
                                    setGuardianFileError(problem);
                                  }}
                                />
                                <span aria-hidden="true" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-action-soft px-3 text-body-sm font-bold text-action peer-hover:bg-action-subtle peer-focus-visible:ring-2 peer-focus-visible:ring-action">
                                  <Upload className="size-4 shrink-0" />
                                  {guardianFile ? 'Ganti berkas' : 'Pilih berkas'}
                                </span>
                              </div>
                              <div role="status" className="min-w-0 wrap-break-word px-1 text-body-sm text-ink-muted sm:px-0">
                                {guardianFile ? (
                                  <>
                                    <span className="block font-semibold text-ink">{guardianFile.name}</span>
                                    <span className="block text-caption">{formatBytes(guardianFile.size)}</span>
                                  </>
                                ) : 'Belum ada berkas dipilih'}
                              </div>
                            </div>
                          )}
                        </Field>
                        <Field
                          id="guardian-ref"
                          label="Catatan tambahan (opsional)"
                          hint="Misalnya nomor surat atau keterangan singkat untuk memudahkan peninjauan."
                        >
                          {(aria) => (
                            <TextInput
                              {...aria}
                              value={guardianRef}
                              onChange={(e) => setGuardianRef(e.target.value)}
                              placeholder="Contoh: surat izin 12/XI/2026 dari Ibu Sari"
                            />
                          )}
                        </Field>
                      </div>
                      <p className="border-t border-n200 pt-3 text-caption text-ink-muted">
                        Penyelenggara menyimpan berkas apa adanya dan tidak memeriksa keasliannya. Pengelola organisasi meninjau berkas setelah persetujuan dicatat.
                      </p>
                    </section>
                  )}
                <div className="flex flex-col gap-3 border-t border-n200 pt-4">
                  {consentError && <Banner tone="danger" title="Persetujuan gagal dicatat">{consentError}</Banner>}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
                    {!consentComplete && (
                      <p id="consent-next-action" role="status" className="min-w-0 flex-1 text-caption text-ink-muted">
                        {nextConsentAction}
                      </p>
                    )}
                    <Button
                      weight="medium"
                      className="w-full shrink-0 px-4 text-body-sm sm:w-auto"
                      disabled={!consentComplete || blocked || busy}
                      aria-describedby={!consentComplete ? 'consent-next-action' : undefined}
                      loading={busy}
                      onClick={() => {
                        setBusy(true);
                        setConsentError(null);
                        void createConsent(
                          token,
                          ctx.consent_version,
                          guardianRequired ? guardianRef.trim() || null : null,
                          guardianRequired ? guardianFile : null,
                        )
                          .then((record) => {
                            const prefill = consumeFeedbackHandoff(token);
                            writeConsent(token, {
                              consent_id: record.consent_id,
                              respondent_click: true,
                              basis: record.basis,
                              notice_version: record.notice_version,
                              guardian_evidence_status: guardianRequired ? 'self_attested' : 'not_required',
                              guardian_evidence_ref: guardianRequired ? guardianRef.trim() : null,
                              consent_version: ctx.consent_version,
                            }, { resume: attempt === 'resumed' || consumeConsentRenewal(token) });
                            if (prefill && attempt === 'none') {
                              writeRespondentIdentity(token, { ...prefill, gender: '', age: '' });
                            }
                            markFlowEntry(token);
                            router.push(ROUTES.respondentForm(token));
                          })
                          .catch((error: unknown) => {
                            // SEC-02: versi/notice berganti di antara intro dan klik setuju — muat ulang intro tanpa pesan teknis.
                            if (error instanceof ApiError && error.code === 'notice_changed') {
                              reload();
                              return;
                            }
                            if (error instanceof ApiError && error.code === 'invalid_evidence') {
                              if (guardianFileInput.current) guardianFileInput.current.value = '';
                              setGuardianFile(null);
                              setGuardianFileError(error.message);
                              return;
                            }
                            setConsentError(
                              error instanceof ApiError ? error.message : 'Koneksi gagal. Coba lagi sebelum mengisi formulir.',
                            );
                          })
                          .finally(() => setBusy(false));
                      }}
                    >
                      Lanjut ke formulir <ArrowRight aria-hidden="true" className="size-4" />
                    </Button>
                  </div>
                </div>
              </section>
            ))}
          </div>
        </StateView>
      </div>
    </Shell>
  );
}

/* ---------------- Formulir ---------------- */

export function resolveRespondentAnswer(
  question: PublicContextData['questions'][number],
  value: DraftValue | undefined,
  options: PublicContextData['options'],
  retryOnly = false,
): { option: PublicContextData['options'][number] | undefined; answer: AnswerPayload | null } {
  const text = value?.text.trim() ?? '';
  if (question.type === 'short_text') {
    return { option: undefined, answer: text ? { question_code: question.code, text } : null };
  }

  let option = options.find((candidate) => candidate.question_id === question.id && candidate.id === value?.optionId);
  if (!option && value?.questionType === question.type && value.optionLabel !== undefined) {
    option = options.find((candidate) =>
      candidate.question_id === question.id &&
      candidate.label.trim().toLowerCase() === value.optionLabel?.trim().toLowerCase() &&
      (question.type !== 'likert' || candidate.value === value.optionValue),
    );
  }
  // Respons lama bisa dikirim sebagai teks angka. Pulihkan opsi yang dikenali server saat mengulang kiriman lama.
  if (!option && !value?.optionId && retryOnly && question.type === 'single_choice' && text) {
    const numeric = Number(text);
    option = options.find((candidate) => candidate.question_id === question.id && candidate.value === numeric);
  }
  return { option, answer: option ? { question_code: question.code, option_id: option.id } : null };
}

export function QuestionField({
  q,
  token,
  value,
  setOption,
  setText,
  highlightEmpty,
  options,
  image,
  imageSrc,
  preview = false,
}: {
  q: PublicContextData['questions'][number];
  token: string;
  value: { optionId: string | null; text: string };
  setOption?: (code: string, optionId: string | null, meta?: { questionType: string; optionLabel?: string; optionValue?: number | null }) => void;
  setText?: (code: string, text: string, questionType?: string) => void;
  highlightEmpty: boolean;
  options: Array<{ id: string; value: number | null; label: string }>;
  image?: { width: number; height: number; alt_text: string | null };
  imageSrc?: string;
  preview?: boolean;
}) {
  const fieldsetRef = useRef<HTMLFieldSetElement>(null);
  const isChoice = q.type !== 'short_text';
  const isLikert = q.type === 'likert';
  const hasSelection = isChoice && options.some(({ id }) => id === value.optionId);
  const empty = q.required && (isChoice ? !hasSelection : value.text.trim() === '');
  const showError = highlightEmpty && empty;

  return (
    <div id={`question-${q.id}`} className={`rounded-2xl border border-n200 bg-n0 ${isLikert ? 'px-4 py-4 sm:px-6 sm:py-5' : 'p-4 sm:p-6'}`}>
      <fieldset ref={fieldsetRef} className="min-w-0" aria-describedby={showError && isChoice ? `err-${q.id}` : undefined}>
        <QuestionHeading order={q.order} label={q.label} required={q.required} />
        <QuestionHint hint={q.hint} className="mt-1" />
        {image && imageSrc ? <SurveyImageFigure image={image} src={imageSrc} fallbackAlt={q.label} className="mt-3 max-h-72 w-auto" /> : null}
        {isChoice ? (
          <div className={`mt-4 flex flex-col ${isLikert ? 'gap-1' : 'gap-2'}`}>
            <QuestionChoiceOptions
              type={q.type as 'likert' | 'single_choice'}
              options={options}
              name={`${token}-${q.id}`}
              selectedId={value.optionId}
              interactive={!preview}
              onSelect={(optionId) => {
                const selected = options.find((option) => option.id === optionId);
                setOption?.(q.code, optionId, { questionType: q.type, optionLabel: selected?.label, optionValue: selected?.value });
              }}
              ariaRequired={q.required}
              ariaInvalid={showError}
              ariaDescribedBy={showError ? `err-${q.id}` : undefined}
            />
            {hasSelection && (
              <Button
                variant="ghost"
                weight="medium"
                className={`self-end px-2 text-body-sm text-danger hover:bg-danger-soft ${isLikert ? 'py-1' : ''}`}
                onClick={() => {
                  fieldsetRef.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
                  setOption?.(q.code, null, { questionType: q.type });
                }}
              >
                Hapus pilihan
              </Button>
            )}
            {showError && (
              <p id={`err-${q.id}`} className="text-caption font-bold text-danger">
                Pilih satu jawaban untuk pertanyaan ini.
              </p>
            )}
          </div>
        ) : (
          <div className="mt-3">
            <ShortTextAnswer
              id={`${token}-${q.id}-text`}
              required={q.required}
              label={q.label}
              hint={null}
              error={showError ? 'Item wajib ini belum diisi.' : undefined}
              disabled={preview}
              value={value.text}
              onChange={(text) => setText?.(q.code, text, q.type)}
            />
          </div>
        )}
      </fieldset>
    </div>
  );
}

/** Isian singkat formulir responden; pratinjau creator memakai komponen yang sama agar label dan status wajibnya identik. */
export function ShortTextAnswer({
  id,
  label = 'Jawaban',
  required,
  hint,
  error,
  value,
  onChange,
  disabled,
}: {
  id: string;
  label?: string;
  required: boolean;
  hint: string | null;
  error?: string;
  value?: string;
  onChange?: (text: string) => void;
  disabled?: boolean;
}) {
  return (
    <Field
      id={id}
      label={label}
      labelClassName="sr-only"
      required={required}
      hint={hint ?? undefined}
      error={error}
    >
      {(aria) => (
        <TextArea
          {...aria}
          value={value}
          onChange={onChange && ((e) => onChange(e.target.value))}
          placeholder="Tulis jawaban singkat…"
          disabled={disabled}
        />
      )}
    </Field>
  );
}

export function RespondentFormHeading({ title, instructions }: { title: string; instructions: string }) {
  return (
    <section aria-labelledby="form-title" className="@container rounded-2xl border border-n200 bg-n0 p-5 sm:p-8">
      <h1 id="form-title" className={SURVEY_TITLE_CLASS}>{title}</h1>
      <div className="mt-4 border-t border-n200 pt-4">
        <h2 className="text-body-sm font-semibold text-ink">Petunjuk pengisian</h2>
        <RichText value={instructions.trim() || 'Jawab setiap pertanyaan sesuai petunjuk. Pertanyaan bertanda * wajib dijawab.'} className="mt-1 text-body-sm text-ink-muted" />
      </div>
    </section>
  );
}

export function FormPage({ token, initialContext, initialConsent }: { token: string; initialContext?: PublicContextData; initialConsent?: ConsentPayload }) {
  const { ctx, loading, loadError, reload } = usePublicPage(token, 'form', initialContext);
  const { state, link } = useScreenState('respondent-form');
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const items = ctx ? [...ctx.questions].sort((a, b) => a.order - b.order) : [];
  const { draft, setOption, setText } = useDraft(token, ctx?.version.number ?? null, items.map((q) => q.code));
  const [identity, setIdentity] = useRespondentIdentity(token, ctx?.version);
  const [touched, setTouched] = useState<Partial<Record<keyof IdentityDraft, boolean>>>({});
  const [checks, setChecks] = useState(0);
  const checked = checks > 0;
  const [consent, setConsent] = useState<ConsentPayload | null>(initialConsent ?? null);
  const [consentReady, setConsentReady] = useState(initialConsent !== undefined);
  // Dibaca sekali saat mount; kedatangan berikutnya (reload/deep link) kembali digerbangi karena tanda alur
  // sekali pakai dihapus di effect di bawah. Render awal tetap memuat sampai persetujuan terbaca.
  const [attemptGate, setAttemptGate] = useState(() => attemptGateNeeded(token));
  const [surveyUpdatedAlert] = useState(() => consumeSurveyUpdated(token));
  const [surveyUpdatedMarks] = useState(() => consumeSurveyUpdatedQuestions(token));

  useEffect(() => {
    setConsent(readConsent(token));
    setConsentReady(true);
  }, [token]);

  useEffect(() => {
    clearFlowEntry(token);
  }, [token]);

  useEffect(() => {
    if (!consentReady || !ctx) return;
    const effective = state === 'default' ? serverState(ctx) : state;
    if (!consent && effective === 'default') router.replace(ROUTES.respondentIntro(token));
  }, [consentReady, consent, ctx, state, token, router]);

  const answers = items.map((q) => ({ q, ...resolveRespondentAnswer(q, draft[q.code], ctx?.options ?? []) }));
  const resolvedOptionByCode = new Map(answers.map(({ q, option }) => [q.code, option]));
  const emptyRequired = answers.filter(({ q, answer }) => q.required && !answer);
  const answeredCount = answers.filter(({ answer }) => answer !== null).length;
  const identityErrors = validateIdentity(identity, ctx?.version);
  const firstIdentityError = (Object.keys(identityErrors) as Array<keyof IdentityDraft>)[0];
  const visibleIdentityErrors = checked ? identityErrors : Object.fromEntries(
    Object.entries(identityErrors).filter(([key]) => touched[key as keyof IdentityDraft]),
  );
  useEffect(() => {
    if (checks === 0) return;
    if (firstIdentityError) {
      document.getElementById(`respondent-${firstIdentityError}`)?.focus();
      return;
    }
    const firstMissing = emptyRequired[0]?.q;
    if (!firstMissing) return;
    const target = document.getElementById(`question-${firstMissing.id}`);
    target?.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'center' });
    target?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checks]);

  if (loading) return <PublicLoading hideFooter />;
  if (loadError) return <PublicLoadError token={token} error={loadError} onRetry={reload} hideFooter />;
  if (!ctx) return <MissingToken hideFooter />;
  if (!consentReady) return <PublicLoading hideFooter />;
  const { survey } = ctx;
  const reviewHint = firstIdentityError
    ? identityErrors[firstIdentityError]
    : emptyRequired.length > 0
      ? `Jawab ${emptyRequired.length} pertanyaan wajib yang masih kosong sebelum meninjau.`
      : 'Isian siap ditinjau.';
  const effectiveState = state === 'default' ? serverState(ctx) : state;
  const usedInvite = isInvitationUsed(ctx);
  const blocked = ['closed', 'expired', 'revoked', 'permission-denied', 'error', 'loading'].includes(effectiveState) || usedInvite || !consent;

  if (attemptGate && consent && effectiveState === 'default') {
    return (
      <Shell kind="respondent" title={`Formulir · ${survey.title}`} subtitle="Isian sebelumnya belum diselesaikan." hideFooter>
        <div className="mx-auto w-full max-w-[720px]">
          <UnsentAttemptChoice
            token={token}
            onChoose={(choice) => {
              if (choice === 'restart') {
                router.replace(ROUTES.respondentIntro(token));
                return;
              }
              setAttemptGate(false);
            }}
          />
        </div>
      </Shell>
    );
  }

  if (!consent && effectiveState === 'default') {
    return <PublicLoading hideFooter />;
  }
  return (
    <Shell kind="respondent" title={survey.title} hideHeading hideFooter>
      <div className="flex flex-col gap-5 sm:gap-6">
        <PublicSurveyBanner token={token} images={ctx.images} />
        <RespondentFormHeading title={survey.title} instructions={survey.instructions} />
        <StateView routeId="respondent-form" state={effectiveState} permissionDetail="Konteks akses untuk tautan ini tidak valid." blockedHelp={<OrganizerContact contact={ctx.profile.data_request_contact} />}>
          <div className="flex flex-col gap-8 sm:gap-10">
            {usedInvite && <UsedInviteNotice token={token} contact={ctx.profile.data_request_contact} />}
            <RespondentIdentity
              fields={ctx.version}
              value={identity}
              errors={visibleIdentityErrors}
              onChange={setIdentity}
              onBlur={(key) => setTouched((current) => ({ ...current, [key]: true }))}
            />
            {state === 'success' && <SuccessBanner title="Isian tersimpan sementara">Lanjut ke tinjauan sebelum kirim.</SuccessBanner>}
            {surveyUpdatedAlert && (
              <div role="alert" className="rounded-xl border border-warning bg-warning-soft px-4 py-3 text-body-sm font-semibold text-ink">
                Survei baru saja diperbarui. Mohon periksa ulang jawaban Anda.
              </div>
            )}
            {groupQuestionsBySection(items).map((section, sectionIndex) => (
              <section key={section.key} aria-label={section.name ? `Bagian ${sectionIndex + 1}: ${section.name}` : `Bagian ${sectionIndex + 1}`} className="flex flex-col gap-4 sm:gap-5">
                <SurveySectionHeader index={sectionIndex + 1} name={section.name} />
                {(() => {
                  const image = ctx.images?.find((item) => item.owner_type === 'section' && item.owner_key === section.questions[0]?.section_key);
                  return image ? <SurveyImageFigure image={image} src={publicSurveyImageUrl(token, image.id)} className="max-h-72 w-auto" /> : null;
                })()}
                {section.questions.map((q) => {
                  const updatedMark = surveyUpdatedAlert && surveyUpdatedMarks.changed.includes(q.code)
                    ? ' — Pertanyaan ini diperbarui'
                    : surveyUpdatedAlert && surveyUpdatedMarks.added.includes(q.code)
                      ? ' — Pertanyaan baru'
                      : '';
                  const resolvedOption = resolvedOptionByCode.get(q.code);
                  const stored = draft[q.code] ?? { optionId: null, text: '' };
                  return (
                    <QuestionField
                      key={q.id}
                      q={updatedMark ? { ...q, label: `${q.label}${updatedMark}` } : q}
                      token={token}
                      value={{ ...stored, optionId: resolvedOption?.id ?? null }}
                      setOption={setOption}
                      setText={setText}
                      highlightEmpty={checked || effectiveState === 'validation'}
                      options={ctx.options.filter((option) => option.question_id === q.id).sort((a, b) => a.order - b.order)}
                      image={ctx.images?.find((image) => image.owner_type === 'question' && image.owner_key === q.code)}
                      imageSrc={(() => { const image = ctx.images?.find((item) => item.owner_type === 'question' && item.owner_key === q.code); return image ? publicSurveyImageUrl(token, image.id) : undefined; })()}
                    />
                  );
                })}
              </section>
            ))}
            <section aria-label="Selesaikan pengisian" className="overflow-hidden rounded-2xl border border-n200 bg-n0">
              <div className="flex flex-col gap-2 px-5 py-4 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-2 text-body-sm">
                  <span className="font-medium tabular-nums text-ink">
                    {answeredCount} dari {items.length} terjawab
                  </span>
                  {!blocked && (
                    <p role="status" className="text-caption text-ink-muted">
                      {reviewHint}
                    </p>
                  )}
                </div>
                <progress
                  className="block h-1.5 w-full appearance-none overflow-hidden rounded-full border-0 bg-n100 accent-action [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-action [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-n100 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-action"
                  value={answeredCount}
                  max={Math.max(items.length, 1)}
                  aria-label="Jumlah pertanyaan terjawab"
                />
              </div>

              {/* Urutan DOM mengikuti urutan visual mobile; row-reverse di desktop mengembalikan
                  susunan visual semula sehingga urutan fokus keyboard tidak terbalik. */}
              <nav aria-label="Navigasi formulir" className="flex flex-col gap-2 border-t border-n200 bg-n50 px-5 py-3 sm:flex-row-reverse sm:items-center sm:justify-between sm:px-6">
                <div className="flex flex-col gap-2 sm:flex-row-reverse sm:items-center">
                  <ActionLink
                    to={ROUTES.respondentReview(token)}
                    weight="medium"
                    className="w-full px-4 text-body-sm sm:w-auto"
                    disabled={blocked || emptyRequired.length > 0 || Boolean(firstIdentityError)}
                    disabledReason={blocked ? undefined : reviewHint}
                    onClick={() => markFlowEntry(token)}
                  >
                    Tinjau jawaban <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                  </ActionLink>
                  {(emptyRequired.length > 0 || firstIdentityError) && (
                    <Button
                      variant="secondary"
                      weight="medium"
                      className="w-full px-3 text-body-sm text-ink sm:w-auto"
                      disabled={blocked}
                      onClick={() => setChecks((count) => count + 1)}
                    >
                      Periksa kelengkapan
                    </Button>
                  )}
                </div>
                <PlainLink
                  to={link(ROUTES.respondentIntro(token))}
                  className="min-h-11 justify-center gap-2 text-body-sm font-medium text-ink no-underline hover:underline sm:justify-start"
                >
                  <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
                  <span>Kembali ke pengantar</span>
                </PlainLink>
              </nav>
            </section>
            <div className="flex justify-center">
              <PlainLink
                to={link(ROUTES.home)}
                className="min-h-11 text-caption font-medium text-ink-muted underline decoration-1 underline-offset-4 hover:text-ink"
              >
                Tinggalkan formulir
              </PlainLink>
            </div>
          </div>
        </StateView>
      </div>
    </Shell>
  );
}

/* ---------------- Tinjau ---------------- */

export function ReviewPage({ token, initialContext, initialConsent }: { token: string; initialContext?: PublicContextData; initialConsent?: ConsentPayload }) {
  const { ctx, loading, loadError, reload } = usePublicPage(token, 'review', initialContext);
  const notify = useToast();
  const { state, link } = useScreenState('respondent-review');
  const router = useRouter();
  const items = ctx ? [...ctx.questions].sort((a, b) => a.order - b.order) : [];
  const { draft } = useDraft(token, ctx?.version.number ?? null, items.map((q) => q.code));
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [consent, setConsent] = useState<ConsentPayload | null>(initialConsent ?? null);
  const [identity] = useRespondentIdentity(token, ctx?.version);
  const [consentReady, setConsentReady] = useState(initialConsent !== undefined);
  // Sama dengan formulir: gerbang hanya untuk kedatangan langsung dengan isian tertinggal.
  const [attemptGate, setAttemptGate] = useState(() => attemptGateNeeded(token));

  useEffect(() => {
    setConsent(readConsent(token));
    setConsentReady(true);
  }, [token]);

  useEffect(() => {
    clearFlowEntry(token);
  }, [token]);

  useEffect(() => {
    if (!consentReady || !ctx) return;
    const effective = state === 'default' ? serverState(ctx) : state;
    if (!consent && effective === 'default') router.replace(ROUTES.respondentIntro(token));
  }, [consentReady, consent, ctx, state, token, router]);

  useEffect(() => {
    if (!loadError) return;
    void prepareUpdatedSurveyRedirect(token, loadError).then((target) => {
      if (target === 'form') router.replace(ROUTES.respondentForm(token));
      if (target === 'intro') router.replace(ROUTES.respondentIntro(token));
    });
  }, [loadError, token, router]);

  const retryOnly = ctx?.retryOnly === true;
  const rows = items.map((q) => ({ q, ...resolveRespondentAnswer(q, draft[q.code], ctx?.options ?? [], retryOnly) }));
  const emptyCount = rows.filter(({ q, answer }) => q.required && !answer).length;

  if (loading) return <PublicLoading hideFooter />;
  if (loadError) return <PublicLoadError token={token} error={loadError} onRetry={reload} hideFooter />;
  if (!ctx) return <MissingToken hideFooter />;
  if (!consentReady) return <PublicLoading hideFooter />;
  const { survey, version } = ctx;
  const effectiveState = state === 'default' && !retryOnly ? serverState(ctx) : state;
  const usedInvite = isInvitationUsed(ctx);
  const identityErrors = validateIdentity(identity, version);
  const legacyRetry = retryOnly && legacyNamelessRetry(version, identity.name);
  const identityError = legacyRetry ? identityErrors.email : Object.values(identityErrors)[0];
  const identityData = identityPayload(identity, version);
  const identityFields = visibleIdentityFields(version);
  const blocked = ['closed', 'expired', 'revoked', 'permission-denied', 'error', 'loading', 'conflict'].includes(effectiveState) || !consent || Boolean(identityError) || (usedInvite && !retryOnly);

  if (attemptGate && consent && effectiveState === 'default') {
    return (
      <Shell kind="respondent" title="Tinjau jawaban" subtitle="Isian sebelumnya belum diselesaikan." hideFooter>
        <div className="mx-auto w-full max-w-[720px]">
          <UnsentAttemptChoice
            token={token}
            onChoose={(choice) => {
              if (choice === 'restart') {
                router.replace(ROUTES.respondentIntro(token));
                return;
              }
              setAttemptGate(false);
            }}
          />
        </div>
      </Shell>
    );
  }

  if (!consent && effectiveState === 'default') {
    return <PublicLoading hideFooter />;
  }

  const onSubmit = () => {
    if (!consent) {
      setSubmitError('Persetujuan tidak ditemukan. Buka kembali pengantar dan lengkapi persetujuan.');
      return;
    }
    if (identityError) {
      setSubmitError(`${identityError} Kembali ke formulir untuk memperbaikinya.`);
      return;
    }
    const key = submissionKey(token, version.number, retryOnly);
    if (!key) {
      setSubmitError('Kunci pengiriman sebelumnya tidak tersedia di sesi ini.');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    const answers = rows.flatMap(({ answer }) => answer ? [answer] : []);
    void submitResponse(token, key, consent.consent_id, answers, identityData, ctx.consent_version)
      .then((receipt) => {
        completeSubmission(token, receipt, key);
        markFeedbackPending(token, receipt.response_id, {
          name: identityData.respondent_name ?? '',
          email: identityData.respondent_email ?? '',
        });
        notify('Jawaban terkirim. Bukti pengiriman siap dilihat.');
        router.push(link(ROUTES.respondentReceipt(token)));
      })
      .catch((error: unknown) => {
        // Penolakan persetujuan saat kirim sama finalnya dengan saat memuat: consent basi dibuang di sini
        // juga agar pengantar langsung menampilkan persetujuan, bukan meneruskan ke formulir yang menolaknya.
        discardRejectedConsent(token, error);
        void prepareUpdatedSurveyRedirect(token, error).then((target) => {
          if (target === 'form') router.push(ROUTES.respondentForm(token));
          if (target === 'intro') router.push(ROUTES.respondentIntro(token));
        });
        const updatedMessage = isSurveyUpdatedError(error) ? 'Survei baru saja diperbarui. Mohon periksa ulang jawaban Anda.' : null;
        let message = updatedMessage ?? (
          error instanceof ApiError
            ? error.code === 'already_submitted'
              ? 'Undangan ini sudah digunakan untuk satu respons final.'
              : error.message
            : 'Koneksi gagal. Jawaban Anda tetap tersimpan di perangkat ini; coba kirim ulang.'
        );
        if (error instanceof ApiError && error.code === 'required_items_missing' && error.details && typeof error.details === 'object' && 'fields' in error.details && Array.isArray(error.details.fields)) {
          const codes = error.details.fields.filter((code): code is string => typeof code === 'string');
          if (codes.length > 0) message = 'Kembali ke formulir dan lengkapi pertanyaan wajib berikut: ' + codes.join(', ') + '.';
        }
        setSubmitError(message);
        notify(message, 'danger');
      })
      .finally(() => setSubmitting(false));
  };
  const answeredCount = rows.filter(({ answer }) => answer !== null).length;
  const submissionNote = identityError
    ? `${identityError} Kembali ke formulir untuk memperbaikinya.`
    : blocked
      ? 'Pengiriman belum tersedia. Periksa status akses atau persetujuan di atas.'
      : emptyCount > 0
      ? `Jawab ${emptyCount} pertanyaan wajib yang masih kosong sebelum mengirim.`
      : retryOnly
        ? 'Kirim ulang jawaban yang sama untuk membuka bukti pengiriman.'
        : 'Setelah dikirim, jawaban bersifat final dan tidak bisa diubah.';

  return (
    <Shell kind="respondent" title="Tinjau jawaban" hideHeading hideFooter>
      <div className="flex flex-col gap-5 sm:gap-6">
        <PublicSurveyBanner token={token} images={ctx.images} />
        <section aria-labelledby="review-title" className="rounded-2xl border border-n200 bg-n0 p-5 sm:p-8">
          <h1 id="review-title" className="text-h1 font-bold text-ink">Tinjau jawaban</h1>
          <p className="mt-2 max-w-[58ch] text-body text-ink-muted">Periksa kembali jawaban Anda sebelum mengirim.</p>
          <p className="mt-4 border-t border-n200 pt-4 wrap-break-word text-body-sm font-medium text-ink">{survey.title}</p>
        </section>

        <StateView
          routeId="respondent-review"
          state={effectiveState}
          permissionDetail="Konteks pengiriman tidak cocok dengan tautan ini."
          conflictTo={ROUTES.respondentReceipt(token)}
          blockedHelp={<OrganizerContact contact={ctx.profile.data_request_contact} />}
        >
          <div className="flex flex-col gap-5 sm:gap-6">
            {retryOnly ? (
              <Banner tone="info" title="Respons sudah terkirim">Kirim ulang jawaban yang sama untuk membuka bukti pengiriman.</Banner>
            ) : usedInvite && (
              <UsedInviteNotice token={token} contact={ctx.profile.data_request_contact} />
            )}
            {!consent && <Banner tone="warning" title="Persetujuan belum tercatat">Kembali ke pengantar untuk melengkapi persetujuan sebelum mengirim.</Banner>}
            {effectiveState === 'validation' && (
              <Banner tone="warning" title="Periksa jawaban Anda">Periksa jawaban yang ditandai sebelum mengirim.</Banner>
            )}

            {identityFields.length > 0 && <section aria-labelledby="review-identity-title" className="rounded-2xl border border-n200 bg-n0 p-5 sm:p-7">
              <h2 id="review-identity-title" className="text-h3 font-bold text-ink">Identitas responden</h2>
              <dl className="mt-4 grid gap-4 text-body-sm sm:grid-cols-2">
                {identityFields.map(({ key, label }) => (
                  <div key={key} className="min-w-0">
                    <dt className="text-caption text-ink-muted">{identityFieldLabel(key, label)}</dt>
                    <dd className="mt-0.5 wrap-anywhere font-medium text-ink">{identityDisplayValue(identityData, key) ?? 'Belum diisi'}</dd>
                  </div>
                ))}
              </dl>
            </section>}

            <section aria-labelledby="review-answers-title" className="rounded-2xl border border-n200 bg-n0 p-5 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="review-answers-title" className="text-h3 font-bold text-ink">Ringkasan jawaban</h2>
                <p className="text-body-sm font-semibold tabular-nums text-ink-muted">{answeredCount} dari {rows.length} terjawab</p>
              </div>
              <ol className="mt-4 divide-y divide-n200" role="list">
                {rows.map(({ q, answer, option }, rowIndex) => (
                  <li key={q.id} className="flex min-w-0 flex-col gap-2 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <span className="text-caption font-bold text-ink-muted">
                        Pertanyaan {rowIndex + 1}
                      </span>
                      {q.required && !answer ? <Badge tone="danger">Wajib diisi</Badge>
                        : answer ? <Badge tone="success">Terjawab</Badge>
                          : <Badge tone="neutral">Dilewati (opsional)</Badge>}
                    </div>
                    <h3 className="wrap-anywhere text-body font-semibold text-ink">{q.label}</h3>
                    <p className="border-s-2 border-action-subtle ps-3 whitespace-pre-wrap wrap-anywhere text-body-sm text-ink">
                      <span className="sr-only">Jawaban Anda </span>
                      {option ? (
                        q.type === 'likert' && option.value !== null ? (
                          option.label.trim() ? (
                            <><span className="font-mono font-bold text-action">{option.value}</span>{' · '}{option.label}</>
                          ) : (
                            <>Skala <span className="font-mono font-bold text-action">{option.value}</span></>
                          )
                        ) : option.label
                      ) : answer?.text ?? <span className="text-ink-muted">Belum dijawab</span>}
                    </p>
                  </li>
                ))}
              </ol>
              <p className="mt-4 text-caption text-ink-muted">Isian teks bebas tidak ditampilkan di halaman publik lain.</p>
            </section>

            <section aria-labelledby="review-consent-title" className="rounded-2xl border border-n200 bg-n0 p-5 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="review-consent-title" className="text-h3 font-bold text-ink">Persetujuan</h2>
                <Badge tone={consent?.respondent_click ? 'success' : 'neutral'}>
                  {consent?.respondent_click ? 'Tercatat' : 'Belum tercatat'}
                </Badge>
              </div>
              <div className="mt-4 border-t border-n200 pt-4 text-body-sm">
                <dl className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-caption text-ink-muted">Versi pemberitahuan</dt>
                    <dd className="mt-0.5 wrap-break-word font-medium text-ink">{consent?.notice_version ?? 'Belum tercatat'}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-ink-muted">Dasar persetujuan</dt>
                    <dd className="mt-0.5 wrap-break-word font-medium text-ink">
                      {consent?.basis ? (CONSENT_BASIS_LABEL[consent.basis] ?? consent.basis) : 'Belum tercatat'}
                    </dd>
                  </div>
                </dl>
                {consent && consent.guardian_evidence_status !== 'not_required' && (
                  <dl className="mt-4 border-t border-n100 pt-3">
                    <GuardianEvidenceSummary status={consent.guardian_evidence_status} />
                  </dl>
                )}
              </div>
            </section>

            <div className="flex flex-col gap-3 rounded-2xl border border-n200 bg-n0 p-5 sm:p-6">
              {submitError && (
                <Banner tone="danger" title="Pengiriman gagal">
                  <span>{submitError}</span>
                </Banner>
              )}
              <p id="review-submit-note" className="text-body-sm text-ink-muted">{submissionNote}</p>
              {/* Urutan DOM mengikuti urutan visual mobile (aksi kirim di atas); row-reverse di desktop
                  mengembalikan susunan visual semula sehingga urutan fokus keyboard tidak terbalik. */}
              <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse sm:items-center sm:justify-between">
                <Button
                  weight="medium"
                  className="w-full px-4 text-body-sm sm:ms-auto sm:w-auto"
                  aria-describedby="review-submit-note"
                  disabled={blocked || emptyCount > 0}
                  loading={submitting}
                  onClick={onSubmit}
                >
                  {retryOnly ? 'Kirim ulang jawaban' : 'Kirim jawaban'}
                  <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                </Button>
                {!retryOnly && (
                  <ActionLink
                    to={ROUTES.respondentForm(token)}
                    variant="ghost"
                    weight="medium"
                    className="w-full justify-center px-3 text-body-sm text-ink sm:w-auto"
                    disabled={blocked}
                    onClick={() => markFlowEntry(token)}
                  >
                    <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
                    Perbaiki jawaban
                  </ActionLink>
                )}
              </div>
            </div>
          </div>
        </StateView>
      </div>
    </Shell>
  );
}

/* ---------------- Bukti ---------------- */

export function ReceiptPage({ token, feedbackToken }: { token: string; feedbackToken?: string | null }) {
  const { ctx, loading, loadError, reload } = usePublicPage(token);
  const [stored, setStored] = useState<StoredReceipt | null | undefined>(undefined);

  useEffect(() => {
    setStored(readReceipt(token));
  }, [token]);

  if (loading || stored === undefined) return <PublicLoading />;
  if (loadError) return <PublicLoadError token={token} error={loadError} onRetry={reload} />;
  if (!ctx) return <MissingToken />;
  return <ReceiptView key={token} token={token} ctx={ctx} stored={stored} feedbackToken={feedbackToken} />;
}

/** Ilustrasi lencana sukses dengan centang SVG yang tergambar halus saat halaman bukti dibuka. */
function ReceiptSuccessIllustration() {
  const reduced = useReducedMotion();
  return (
    <div className="relative mx-auto flex size-20 items-center justify-center" aria-hidden="true">
      <motion.span
        initial={reduced ? false : { scale: 0.85, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
        className="absolute inset-0 rounded-full bg-success-soft ring-8 ring-success-soft/45"
      />
      <svg viewBox="0 0 48 48" fill="none" className="relative size-11 text-success">
        <motion.circle
          cx="24"
          cy="24"
          r="20"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeOpacity="0.25"
          initial={reduced ? false : { scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
        />
        <motion.path
          d="M15 24.5L21.5 31L33.5 18"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={reduced ? false : { pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.4, ease: 'easeOut', delay: 0.12 }}
        />
      </svg>
    </div>
  );
}

/** Halaman bukti untuk satu token; `stored` adalah bukti token ini yang tersimpan di tab, bila ada. */
export function ReceiptView({ token, ctx, stored, feedbackToken }: { token: string; ctx: PublicContextData; stored: StoredReceipt | null; feedbackToken?: string | null }) {
  const notify = useToast();
  const reduced = useReducedMotion();
  const { state, link } = useScreenState('respondent-receipt');
  const [receipt, setReceipt] = useState<ReceiptData | null>(stored?.receipt ?? null);
  const [storedKey, setStoredKey] = useState(stored?.key ?? '');
  const [retried, setRetried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [recoverId, setRecoverId] = useState('');
  const [recoverKey, setRecoverKey] = useState('');
  const [recoverChecked, setRecoverChecked] = useState(false);
  const [feedbackIdentity, setFeedbackIdentity] = useState<FeedbackIdentity | null>(null);
  const feedbackPending = useRef<FeedbackIdentity | null>(null);
  const feedbackTarget = feedbackToken?.trim();
  const receiptId = stored?.receipt.response_id;

  useEffect(() => {
    if (!receiptId) return;
    // Strict Mode menjalankan ulang efek; penanda yang sudah dibaca tetap ada sampai timer selesai.
    const identity = feedbackPending.current ?? consumeFeedbackPending(token, receiptId);
    if (!feedbackTarget || feedbackTarget === token || !identity) return;
    feedbackPending.current = identity;
    const timer = window.setTimeout(() => {
      feedbackPending.current = null;
      setFeedbackIdentity(identity);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [token, receiptId, feedbackTarget]);

  const recover = (responseId: string, key: string) => {
    setBusy(true);
    setRetryError(null);
    void getReceipt(token, responseId, key)
      .then((next) => {
        saveReceipt(token, next, key);
        setReceipt(next);
        setStoredKey(key);
        setRetried(true);
        notify('Bukti yang sama berhasil dipulihkan.');
      })
      .catch((error: unknown) => {
        // Server hanya memulihkan bukti untuk sesi browser yang mencatat persetujuannya.
        const message = error instanceof ApiError && error.status === 404
          ? 'ID bukti dan kunci pengiriman tidak cocok dengan pengiriman dari browser ini.'
          : error instanceof Error ? error.message : 'Bukti gagal dipulihkan.';
        setRetryError(message);
        notify(message, 'danger');
      })
      .finally(() => setBusy(false));
  };

  const onRecover = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setRecoverChecked(true);
    if (recoverId.trim() && recoverKey.trim()) recover(recoverId.trim(), recoverKey.trim());
  };

  /** navigator.clipboard tidak selalu ada (konteks tidak aman atau izin ditolak); jangan biarkan klik melempar. */
  const copyToClipboard = (text: string, label: string) => {
    const fallback = `Salin ${label}: ${text}`;
    if (!navigator.clipboard) {
      notify(fallback, 'info');
      return;
    }
    void navigator.clipboard.writeText(text)
      .then(() => notify(`${label} disalin ke papan klip.`))
      .catch(() => notify(fallback, 'info'));
  };

  return (
    <Shell kind="respondent" title="Bukti pengiriman" hideHeading privacyHref={privacyRouteForContext(ctx)}>
      <div className="flex flex-col gap-5 sm:gap-6">
        {receipt ? (
          <motion.section
            aria-labelledby="receipt-title"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: 'easeOut' }}
            className="flex flex-col items-center rounded-2xl border border-n200 bg-n0 px-5 py-8 text-center sm:px-8 sm:py-10"
          >
            <ReceiptSuccessIllustration />
            <motion.h1
              id="receipt-title"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: 'easeOut', delay: 0.1 }}
              className="mt-5 text-h1 font-bold text-ink"
            >
              Jawaban Anda berhasil dikirim
            </motion.h1>
            <motion.p
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: 'easeOut', delay: 0.2 }}
              className="mt-2 max-w-[46ch] text-body text-ink-muted"
            >
              Terima kasih telah mengisi <span className="wrap-anywhere font-medium text-ink">{receipt.survey_title ?? ctx.survey.title}</span>. Jawaban final sudah tercatat dan tidak dapat diubah lagi.
            </motion.p>
            <motion.p
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: 'easeOut', delay: 0.28 }}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-success-soft px-3.5 py-1 text-caption font-semibold text-success"
            >
              <span>Terkirim</span>
              <span aria-hidden="true">·</span>
              <span>{formatWIB(receipt.submitted_at)}</span>
            </motion.p>
          </motion.section>
        ) : (
          <section aria-labelledby="receipt-title" className="rounded-2xl border border-n200 bg-n0 p-5 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 id="receipt-title" className="text-h1 font-bold text-ink">Bukti pengiriman</h1>
              <Badge tone="neutral">Tidak ada di tab ini</Badge>
            </div>
            <p className="mt-2 max-w-[58ch] text-body text-ink-muted">
              {isInvitationUsed(ctx)
                ? 'Undangan ini sudah dipakai untuk mengirim jawaban, tetapi buktinya tidak tersimpan di tab ini.'
                : ctx.state === 'active'
                  ? 'Belum ada bukti pengiriman di tab ini. Bila Anda belum mengirim jawaban, buka survei untuk mengisinya.'
                  : 'Belum ada bukti pengiriman di tab ini.'}
            </p>
            {ctx.state === 'active' && !isInvitationUsed(ctx) && (
              <div className="mt-4"><ActionLink to={ROUTES.respondentIntro(token)}>Buka survei</ActionLink></div>
            )}
            <p className="mt-4 border-t border-n200 pt-4 wrap-anywhere text-body-sm font-medium text-ink">{ctx.survey.title}</p>
          </section>
        )}

        <StateView
          routeId="respondent-receipt"
          state={state}
          conflictTo={ROUTES.respondentReceipt(token)}
        >
          <div className="flex flex-col gap-5 sm:gap-6">
            {state === 'success' && <SuccessBanner title="Bukti berhasil dipulihkan">Jawaban Anda sudah tersimpan sebelumnya. Tidak ada respons kedua yang dibuat.</SuccessBanner>}
            {state === 'conflict' && (
              <Banner tone="warning" title="Jawaban ini pernah dikirim">
                Bila isinya sama, bukti lama ditampilkan. Bila isinya berubah, pengiriman kedua ditolak.
              </Banner>
            )}
            {retryError && (
              <Banner tone="danger" title="Bukti belum terverifikasi di server">
                <p>{retryError}</p>
                <p className="mt-1">
                  Simpan ID bukti dan kunci pengiriman Anda, lalu hubungi pengelola survei melalui kanal resmi:{' '}
                  <ContactChannel contact={ctx.profile.data_request_contact} empty="kontak pengelola belum ditetapkan." />
                </p>
              </Banner>
            )}

            {receipt ? (
              <section aria-label="Ringkasan bukti" className="overflow-hidden rounded-2xl border border-n200 bg-n0">
                <button
                  type="button"
                  aria-expanded={summaryOpen}
                  aria-controls="receipt-summary-panel"
                  onClick={() => setSummaryOpen((prev) => !prev)}
                  className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-left text-body-sm font-semibold text-ink outline-none focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring,var(--color-action))] sm:px-6"
                >
                  <span>Ringkasan bukti</span>
                  <ChevronDown
                    aria-hidden="true"
                    className={`size-4 shrink-0 text-ink-muted transition-transform duration-200 motion-reduce:transition-none ${summaryOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                <div
                  id="receipt-summary-panel"
                  aria-hidden={!summaryOpen}
                  className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${summaryOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] invisible'}`}
                >
                  <div className="overflow-hidden">
                    <div className="flex flex-col gap-4 border-t border-n200 px-5 py-4 sm:px-6">
                      <dl className="divide-y divide-n100 text-body-sm">
                        <div className="grid gap-1 py-2.5 first:pt-0 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-center">
                          <dt className="text-caption text-ink-muted">ID bukti</dt>
                          <dd className="flex flex-wrap items-center gap-2 wrap-anywhere">
                            <Code>{receipt.response_id}</Code>
                            <button
                              type="button"
                              tabIndex={summaryOpen ? 0 : -1}
                              aria-label="Salin ID bukti"
                              onClick={() => copyToClipboard(receipt.response_id, 'ID bukti')}
                              className="inline-flex size-11 cursor-pointer items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-n100 hover:text-ink focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring,var(--color-action))]"
                            >
                              <CopyIcon aria-hidden="true" className="size-4" />
                            </button>
                          </dd>
                        </div>
                        <div className="grid gap-1 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-center">
                          <dt className="text-caption text-ink-muted">Kunci pengiriman</dt>
                          <dd className="flex flex-wrap items-center gap-2 wrap-anywhere">
                            <Code>{receipt.idempotency_key}</Code>
                            <button
                              type="button"
                              tabIndex={summaryOpen ? 0 : -1}
                              aria-label="Salin kunci pengiriman"
                              onClick={() => copyToClipboard(receipt.idempotency_key, 'Kunci pengiriman')}
                              className="inline-flex size-11 cursor-pointer items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-n100 hover:text-ink focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring,var(--color-action))]"
                            >
                              <CopyIcon aria-hidden="true" className="size-4" />
                            </button>
                          </dd>
                        </div>
                        <div className="grid gap-1 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-baseline">
                          <dt className="text-caption text-ink-muted">Waktu server</dt>
                          <dd className="font-medium text-ink">{formatWIB(receipt.submitted_at)}</dd>
                        </div>
                        <div className="grid gap-1 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-baseline">
                          <dt className="text-caption text-ink-muted">Status</dt>
                          <dd className="font-medium text-ink">{RECEIPT_STATUS_LABEL[receipt.status] ?? receipt.status}</dd>
                        </div>
                        <div className="grid gap-1 py-2.5 last:pb-0 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-baseline">
                          <dt className="text-caption text-ink-muted">Versi survei</dt>
                          <dd className="font-medium text-ink">{receipt.version_number}</dd>
                        </div>
                      </dl>
                      <div className="flex flex-col items-start gap-3 border-t border-n200 pt-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex flex-col gap-1">
                          <p className="text-body-sm font-medium text-ink">Pastikan bukti tercatat di server</p>
                          <p className="text-caption text-ink-muted">
                            Mengecek ulang ke server bahwa jawaban Anda benar-benar tersimpan. Bila tidak ditemukan di server, jawaban belum tercatat—simpan ID bukti dan kunci pengiriman di atas untuk memulihkan bukti, atau hubungi pengelola survei.
                          </p>
                        </div>
                        <Button
                          variant="secondary"
                          weight="medium"
                          tabIndex={summaryOpen ? 0 : -1}
                          className="shrink-0 px-3 py-1.5 text-body-sm text-ink"
                          onClick={() => recover(receipt.response_id, storedKey)}
                          disabled={state === 'loading' || busy}
                          loading={busy}
                        >
                          {retried ? 'Tercatat di server' : 'Pulihkan bukti'}
                        </Button>
                      </div>
                      {retried && (
                        <Banner tone="success" title="Pengiriman terverifikasi">
                          Bukti <Code>{receipt.response_id}</Code> sudah tercatat di server tanpa membuat respons kedua.
                        </Banner>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            ) : (
              <>
                <Card className="flex flex-col gap-4">
                  <SectionTitle>Ringkasan bukti</SectionTitle>
                  <p className="text-body-sm text-ink-muted">
                    Bukti untuk tautan ini tidak tersimpan di tab ini. Bila jawaban sudah terkirim dan Anda mencatat ID bukti
                    serta kunci pengiriman, pulihkan bukti di bawah.
                  </p>
                </Card>

                <Card className="flex flex-col gap-3">
                  <SectionTitle>Pulihkan bukti</SectionTitle>
                  <p className="text-body-sm text-ink-muted">
                    Pemulihan hanya berhasil di browser yang sama dengan yang dipakai saat mengirim, sebelum browser itu ditutup.
                    Pemulihan tidak membuat respons baru.
                  </p>
                  <form className="flex flex-col gap-3" noValidate onSubmit={onRecover}>
                    <Field id="receipt-response-id" label="ID bukti" required error={recoverChecked && !recoverId.trim() ? 'Isi ID bukti.' : undefined}>
                      {(aria) => (
                        <TextInput {...aria} value={recoverId} onChange={(e) => setRecoverId(e.target.value)} autoComplete="off" spellCheck={false} />
                      )}
                    </Field>
                    <Field id="receipt-key" label="Kunci pengiriman" required error={recoverChecked && !recoverKey.trim() ? 'Isi kunci pengiriman.' : undefined}>
                      {(aria) => (
                        <TextInput {...aria} value={recoverKey} onChange={(e) => setRecoverKey(e.target.value)} autoComplete="off" spellCheck={false} />
                      )}
                    </Field>
                    <div className="flex sm:justify-end">
                      <Button type="submit" variant="secondary" weight="medium" className="px-3 py-1.5 text-body-sm text-ink" loading={busy}>
                        Pulihkan bukti
                      </Button>
                    </div>
                  </form>
                  <p className="text-caption text-ink-muted">
                    Bila pemulihan gagal, hubungi pengelola survei melalui kanal resmi organisasi:{' '}
                    <ContactChannel contact={ctx.profile.data_request_contact} empty="kontak pengendali belum ditetapkan." />
                  </p>
                </Card>
              </>
            )}

            {isDemoSurveyToken(token) ? (
              <nav aria-label="Navigasi bukti pengiriman" className="flex flex-wrap items-center justify-between gap-2 px-1">
                <PlainLink to={link(ROUTES.respondentIntro(token))} className="min-h-11 gap-2 font-medium text-ink no-underline hover:underline">
                  <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
                  Coba isi lagi
                </PlainLink>
                <PlainLink to={link(ROUTES.home)} className="min-h-11 gap-2 font-medium text-ink no-underline hover:underline">
                  Kembali ke beranda
                  <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                </PlainLink>
              </nav>
            ) : (
              <p className="px-1 text-caption text-ink-muted">
                {receipt && 'Pengisian selesai. Anda dapat menutup halaman ini. '}
                Permintaan akses, koreksi, penarikan, atau penghapusan diproses melalui kanal resmi penyelenggara.
              </p>
            )}
          </div>
        </StateView>
      </div>
      {feedbackTarget && feedbackTarget !== token && feedbackIdentity && (
        <FeedbackPopup
          token={feedbackTarget}
          identity={feedbackIdentity}
          onClose={() => setFeedbackIdentity(null)}
        />
      )}
    </Shell>
  );
}
