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
  BlockedNotice,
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
import { StateView, SuccessBanner } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { ROUTES, privacyRouteForOrganization } from '../lib/routes';
import { useToast } from '../components/Toast';
import { GuardianEvidenceSummary } from '../components/GuardianEvidence';
import { formatBytes, formatWIB } from '../lib/summary';
import { QuestionChoiceOptions, QuestionHeading, QuestionHint, SurveySectionHeader, groupQuestionsBySection } from '../components/survey-render';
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

const INVITE_LABEL_ID: Record<string, string> = {
  active: 'Aktif', used: 'Terpakai', revoked: 'Dicabut', expired: 'Kedaluwarsa',
};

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
  blockedState?: 'closed' | 'expired' | 'revoked';
  next?: 'intro' | 'receipt';
}

const BLOCKED_CODES: Record<string, LoadFailure['blockedState']> = {
  link_revoked: 'revoked',
  link_expired: 'expired',
  submission_revoked: 'revoked',
  submission_expired: 'expired',
  submission_closed: 'closed',
};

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
  const blockedState = BLOCKED_CODES[error.code];
  if (blockedState) {
    return { title: 'Tautan sudah tidak aktif', detail: 'Tautan ini tidak lagi menerima jawaban baru.', blockedState };
  }
  if (error.code === 'submission_used') {
    return {
      title: 'Undangan individual sudah dipakai',
      detail: 'Satu undangan hanya menerima satu respons final.',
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
    <Shell kind="respondent" title={failure.retry ? 'Survei belum dapat dimuat' : 'Tautan tidak dapat dibuka'}>
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4">
        <ErrorState title={failure.title} detail={failure.detail} />
        {failure.blockedState && <BlockedNotice state={failure.blockedState} />}
        <div className="flex flex-wrap gap-3">
          {failure.retry && <Button onClick={onRetry}>Coba lagi</Button>}
          {failure.next === 'intro' && <ActionLink to={ROUTES.respondentIntro(token)}>Buka pengantar</ActionLink>}
          {failure.next === 'receipt' && <ActionLink to={ROUTES.respondentReceipt(token)}>Lihat bukti pengiriman</ActionLink>}
          <ActionLink to={ROUTES.home} variant="secondary">Kembali ke beranda</ActionLink>
        </div>
      </div>
    </Shell>
  );
}

function MissingToken({ hideFooter = false }: { hideFooter?: boolean }) {
  return (
    <ol className="mb-5 flex flex-wrap gap-2" aria-label="Progres pengisian">
      {labels.map((label, i) => {
        const n = (i + 1) as 1 | 2 | 3 | 4;
        const current = n === step;
        const done = n < step;
        return (
          <li key={label} className="flex items-center gap-2">
            <span
              aria-current={current ? 'step' : undefined}
              className={`grid size-7 place-items-center rounded-full font-mono text-caption font-bold ${current ? 'bg-action text-n0' : done ? 'bg-success-soft text-success' : 'bg-n100 text-n600'
                }`}
            >
              {n}
            </span>
            <span className={`text-body-sm ${current ? 'font-bold text-ink' : 'text-ink-muted'}`}>{label}</span>
            {i < labels.length - 1 && <span aria-hidden="true" className="text-n400">·</span>}
          </li>
        );
      })}
    </ol>
  );
}

function MissingToken() {
  return (
    <Shell kind="respondent" title="Tautan tidak dikenal">
      <div className="mx-auto w-full max-w-[720px]">
        <EmptyState
          title="Tautan tidak dikenal"
          action={<ActionLink to={ROUTES.home} variant="secondary">Kembali ke beranda</ActionLink>}
        >
          Token pada URL tidak cocok dengan tautan aktif mana pun.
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
      onResume={() => onChoose('resume')}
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
        <p className="mt-1 text-caption text-ink-muted">Pemberitahuan versi {notice.version} · berlaku {notice.effective_date}</p>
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
      <section aria-label="Kartu pengantar" className="rounded-2xl border border-n200 bg-n0 p-5 sm:p-8">
        <p className="wrap-break-word text-h1 font-bold text-ink">{title}</p>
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

  return (
    <Shell kind="respondent" title={survey.title} subtitle={`Pengantar dan pemberitahuan · versi ${version.number}`} privacyHref={privacyRouteForContext(ctx)}>
      <StateView
        routeId="respondent-intro"
        state={effectiveState}
        permissionDetail="Akses ke tautan ini tidak tersedia untuk konteks Anda."
      >
        <div className="mx-auto flex max-w-[720px] flex-col gap-5">
          <Progress step={1} />

          {usedInvite && <Banner tone="warning" title="Undangan individual sudah dipakai">Satu undangan hanya menerima satu respons final. Buka tautan bukti bila perlu memeriksa pengiriman sebelumnya.</Banner>}
          {effectiveState === 'success' && <SuccessBanner title="Persetujuan tercatat">Lanjutkan ke formulir.</SuccessBanner>}
          {effectiveState === 'validation' && <ValidationSummary items={['Persetujuan wajib belum lengkap.', 'Konfirmasi kelayakan konteks belum dicentang.']} />}

          <Panel className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">Versi {version.number}</Badge>
              <Badge tone={isPublicLink ? 'neutral' : 'info'}>{isPublicLink ? 'Tautan umum' : 'Undangan individual'}</Badge>
              <Badge tone={guardianRequired ? 'warning' : 'neutral'}>{guardianRequired ? 'Dengan bukti pendukung' : 'Persetujuan diri'}</Badge>
            </div>
            <p className="text-body-sm text-ink"><span className="font-bold">Tujuan survei:</span> {survey.purpose}</p>
            <p className="text-caption text-ink-muted">Objek: {survey.object_label}</p>
          </Panel>

          <Card className="flex flex-col gap-3">
            <SectionTitle>Pemberitahuan sebelum item pertama</SectionTitle>
            <p className="font-mono text-caption tracking-mono text-ink-muted">Pemberitahuan versi {notice.version} · berlaku {notice.effective_date}</p>
            <dl className="flex flex-col gap-3">
              {[
                ['Tujuan', notice.purpose],
                ['Jenis data', notice.data_categories],
                ['Penerusan data ke pihak lain', notice.module15_usage],
                ['Retensi', notice.retention_text],
                ['Penerima', notice.recipients],
                ['Hak Anda', notice.rights],
                ['Persetujuan dengan bukti pendukung', notice.child_data_text],
                ['Transfer lintas negara', notice.cross_border_text],
              ].map(([term, detail]) => (
                <div key={term} className="border-b border-n200 pb-3 last:border-0 last:pb-0">
                  <dt className="text-caption font-bold text-ink-muted">{term}</dt>
                  <dd className="mt-1 break-words text-body-sm text-ink">{detail}</dd>
                </div>
              ))}
              <div className="border-b border-n200 pb-3">
                <dt className="text-caption font-bold text-ink-muted">Kontak</dt>
                {/* UIX-08: kanal = data_request_contact organisasi survei (fallback platform), bukan salinan teks notice. */}
                <dd className="mt-1 break-words text-body-sm text-ink">
                  <ContactChannel contact={profileContact} empty="Belum ditetapkan pengendali; hubungi pengelola survei melalui kanal resmi organisasi." />
                </dd>
              </div>
            </dl>
            <Banner tone="info" title="Tentang pemberitahuan ini">
              Pemberitahuan dapat dibaca tanpa akun dan tetap tersedia setelah versi survei ditutup.
            </Banner>
            <PolicyLinks className="border-t border-n200 pt-3" privacyHref={privacyRouteForContext(ctx)} />
          </Card>

          {choosing ? (
            <UnsentAttemptChoice
              token={token}
              onChoose={(choice) => {
                if (choice === 'restart') notify('Isian sebelumnya dihapus dari tab ini.');
                onChoose(choice);
              }}
            />
          ) : (
            <>
              <Card className="flex flex-col gap-3">
                <SectionTitle>Persetujuan</SectionTitle>
                <Checkbox
                  id="consent-kelayakan"
                  label="Saya mengonfirmasi kelayakan konteks pengisian ini."
                  checked={eligibility}
                  onChange={setEligibility}
                />
                <Checkbox
                  id="consent-utama"
                  label={<>Saya telah membaca pemberitahuan di atas dan menyetujui pemrosesan jawaban untuk tujuan survei ini.</>}
                  checked={consent}
                  onChange={setConsent}
                />
                {guardianRequired && (
                  <div className="rounded-md border border-warning-soft bg-n50 p-3">
                    <p className="text-body-sm font-bold text-ink">Bukti pendukung wajib</p>
                    <p className="mt-1 text-body-sm text-ink-muted">
                      Survei ini mewajibkan persetujuan disertai bukti pendukung. Unggah berkas bukti persetujuan Anda. Penyelenggara menyimpan
                      berkas apa adanya dan tidak memeriksa keasliannya; pengelola organisasi meninjau berkas setelah persetujuan dicatat.
                    </p>
                    <div className="mt-2 flex flex-col gap-2">
                      <Checkbox
                        id="consent-evidence"
                        label="Saya menyatakan memiliki berkas bukti persetujuan. Statusnya dinyatakan sendiri dan belum diverifikasi pengelola."
                        checked={guardianEvidence}
                        onChange={setGuardianEvidence}
                      />
                      <Field
                        id="guardian-file"
                        label="Berkas bukti pendukung"
                        hint="JPG, PNG, WebP, atau PDF, maksimal 5 MB."
                        error={guardianFileError ?? undefined}
                        required
                      >
                        {(aria) => (
                          <>
                            <TextInput
                              {...aria}
                              type="file"
                              accept="image/jpeg,image/png,image/webp,application/pdf"
                              onChange={(event) => {
                                const next = event.target.files?.[0] ?? null;
                                const problem = next ? guardianFileProblem(next) : null;
                                setGuardianFile(problem ? null : next);
                                setGuardianFileError(problem);
                              }}
                              className="file:me-3 file:rounded-sm file:bg-action-soft file:px-3 file:py-2 file:font-bold file:text-action"
                            />
                            {guardianFile && (
                              <p className="mt-1 text-caption text-ink-muted">
                                Terpilih: {guardianFile.name} · {formatBytes(guardianFile.size)}
                              </p>
                            )}
                          </>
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
                  </div>
                )}
                {!guardianRequired && (
                  <p className="text-caption text-ink-muted">Persetujuan diri tetap mencatat ConsentRecord dan versi notice.</p>
                )}
                {invitation && (
                  <p className="text-caption text-ink-muted">
                    Undangan individual: <Code>{invitation.code}</Code>. Status <Badge tone={invitation.status === 'active' ? 'success' : 'neutral'}>{INVITE_LABEL_ID[invitation.status]}</Badge>
                  </p>
                )}
              </Card>

              <div className="flex flex-col gap-2">
                {consentError && <Banner tone="danger" title="Persetujuan gagal dicatat">{consentError}</Banner>}
                <Button
                  block
                  disabled={!consentComplete || blocked || busy}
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
                        writeConsent(token, {
                          consent_id: record.consent_id,
                          respondent_click: true,
                          basis: record.basis,
                          notice_version: record.notice_version,
                          guardian_evidence_status: guardianRequired ? 'self_attested' : 'not_required',
                          guardian_evidence_ref: guardianRequired ? guardianRef.trim() : null,
                        }, { resume: attempt === 'resumed' });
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
                  Lanjut ke formulir
                </Button>
                {!consentComplete && !blocked && (
                  <p role="status" className="text-caption font-bold text-danger">
                    Tombol dinonaktifkan sampai persetujuan lengkap{guardianRequired ? ', pernyataan bukti dicentang, dan referensi atau berkas bukti diisi' : ''}.
                  </p>
                )}
                <PolicyLinks className="mt-2" privacyHref={privacyRouteForContext(ctx)} />
              </div>
            </>
          )}
        </div>
      </StateView>

    </Shell>
  );
}

/* ---------------- Formulir ---------------- */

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
  setOption: (code: string, optionId: string) => void;
  setText: (code: string, text: string) => void;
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
    <fieldset className="flex flex-col gap-3 rounded-md border border-n200 p-4" aria-describedby={showError && q.type === 'likert' ? `err-${q.id}` : undefined}>
      <legend className="px-1 text-body font-bold text-ink">
        {q.order}. {q.label} {q.required && <span className="text-danger">*</span>}
        {q.required && <span className="sr-only"> (wajib)</span>}
      </legend>
      <Label><Code>{q.code}</Code> · {q.section}</Label>
      {q.type === 'likert' ? (
        <div className="flex flex-col gap-2">
          {opts.map((o) => (
            <label
              key={o.id}
              htmlFor={`${token}-${q.id}-${o.id}`}
              className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md border px-3 text-body-sm text-ink ${value.optionId === o.id ? 'border-action bg-action-soft' : 'border-n200 hover:bg-n50'
                }`}
            >
              <Radio
                id={`${token}-${q.id}-${o.id}`}
                name={`${token}-${q.id}`}
                value={o.id}
                checked={value.optionId === o.id}
                aria-required={q.required || undefined}
                aria-invalid={showError || undefined}
                onChange={() => setOption(q.code, o.id)}
              />
              <span className="shrink-0 font-mono text-caption font-bold text-n700">{o.value}</span>
              <span className="min-w-0 flex-1 wrap-break-word">{o.label}</span>
            </label>
          ))}
          {showError && (
            <p id={`err-${q.id}`} className="text-caption font-bold text-danger">
              Item wajib ini belum dipilih. Pesan ditampilkan dekat item dan nilai lain tetap tersimpan.
            </p>
          )}
        </div>
      ) : (
        <ShortTextAnswer
          id={`${token}-${q.id}-text`}
          required={q.required}
          hint={q.hint}
          error={showError ? 'Item wajib ini belum diisi.' : undefined}
          value={value.text}
          onChange={(text) => setText(q.code, text)}
        />
      )}
    </fieldset>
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
    <section aria-labelledby="form-title" className="rounded-2xl border border-n200 bg-n0 p-5 sm:p-8">
      <h1 id="form-title" className="wrap-break-word text-h1 font-bold text-ink">{title}</h1>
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
  const [checked, setChecked] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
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

  const emptyRequired = items.filter((q) =>
    q.required && (q.type === 'likert' ? draft[q.code]?.optionId == null : (draft[q.code]?.text ?? '').trim() === ''),
  );
  useEffect(() => {
    if (checked && emptyRequired.length > 0) summaryRef.current?.focus();
  }, [checked, emptyRequired.length]);
  const answeredCount = items.filter((q) =>
    q.type === 'likert' ? draft[q.code]?.optionId != null : (draft[q.code]?.text ?? '').trim() !== '',
  ).length;

  if (loading) return <PublicLoading />;
  if (loadError) return <PublicLoadError token={token} error={loadError} onRetry={reload} />;
  if (!ctx) return <MissingToken />;
  if (!consentReady) return <PublicLoading />;
  const { survey, version, isPublicLink } = ctx;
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
    <Shell kind="respondent" title={`Formulir · ${survey.title}`} subtitle={`Versi ${version.number} · ${items.length} item · ${isPublicLink ? 'tautan umum' : 'undangan individual'}`} privacyHref={privacyRouteForContext(ctx)}>
      <StateView
        routeId="respondent-form"
        state={effectiveState}
        permissionDetail="Konteks akses untuk tautan ini tidak valid."
      >
        <div className="mx-auto flex max-w-[720px] flex-col gap-5">
          <Progress step={2} />

          {usedInvite && <Banner tone="warning" title="Undangan individual sudah dipakai">Satu undangan hanya menerima satu respons final. Buka tautan bukti bila perlu memeriksa pengiriman sebelumnya.</Banner>}

          {effectiveState === 'validation' && (
            <ValidationSummary items={['Item wajib kosong harus diisi.', 'Opsi yang dipilih harus berasal dari versi formulir ini.']} />
          )}
          {checked && emptyRequired.length > 0 && effectiveState === 'default' && (
            <div ref={summaryRef} tabIndex={-1} className="outline-none">
              <ValidationSummary items={emptyRequired.map((q) => `Item ${q.code} wajib belum diisi.`)} />
            </div>
          )}
          {(effectiveState === 'error') && (
            <Banner tone="danger" title="Koneksi terputus">
              Jawaban yang sudah diketik tetap tersimpan di perangkat selama halaman terbuka. Coba kirim ulang setelah koneksi kembali.
              Gangguan setelah penyimpanan tidak membatalkan respons.
            </Banner>
          )}
          {state === 'success' && <SuccessBanner title="Isian tersimpan sementara">Lanjut ke tinjauan sebelum kirim.</SuccessBanner>}

          <Card className="flex flex-col gap-4">
            <SectionTitle>Petunjuk</SectionTitle>
            <p className="text-body-sm text-ink-muted">{survey.instructions || 'Pilih satu jawaban pada setiap pernyataan.'}</p>
            <Divider />
            {items.map((q) => (
              <QuestionField
                key={q.id}
                q={q}
                token={token}
                value={draft[q.code] ?? { optionId: null, text: '' }}
                setOption={setOption}
                setText={setText}
                highlightEmpty={checked || effectiveState === 'validation'}
                options={ctx.options.filter((option) => option.question_id === q.id).sort((a, b) => a.order - b.order)}
              />
            ))}
          </Card>

          <Card className="flex flex-col gap-3">
            <SectionTitle>Progres dan koneksi</SectionTitle>
            <p className="text-body-sm text-ink">
              Terjawab {answeredCount} dari {items.length} item.
            </p>
            <progress
              className="h-2 w-full appearance-none overflow-hidden rounded-full border-0 bg-n100 accent-action [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-action [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-n100 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-action"
              value={answeredCount}
              max={Math.max(items.length, 1)}
              aria-label="Progres pengisian"
            />
            <Button variant="secondary" className="w-fit" onClick={() => setChecked(true)}>
              Periksa kelengkapan
            </Button>
            <PolicyLinks privacyHref={privacyRouteForContext(ctx)} />
          </Card>

          <div className="flex flex-col gap-2">
            <ActionLink
              to={ROUTES.respondentReview(token)}
              block
              disabled={blocked || emptyRequired.length > 0}
              onClick={() => markFlowEntry(token)}
            >
              Tinjau jawaban
            </ActionLink>
            {emptyRequired.length > 0 && !blocked && (
              <p role="status" className="text-caption font-bold text-danger">
                Lengkapi {emptyRequired.length} item wajib sebelum meninjau.
              </p>
            )}
            <ActionLink to={ROUTES.respondentIntro(token)} variant="secondary" block>
              Kembali ke pengantar
            </ActionLink>
            <PlainLink to={link(ROUTES.home)}>Tinggalkan formulir</PlainLink>
          </div>
        </div>
      </StateView>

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

  const rows = items.map((q) => {
    const value = draft[q.code] ?? { optionId: null, text: '' };
    const opt = q.type === 'likert' ? ctx?.options.find((o) => o.question_id === q.id && o.id === value.optionId) : undefined;
    const empty = q.required && (q.type === 'likert' ? !opt : value.text.trim() === '');
    return { q, value, opt, empty };
  });
  const emptyCount = rows.filter((r) => r.empty).length;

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
    const answers = rows.flatMap(({ q, value }): Array<{ question_code: string; option_id?: string; text?: string }> => {
      if (q.type === 'likert') {
        return value.optionId ? [{ question_code: q.code, option_id: value.optionId }] : [];
      }
      return value.text.trim() !== '' ? [{ question_code: q.code, text: value.text.trim() }] : [];
    });
    void submitResponse(token, key, consent.consent_id, answers)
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
        const message =
          error instanceof ApiError
            ? error.code === 'already_submitted'
              ? 'Undangan ini sudah digunakan untuk satu respons final.'
              : error.message
            : 'Koneksi gagal. Jawaban Anda tetap tersimpan di perangkat ini; coba kirim ulang.';
        setSubmitError(message);
        notify(message, 'danger');
      })
      .finally(() => setSubmitting(false));
  };
  return (
    <Shell kind="respondent" title="Tinjau jawaban" subtitle="Periksa kembali jawaban sebelum mengirim. Respons final tidak dapat diubah setelah terkirim." privacyHref={privacyRouteForContext(ctx)}>
      <StateView
        routeId="respondent-review"
        state={effectiveState}
        permissionDetail="Konteks pengiriman tidak cocok dengan tautan ini."
        conflictTo={ROUTES.respondentReceipt(token)}
      >
        <div className="mx-auto flex max-w-[720px] flex-col gap-5">
          <Progress step={3} />

          {retryOnly ? (
            <Banner tone="info" title="Respons sudah terkirim">Kirim ulang jawaban yang sama untuk membuka bukti pengiriman. Respons final tidak dapat diubah.</Banner>
          ) : usedInvite && <Banner tone="warning" title="Undangan individual sudah dipakai">Satu undangan hanya menerima satu respons final. Buka tautan bukti bila perlu memeriksa pengiriman sebelumnya.</Banner>}
          {effectiveState === 'validation' && <ValidationSummary items={['Item kosong ditandai di bawah.', 'Periksa kembali opsi sebelum mengirim.']} />}
          {emptyCount > 0 && effectiveState === 'default' && (
            <ValidationSummary items={rows.filter((r) => r.empty).map((r) => `Item ${r.q.code} masih kosong.`)} />
          )}
          {submitError && <Banner tone="danger" title="Pengiriman gagal">{submitError}</Banner>}
          {!consent && <Banner tone="warning" title="Persetujuan belum tercatat">Kembali ke pengantar untuk melengkapi persetujuan sebelum mengirim.</Banner>}

          <Card className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionTitle>{survey.title}</SectionTitle>
              <Badge tone="info">Versi {version.number}</Badge>
            </div>
            <Divider />
            <div className="hidden sm:block">
              <Table head={['Item', 'Jawaban', 'Status']}>
                {rows.map(({ q, value, opt, empty }) => (
                  <tr key={q.id}>
                    <Th><Code>{q.code}</Code><span className="mt-1 block text-caption font-normal text-ink-muted">{q.label}</span></Th>
                    <Td>
                      {opt ? (
                        <><span className="font-mono font-bold">{opt.value}</span> · {opt.label}</>
                      ) : value.text.trim() !== '' ? (
                        <span className="break-words">{value.text}</span>
                      ) : (
                        <span className="text-ink-muted">Kosong</span>
                      )}
                    </Td>
                    <Td>
                      {empty ? <Badge tone="danger">Perlu diperbaiki</Badge>
                        : opt || value.text.trim() !== '' ? <Badge tone="success">Terjawab</Badge>
                          : <Badge tone="neutral">Dilewati (opsional)</Badge>}
                    </Td>
                  </tr>
                ))}
              </Table>
            </div>
            <ul className="flex flex-col gap-3 sm:hidden">
              {rows.map(({ q, value, opt, empty }) => (
                <li key={q.id} className="rounded-md border border-n200 p-3">
                  <p className="font-mono text-caption font-bold text-ink"><Code>{q.code}</Code></p>
                  <p className="mt-1 text-body-sm text-ink">{q.label}</p>
                  <p className="mt-2 break-words text-body-sm text-ink">
                    {opt ? <><span className="font-mono font-bold">{opt.value}</span> · {opt.label}</> : value.text.trim() || <span className="text-ink-muted">Kosong</span>}
                  </p>
                  <div className="mt-2">
                    {empty ? <Badge tone="danger">Perlu diperbaiki</Badge>
                      : opt || value.text.trim() !== '' ? <Badge tone="success">Terjawab</Badge>
                        : <Badge tone="neutral">Dilewati (opsional)</Badge>}
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-caption text-ink-muted">
              Jawaban Anda ditampilkan pada tinjauan ini. Teks bebas tidak dimuat pada halaman publik lain.
            </p>
          </Card>

          <Card className="flex flex-col gap-3">
            <SectionTitle>Persetujuan dan pemberitahuan</SectionTitle>
            <dl className="grid gap-3 text-body-sm sm:grid-cols-2">
              <div><dt className="text-caption font-bold text-ink-muted">Versi pemberitahuan</dt><dd className="mt-1 text-ink">{consent?.notice_version ?? 'Tidak tercatat'}</dd></div>
              <div><dt className="text-caption font-bold text-ink-muted">Dasar persetujuan</dt><dd className="mt-1 text-ink">{consent?.basis ?? 'Tidak tercatat'}</dd></div>
              <div><dt className="text-caption font-bold text-ink-muted">Konfirmasi persetujuan</dt><dd className="mt-1 text-ink">{consent?.respondent_click ? 'Tercatat' : 'Tidak tercatat'}</dd></div>
              <div><dt className="text-caption font-bold text-ink-muted">Kelayakan konteks</dt><dd className="mt-1 text-ink">Terkonfirmasi pada pengantar</dd></div>
              <GuardianEvidenceSummary status={consent?.guardian_evidence_status ?? 'not_required'} />
            </dl>
          </Card>

          <Card className="flex flex-col gap-3">
            <SectionTitle>Kirim</SectionTitle>
            <p className="text-body-sm text-ink-muted">
              Sistem memeriksa versi yang ditampilkan, periode, izin, persetujuan, dan kelengkapan item sebelum kirim.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                disabled={blocked || emptyCount > 0}
                loading={submitting}
                onClick={onSubmit}
              >
                {retryOnly ? 'Kirim ulang jawaban' : 'Kirim jawaban'}
              </Button>
              <ActionLink to={ROUTES.respondentForm(token)} variant="secondary" disabled={blocked || retryOnly} onClick={() => markFlowEntry(token)}>Perbaiki jawaban</ActionLink>
            </div>
            {(blocked || emptyCount > 0) && (
              <p role="status" className="text-caption font-bold text-danger">
                Kirim dinonaktifkan. {emptyCount > 0 ? `${emptyCount} item wajib masih kosong. ` : ''}Periksa status akses di atas.
              </p>
            )}
            <PolicyLinks className="mt-2" privacyHref={privacyRouteForContext(ctx)} />
          </Card>
        </div>
      </StateView>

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
    <Shell kind="respondent" title="Bukti pengiriman" subtitle="ID bukti dan waktu server ditampilkan setelah transaksi final." privacyHref={privacyRouteForContext(ctx)}>
      <StateView
        routeId="respondent-receipt"
        state={state}
        conflictTo={ROUTES.respondentReceipt(token)}
      >
        <div className="mx-auto flex max-w-[720px] flex-col gap-5">
          <Progress step={4} />

          {state === 'success' && <SuccessBanner title="Bukti berhasil dipulihkan">Retry identik mengembalikan bukti yang sama, bukan respons kedua.</SuccessBanner>}
          {state === 'conflict' && (
            <Banner tone="warning" title="Retry dengan kunci yang sama">
              Kunci yang sama dan isi sama mengembalikan bukti lama. Kunci sama dengan isi berubah ditolak.
            </Banner>
          )}
          {retryError && <Banner tone="danger" title="Bukti gagal dipulihkan">{retryError}</Banner>}

          <Card className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionTitle>Respons final terkunci</SectionTitle>
              <Badge tone={receipt ? 'success' : 'neutral'}>{receipt ? 'Terkirim' : 'Belum ada bukti'}</Badge>
            </div>
            {receipt ? (
              <>
                <div className="hidden sm:block">
                  <Table head={['Field', 'Nilai']}>
                    <tr><Th>ID bukti</Th><Td><Code>{receipt.response_id}</Code></Td></tr>
                    <tr><Th>Versi</Th><Td>{receipt.version_number}</Td></tr>
                    <tr><Th>Waktu server</Th><Td>{formatWIB(receipt.submitted_at)}</Td></tr>
                    <tr><Th>Status</Th><Td>{RECEIPT_STATUS_LABEL[receipt.status] ?? receipt.status}</Td></tr>
                    <tr><Th>Kunci pengiriman</Th><Td><Code>{receipt.idempotency_key}</Code></Td></tr>
                  </Table>
                </div>
                <dl className="grid gap-3 sm:hidden">
                  <div><dt className="text-caption font-bold text-ink-muted">ID bukti</dt><dd className="mt-1 break-all"><Code>{receipt.response_id}</Code></dd></div>
                  <div><dt className="text-caption font-bold text-ink-muted">Versi</dt><dd className="mt-1">{receipt.version_number}</dd></div>
                  <div><dt className="text-caption font-bold text-ink-muted">Waktu server</dt><dd className="mt-1">{formatWIB(receipt.submitted_at)}</dd></div>
                  <div><dt className="text-caption font-bold text-ink-muted">Status</dt><dd className="mt-1">{RECEIPT_STATUS_LABEL[receipt.status] ?? receipt.status}</dd></div>
                  <div><dt className="text-caption font-bold text-ink-muted">Kunci pengiriman</dt><dd className="mt-1 break-all"><Code>{receipt.idempotency_key}</Code></dd></div>
                </dl>
              </>
            ) : (
              <p className="text-body-sm text-ink-muted">
                Bukti untuk tautan ini tidak tersimpan di tab ini. Bila jawaban sudah terkirim dan Anda mencatat ID bukti
                serta kunci pengiriman dari halaman bukti, pulihkan bukti di bawah.
              </p>
            )}
            <p className="text-caption text-ink-muted">
              Token, kredensial, dan isi jawaban tidak ditampilkan pada bukti maupun log audit.
            </p>
          </Card>

          {receipt ? (
            <Card className="flex flex-col gap-3">
              <SectionTitle>Retry setelah waktu tunggu</SectionTitle>
              <p className="text-body-sm text-ink-muted">
                Bila jaringan gagal sesudah commit, klien mengirim ulang dengan kunci yang sama dan menerima bukti yang sama.
              </p>
              <div className="flex flex-wrap gap-3">
                <Button variant="secondary" onClick={() => recover(receipt.response_id, storedKey)} disabled={state === 'loading' || busy} loading={busy}>
                  {retried ? 'Bukti sama dipulihkan' : 'Pulihkan bukti'}
                </Button>
                <ActionLink to={ROUTES.respondentIntro(token)} variant="secondary">Kembali ke pengantar</ActionLink>
              </div>
              {retried && (
                <Banner tone="success" title="Bukti identik">
                  <Code>{receipt.response_id}</Code> dikembalikan tanpa membuat respons kedua.
                </Banner>
              )}
            </Card>
          ) : (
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
                <div className="flex flex-wrap gap-3">
                  <Button type="submit" variant="secondary" loading={busy}>Pulihkan bukti</Button>
                  <ActionLink to={ROUTES.respondentIntro(token)} variant="secondary">Kembali ke pengantar</ActionLink>
                </div>
              </form>
              <p className="text-caption text-ink-muted">
                Bila pemulihan gagal, hubungi pengelola survei melalui kanal resmi organisasi:{' '}
                <ContactChannel contact={ctx.profile.data_request_contact} empty="kontak pengendali belum ditetapkan." />
              </p>
            </Card>
          )}

          <Card className="flex flex-col gap-3">
            <SectionTitle>Setelah pengiriman</SectionTitle>
            <p className="text-body-sm text-ink-muted">
              Jawaban final tidak dapat diubah oleh responden. Permintaan akses, koreksi, penarikan, atau penghapusan tetap diproses pihak berwenang melalui kanal resmi.
            </p>
            <PolicyLinks className="mt-1" privacyHref={privacyRouteForContext(ctx)} />
            <div className="flex flex-wrap gap-3">
              <PlainLink to={link(ROUTES.home)}>Kembali ke beranda</PlainLink>
              <PlainLink to={privacyRouteForContext(ctx)}>Baca kebijakan privasi</PlainLink>
            </div>
          </Card>
        </div>
      </StateView>

    </Shell>
  );
}
