'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ColumnDef } from '@tanstack/react-table';
import { CloudDownload } from 'runeicons-react/icons/CloudDownload';
import { Copy } from 'runeicons-react/icons/Copy';
import { FileDown } from 'runeicons-react/icons/FileDown';
import { Eye } from 'runeicons-react/icons/Eye';
import { RotateCw } from 'runeicons-react/icons/RotateCw';
import { X } from 'runeicons-react/icons/X';
import { Shell } from '../components/Shell';
import {
  Code,
  ContactChannel,
  EmptyState,
  PlainLink,
} from '../components/ui';
import { StateView, SuccessBanner, ValidationSummary } from '../components/StateView';
import { Field } from '../components/ui/field';
import { DataTable } from '../components/data-table';
import { Badge as UiBadge } from '../components/ui/badge';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../components/ui/sheet';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../components/ui/tooltip';
import { Button as UiButton } from '../components/ui/button';
import { withIconClass } from '../components/rune-icon';
import { Input as UiInput } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { CREATOR_PRESS, CheckboxField, CreatorActionLink, CreatorBadge, CreatorBanner, CreatorButton, CreatorCard, CreatorConfirmDialog, CreatorDivider, CreatorLabel, CreatorPanel, CreatorSectionTitle, IconActionButton, ProfileField } from './creator-ui';
import { useScreenState } from '../lib/state';
import { surveyNeverPublished } from './CreatorCore';
import { ROUTES } from '../lib/routes';
import type { ConsentRequired, Invitation } from '../lib/types';
import { findSurvey, versionsFor, questionsFor, publishedVersionFor } from '../lib/fixtures/surveys';
import { formatCount, formatDeadline, formatWIB, formatWIBDate, formatWIBTime, deadlineIsEndOfDay } from '../lib/summary';
import { getSummary, getResponses, downloadExport, printPublicLinkToken, ApiError, isAllVersionsSummary, type CombinedSummaryItem, type SummaryResult, type IndividualResponse, type ExcelExportFormat } from '../lib/api';
import { identityDisplayValue, identityFieldLabel } from '../lib/respondent-identity';
import { IDENTITY_LABELS, visibleIdentityFields, type IdentityKey } from '../../server/identity-schema';
import { formErrorFrom, messageOf, useFormError } from '../lib/form-error';
import { useToast } from '../components/Toast';
import {
  allAssignments,
  allInvitations,
  allPublicLinks,
  archiveSurvey,
  canManageAs,
  closeVersion,
  createInvitation,
  reissueInvitation,
  localGrantsFor,
  expiredGrantsFor,
  refreshAfterWrite,
  revokeInvitation,
  saveSettings,
  surveyNoticeOf,
  surveyProfileOf,
  useStore,
  deleteDraftSurvey,
  restoreSurvey,
  restoreSurveyVersion,
} from '../lib/store';
import { MissingSurvey, inaccessibleSurveySubtitle } from './CreatorCore';
import { SurveyWorkspaceChrome } from './creator-workspace';
import { absoluteRespondentUrl, readPublicLinkToken, rememberPublicLinkToken, type StoredPublicLinkToken } from '../lib/public-link-token';
import { canonicalPublicLink, publicLinkEffectiveState } from '../lib/public-links';
import { sectionDisplayName } from '../components/survey-render';
import {
  COLLECTION_MODE_LABEL,
  CONSENT_REQUIRED_LABEL,
  EMAIL_SEND_STATUS_LABEL,
  EMAIL_SEND_STATUS_TONE,
  INVITATION_STATUS_LABEL,
  INVITATION_STATUS_TONE,
  ORGANIZATION_TYPE_LABEL,
  STATUS_LABEL,
} from '../lib/labels';

const CopyIcon = withIconClass(Copy);
const RotateIcon = withIconClass(RotateCw);
const DownloadCsvIcon = withIconClass(CloudDownload);
const DownloadCodebookIcon = withIconClass(FileDown);

function ExportButton({ label, icon: Icon, disabled, describedBy, onClick }: {
  label: string;
  icon: typeof DownloadCsvIcon;
  disabled?: boolean;
  describedBy?: string;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <UiButton type="button" variant="outline" size="icon" className={`${CREATOR_PRESS} h-auto min-h-11 w-fit max-w-full px-3 py-2 whitespace-normal text-start`} aria-label={label} aria-describedby={describedBy} disabled={disabled} onClick={onClick}>
          <Icon className="size-4" />
          {label}
        </UiButton>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
const EyeIcon = withIconClass(Eye);
const XIcon = withIconClass(X);

const VERSION_STATUS_VARIANT = {
  draft: 'secondary',
  published: 'success',
  closed: 'warning',
  archived: 'outline',
} as const;

/* ---------------- Bagikan ---------------- */

/**
 * Galat konteks ekspor individual per field. Hanya kunci yang bermasalah diisi agar aria-invalid
 * dan fokus pertama yang kosong mengikuti urutan field di formulir.
 */
export function exportContextErrors(recipient: string, purpose: string): { recipient?: string; purpose?: string } {
  const errors: { recipient?: string; purpose?: string } = {};
  if (!recipient.trim()) errors.recipient = 'Penerima data wajib diisi.';
  if (!purpose.trim()) errors.purpose = 'Pemakaian data wajib diisi.';
  return errors;
}

/** Tanggal kalender lokal dalam format input date, tanpa pergeseran zona UTC. */
function localDateInputValue(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function shouldReplaceStoredPublicLinkToken(storedToken: string | null, bootstrapToken: string | null, bootstrapActive: boolean): boolean {
  return Boolean(bootstrapActive && bootstrapToken && storedToken !== bootstrapToken);
}

export function invitationEffectiveStatus(invitation: Pick<Invitation, 'status' | 'expires_at'>, now = Date.now()): Invitation['status'] {
  if (invitation.status !== 'active') return invitation.status;
  if (invitation.expires_at === null) return 'active';
  const at = Date.parse(invitation.expires_at);
  return Number.isNaN(at) || at < now ? 'expired' : 'active';
}

/** Undangan mati bisa diterbitkan ulang selama penugasannya belum punya undangan lain yang lebih baru. */
export function canReissueInvitation(invitation: Invitation, all: Invitation[]): boolean {
  const status = invitationEffectiveStatus(invitation);
  if (status !== 'revoked' && status !== 'expired') return false;
  // Bootstrap mengurutkan undangan dari yang terbaru.
  return all.find((other) => other.assignment_id === invitation.assignment_id)?.id === invitation.id;
}

export function answerQuestionLabel(questionLabel: string | undefined, code: string): string {
  return questionLabel ?? code;
}

export function combinedPresenceLabel(presentIn: number[], latestNumber = Math.max(...presentIn, 0)): string {
  const present = [...new Set(presentIn)].sort((a, b) => a - b);
  if (present.length === 0) return 'Tidak ada di versi terbit';
  const contiguous = present.every((number, index) => index === 0 || number === present[index - 1]! + 1);
  const first = present[0]!;
  const last = present[present.length - 1]!;
  if (contiguous && first > 1 && last >= latestNumber) return `Sejak v${first}`;
  if (contiguous && first === 1 && last === 1) return 'Ada di v1';
  if (contiguous && first === 1 && present.length > 1) return `Ada di v1–v${last}`;
  if (contiguous && first > 1) return `Ada di v${first}${last === first ? '' : `–v${last}`}`;
  return `Ada di ${present.map((number) => `v${number}`).join(', ')}`;
}

export function changedVersionsLabel(item: { changed?: boolean; changed_at?: string | null }): string | null {
  if (!item.changed) return null;
  return item.changed_at ? `Diubah ${formatWIB(item.changed_at)}` : 'Diubah pada versi terbaru';
}

export function CombinedSummaryItemCard({ item, index, latestNumber, showPresence }: { item: CombinedSummaryItem; index: number; latestNumber?: number; showPresence: boolean }) {
  const changedLabel = changedVersionsLabel(item);
  return (
    <CreatorCard className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {sectionDisplayName(item.section) && <CreatorLabel>{sectionDisplayName(item.section)}</CreatorLabel>}
          <p className="mt-1 wrap-anywhere text-body font-bold text-ink">{index + 1}. {item.label}</p>
          {(showPresence || changedLabel) && (
            <div className="mt-2 flex flex-wrap gap-2">
              {showPresence && <CreatorBadge tone="neutral">{combinedPresenceLabel(item.present_in, latestNumber)}</CreatorBadge>}
              {changedLabel && <CreatorBadge tone="warning">{changedLabel}</CreatorBadge>}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <CreatorBadge tone="neutral">Terjawab {formatCount(item.answered)}</CreatorBadge>
          <CreatorBadge tone="neutral">Dilewati {formatCount(item.skipped)}</CreatorBadge>
          <CreatorBadge tone="info">Total {formatCount(item.total)}</CreatorBadge>
        </div>
      </div>
      <CreatorDivider />
      {item.type === 'short_text' ? (
        <p className="text-body-sm text-ink">{item.free_text_count > 0 ? `${formatCount(item.free_text_count)} isian teks dalam dataset gabungan.` : 'Belum ada jawaban'}</p>
      ) : (
        <ul className="flex flex-col">
          {item.options.map((option) => (
            <li key={option.option_id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-n200 py-2 last:border-0">
              <Code>{option.value ?? '—'}</Code>
              <span className="min-w-0 flex-1 wrap-anywhere text-body-sm text-ink">{option.label}</span>
              {option.legacy && <CreatorBadge tone="warning">opsi lama</CreatorBadge>}
              <span className="text-body-sm font-bold text-ink">{formatCount(option.count)}</span>
              <span className="w-12 text-right text-body-sm text-ink-muted">
                {item.answered === 0 ? '—' : `${Math.round((option.count / item.answered) * 100)}%`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </CreatorCard>
  );
}

export function historyActionTone(action: 'close' | 'archive' | 'restore' | 'delete' | null): 'danger' | 'primary' {
  return action === 'restore' ? 'primary' : 'danger';
}

/** Sel tanggal-waktu bertumpuk dua baris: tanggal di atas, jam di bawah, agar kolom tabel tidak melebar. */
export function StackedWIB({ iso }: { iso: string }) {
  return (
    <div className="flex flex-col">
      <span>{formatWIBDate(iso)}</span>
      <span className="text-caption text-muted-foreground">{formatWIBTime(iso)}</span>
    </div>
  );
}

function InvitationEventTime({ label, iso }: { label: string; iso: string }) {
  return (
    <span className="flex flex-col text-caption text-muted-foreground">
      <span>{label}</span>
      <span>{formatWIBDate(iso)}</span>
      <span>{formatWIBTime(iso)}</span>
    </span>
  );
}

export function ResponsesPaginationControl({ shown, total, busy, onLoadMore }: { shown: number; total: number; busy: boolean; onLoadMore: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
      <p className="text-body-sm text-ink-muted" role="status">Menampilkan {formatCount(shown)} dari {formatCount(total)}</p>
      {shown < total ? <CreatorButton variant="secondary" loading={busy} disabled={busy} onClick={onLoadMore}>Muat lebih banyak</CreatorButton> : null}
    </div>
  );
}

const REISSUE_EXPIRY_ID = 'kedaluwarsa-terbit-ulang';

export function SharePage({ id }: { id: string }) {
  const { state } = useScreenState('creator-share');
  const notify = useToast();
  const { revision, session } = useStore();
  void revision;
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const latestPublishedVersion = publishedVersionFor(id);
  const hasPublishedVersion = Boolean(latestPublishedVersion);
  const canInvite = hasPublishedVersion && survey?.status !== 'closed' && survey?.status !== 'archived' && state !== 'closed';
  const [label, setLabel] = useState('');
  const [labelError, setLabelError] = useState<string | null>(null);
  const labelInputRef = useRef<HTMLInputElement | null>(null);
  const [expiresAt, setExpiresAt] = useState(() => localDateInputValue(30));
  const [recipientEmail, setRecipientEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [shareError, setShareError] = useState<{ title: string; message: string } | null>(null);
  const failShare = (title: string) => (error: unknown) =>
    setShareError({ title, message: error instanceof Error ? error.message : 'Periksa koneksi, lalu coba lagi.' });
  const [newInvite, setNewInvite] = useState<{ code: string; token: string } | null>(null);
  const newInviteRef = useRef<HTMLDivElement | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; code: string } | null>(null);
  const [reissueTarget, setReissueTarget] = useState<Invitation | null>(null);
  const [reissueExpiry, setReissueExpiry] = useState('');
  const [reissueError, setReissueError] = useFormError();
  const reissueGeneralError = messageOf(reissueError, null);
  const reissueNeedsDate = Boolean(reissueTarget?.expires_at && Date.parse(reissueTarget.expires_at) <= Date.now());

  useEffect(() => {
    if (newInvite) newInviteRef.current?.focus();
  }, [newInvite]);

  const links = allPublicLinks().filter((linkItem) => linkItem.survey_id === id);
  const invites = allInvitations().filter((invite) => invite.survey_id === id);
  const assignments = allAssignments();
  const [copied, setCopied] = useState<string | null>(null);
  const [printedLink, setPrintedLink] = useState<StoredPublicLinkToken | null>(null);
  const [printBusy, setPrintBusy] = useState(false);
  const [tokenConfirm, setTokenConfirm] = useState(false);

  // Jumlah `size` dijaga di bawah 670 px: tepat sebelum tabel menjadi kartu, kolom Aksi tetap terlihat tanpa digeser.
  const invitationColumns: ColumnDef<(typeof invites)[number]>[] = [
    {
      accessorKey: 'code',
      header: 'Tautan undangan',
      size: 104,
      enableHiding: false,
      meta: { card: 'bare', className: 'whitespace-normal' },
      cell: ({ row }) => {
        const invite = row.original;
        const active = invitationEffectiveStatus(invite) === 'active';
        const url = invite.token ? absoluteRespondentUrl(invite.token) : null;
        return (
          <div className="flex flex-col gap-1">
            {active && url ? (
              <span className="flex min-w-0 items-center gap-1">
                <PlainLink to={ROUTES.respondentIntro(invite.token ?? '')} className="min-h-[44px] min-w-0 flex-1 truncate font-mono text-caption" aria-label={`Buka undangan ${invite.code}`}>
                  {url}
                </PlainLink>
                <IconActionButton
                  label={`Salin tautan undangan ${invite.code}`}
                  icon={CopyIcon}
                  onClick={() => void copyLink(url, invite.token ?? '')}
                />
                {copied === invite.token ? <span className="text-caption text-muted-foreground">Tersalin</span> : null}
              </span>
            ) : active ? (
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-caption text-muted-foreground">Tautan tidak tersedia</span>
                <CreatorButton
                  type="button"
                  variant="secondary"
                  className="h-auto min-h-10 px-3 text-caption whitespace-normal"
                  aria-label={`Buat ulang tautan undangan ${invite.code}`}
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    setShareError(null);
                    void reissueInvitation(invite.id)
                      .then((created) => {
                        setNewInvite(created);
                        notify(`Tautan undangan ${created.code} dibuat.`);
                      })
                      .catch(failShare('Tautan undangan belum dibuat ulang'))
                      .finally(() => setBusy(false));
                  }}
                >
                  Buat ulang tautan
                </CreatorButton>
              </span>
            ) : (
              <span className="text-caption text-muted-foreground">Tautan tidak aktif</span>
            )}
          </div>
        );
      },
    },
    {
      id: 'participant',
      header: 'Penerima',
      size: 168,
      meta: { className: 'whitespace-normal' },
      cell: ({ row }) => {
        const invite = row.original;
        const assignment = assignments.find((a) => a.id === invite.assignment_id);
        return (
          <div className="flex flex-col items-start gap-1">
            <span className="wrap-anywhere">{assignment?.label ?? 'Tanpa label'}</span>
            {invite.recipient_email ? <span className="break-all text-caption text-muted-foreground">{invite.recipient_email}</span> : null}
            {invite.recipient_email && invite.email_status ? (
              <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-muted-foreground">
                Email
                <UiBadge variant={EMAIL_SEND_STATUS_TONE[invite.email_status]}>{EMAIL_SEND_STATUS_LABEL[invite.email_status]}</UiBadge>
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      size: 112,
      meta: { card: 'bare', className: 'whitespace-normal' },
      // Undangan berstatus sama diurutkan menurut waktu dipakai atau dicabut.
      sortingFn: (a, b) => {
        const key = ({ status, used_at, revoked_at }: Invitation) => `${status} ${used_at ?? revoked_at ?? ''}`;
        return key(a.original).localeCompare(key(b.original));
      },
      cell: ({ row }) => {
        const invite = row.original;
        const effectiveStatus = invitationEffectiveStatus(invite);
        const archived = effectiveStatus === 'revoked' && invite.revoked_reason === 'survey_archived';
        return (
          <div className="flex flex-col items-start gap-1">
            {archived ? (
              <>
                <UiBadge variant="neutral">Tidak aktif</UiBadge>
                <span className="text-caption text-muted-foreground">Survei diarsipkan</span>
              </>
            ) : (
              <UiBadge variant={INVITATION_STATUS_TONE[effectiveStatus]}>{INVITATION_STATUS_LABEL[effectiveStatus]}</UiBadge>
            )}
            {invite.used_at ? <InvitationEventTime label="Dipakai" iso={invite.used_at} /> : null}
            {invite.revoked_at ? <InvitationEventTime label="Dicabut" iso={invite.revoked_at} /> : null}
          </div>
        );
      },
    },
    {
      accessorKey: 'expires_at',
      header: 'Berlaku sampai',
      size: 144,
      meta: { className: 'whitespace-normal' },
      cell: ({ row }) => {
        if (!row.original.expires_at) return 'Tanpa batas';
        return deadlineIsEndOfDay(row.original.expires_at)
          ? formatDeadline(row.original.expires_at)
          : <StackedWIB iso={row.original.expires_at} />;
      },
    },
    {
      id: 'actions',
      header: 'Aksi',
      size: 136,
      enableSorting: false,
      enableHiding: false,
      meta: { card: 'actions' },
      cell: ({ row }) => invitationEffectiveStatus(row.original) === 'active' ? (
        <div className="flex @2xl/data-table:justify-end">
          <IconActionButton
            label={`Cabut undangan ${row.original.code}`}
            icon={XIcon}
            danger
            disabled={busy}
            onClick={() => {
              setShareError(null);
              setRevokeTarget({ id: row.original.id, code: row.original.code });
            }}
          />
        </div>
      ) : canInvite && canReissueInvitation(row.original, invites) ? (
        <div className="flex @2xl/data-table:justify-end">
          <CreatorButton
            type="button"
            variant="secondary"
            className="px-3 text-caption"
            aria-label={`Terbitkan ulang undangan ${row.original.code}`}
            disabled={busy}
            onClick={() => {
              const lapsed = row.original.expires_at !== null && Date.parse(row.original.expires_at) <= Date.now();
              setShareError(null);
              setReissueError(null);
              setReissueExpiry(lapsed ? localDateInputValue(30) : '');
              setReissueTarget(row.original);
            }}
          >
            Terbitkan ulang
          </CreatorButton>
        </div>
      ) : <span className="text-caption text-muted-foreground">Tidak ada aksi</span>,
    },
  ];

  function revealToken() {
    setPrintBusy(true);
    void printPublicLinkToken(id)
      .then((issued) => {
        setPrintedLink({ linkId: issued.id, token: issued.token });
        rememberPublicLinkToken(id, issued.token, issued.id);
        notify('Tautan umum baru diterbitkan; tautan lama tidak berlaku lagi.');
        return refreshAfterWrite();
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Tautan gagal diganti.', 'danger'))
      .finally(() => setPrintBusy(false));
  }

  async function copyLink(url: string, key: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(key);
      notify('Tautan disalin ke papan klip.');
    } catch {
      setCopied(key);
      notify(`Salin tautan: ${url}`, 'info');
    }
  }

  const linkStateFor = (linkItem: (typeof links)[number]) => publicLinkEffectiveState({
    link: linkItem,
    version: versionsFor(id).find((version) => version.id === linkItem.version_id),
    survey,
    latestPublishedVersion,
  });

  const bootstrapActiveLink = links.find((linkItem) => Boolean(linkItem.token) && linkStateFor(linkItem).active) ?? null;
  const bootstrapActiveLinkId = bootstrapActiveLink?.id ?? null;
  const bootstrapActiveToken = bootstrapActiveLink?.token ?? null;
  useEffect(() => {
    const stored = readPublicLinkToken(id);
    if (bootstrapActiveLinkId && bootstrapActiveToken && shouldReplaceStoredPublicLinkToken(stored?.token ?? null, bootstrapActiveToken, true)) {
      rememberPublicLinkToken(id, bootstrapActiveToken, bootstrapActiveLinkId);
      setPrintedLink({ linkId: bootstrapActiveLinkId, token: bootstrapActiveToken });
      return;
    }
    setPrintedLink(stored);
  }, [id, bootstrapActiveLinkId, bootstrapActiveToken]);

  const canonicalLink = canonicalPublicLink({ links, versions: versionsFor(id), survey, latestPublishedVersion, stored: printedLink });
  const canonicalLinkState = canonicalLink?.state ?? null;
  const canonicalToken = canonicalLink?.token ?? null;
  const canonicalUrl = canonicalToken ? absoluteRespondentUrl(canonicalToken) : null;
  const canRotateLink = Boolean(canonicalLinkState?.active) && state !== 'loading' && state !== 'closed';

  if (!survey || !canManage) {
    return (
      <Shell kind="creator" title="Bagikan survei" subtitle={inaccessibleSurveySubtitle(survey)}>
        <MissingSurvey />
      </Shell>
    );
  }

  const shareBody = (
    <Shell kind="creator" title="Ruang kerja survei">
      <SurveyWorkspaceChrome id={id} activeTab="share" />
      <StateView
        routeId="creator-share"
        state={state}
        emptyTitle="Belum ada tautan atau undangan"
        emptyDetail="Buat tautan umum atau undangan khusus untuk mulai menerima respons."
        permissionDetail="Hanya pemilik atau admin organisasi survei yang dapat membuat dan mencabut undangan."
      >
        <div className="mt-5 flex flex-col gap-5">
          {state === 'success' && <SuccessBanner title="Tautan siap dibagikan">Salin tautan atau kirim kode undangan kepada peserta.</SuccessBanner>}
          {state === 'validation' && <ValidationSummary items={['Masa berlaku undangan harus diisi.', 'Kode undangan tidak boleh sama dengan kode yang sudah ada.']} />}
          {state === 'expired' && <CreatorBanner tone="warning" title="Tautan kedaluwarsa">Tautan yang kedaluwarsa tidak menerima respons baru.</CreatorBanner>}
          {state === 'revoked' && <CreatorBanner tone="danger" title="Undangan dicabut">Kode yang dicabut tidak dapat dipakai lagi.</CreatorBanner>}
          {shareError && <CreatorBanner tone="danger" title={shareError.title}>{shareError.message}</CreatorBanner>}

          <CreatorCard className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CreatorSectionTitle>Tautan umum</CreatorSectionTitle>
              <UiBadge variant={canonicalLinkState?.active ? 'success' : 'warning'}>{canonicalLinkState?.active ? 'Aktif' : 'Tidak aktif'}</UiBadge>
            </div>
            <p className="max-w-[70ch] text-body-sm text-ink-muted">
              Pakai tautan ini bila siapa saja boleh mengisi survei. Tautan tetap sama saat Anda menerbitkan perubahan dan selalu membuka versi terbaru.
            </p>
            <div className="relative rounded-lg border border-border bg-n50 p-4 pr-28">
              {canonicalUrl && canonicalLinkState?.active ? (
                <p className="break-all font-mono text-body-sm font-bold tracking-mono text-foreground">{canonicalUrl}</p>
              ) : (
                <p className="text-body-sm text-ink-muted">
                  {canonicalLink ? 'Tautan ini tidak bisa ditampilkan lagi. Pilih Ganti tautan untuk membuat yang baru.' : 'Belum ada tautan umum aktif. Terbitkan survei untuk membuatnya.'}
                </p>
              )}
              {canonicalLinkState?.detail && <p className="mt-2 text-caption text-ink-muted">{canonicalLinkState.detail}</p>}
              <div className="absolute right-2 top-2 flex gap-1">
                <IconActionButton label={canonicalToken && copied === canonicalToken ? 'Tersalin' : 'Salin tautan'} icon={CopyIcon} disabled={!canonicalUrl || !canonicalLinkState?.active} onClick={() => canonicalUrl && void copyLink(canonicalUrl, canonicalToken ?? '')} />
                <IconActionButton label="Ganti tautan" icon={RotateIcon} disabled={!canRotateLink || printBusy} onClick={() => {
                  setShareError(null);
                  setTokenConfirm(true);
                }} />
              </div>
            </div>
          </CreatorCard>

          <CreatorCard className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CreatorSectionTitle>Undangan khusus</CreatorSectionTitle>
              <CreatorBadge tone="neutral">{formatCount(invites.length)} kode</CreatorBadge>
            </div>
            <p className="max-w-[70ch] text-body-sm text-ink-muted">
              Pakai undangan khusus bila setiap peserta hanya boleh mengisi sekali. Tiap orang mendapat kode dan tautan berbeda.
            </p>
            {!hasPublishedVersion && (
              <p className="text-caption text-ink-muted">Terbitkan satu versi terlebih dahulu; undangan hanya dapat dibuat untuk versi terbit.</p>
            )}
            {hasPublishedVersion && !canInvite && (
              <p className="text-caption text-ink-muted">Survei sudah ditutup atau diarsipkan, sehingga undangan baru tidak dapat dibuat.</p>
            )}
            <div className="grid gap-3 @2xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(10rem,14rem)_auto]">
              <Field id="penugasan-baru" label="Nama kelompok penerima" error={labelError ?? undefined}>
                {(aria) => (
                  <UiInput
                    ref={labelInputRef}
                    {...aria}
                    value={label}
                    onChange={(e) => {
                      setLabel(e.target.value);
                      if (labelError) setLabelError(null);
                    }}
                    placeholder="Kelas 7A"
                  />
                )}
              </Field>
              <Field id="email-penerima-baru" label="Email penerima" hint="Opsional. Bila diisi, undangan dikirim ke alamat ini.">
                {(aria) => (
                  <UiInput
                    {...aria}
                    type="email"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder="nama@contoh.org"
                    autoComplete="off"
                  />
                )}
              </Field>
              <Field id="kedaluwarsa-baru" label="Berlaku sampai" hint="Kode tidak berlaku setelah tanggal ini.">
                {(aria) => <UiInput {...aria} type="date" min={localDateInputValue()} value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />}
              </Field>
              <div className="@2xl/main:pt-7">
                <CreatorButton className="w-full @2xl/main:w-auto" disabled={state === 'loading' || !canInvite || busy} loading={busy} onClick={() => {
                  if (!label.trim()) {
                    setLabelError('Isi nama kelompok penerima terlebih dahulu.');
                    labelInputRef.current?.focus();
                    return;
                  }
                  setLabelError(null);
                  setBusy(true);
                  setShareError(null);
                  setNewInvite(null);
                  void createInvitation(id, label.trim(), expiresAt, recipientEmail.trim() || undefined)
                    .then((created) => {
                      setLabel('');
                      setRecipientEmail('');
                      setNewInvite(created);
                      notify(`Undangan ${created.code} dibuat.`);
                    })
                    .catch(failShare('Undangan belum dibuat'))
                    .finally(() => setBusy(false));
                }}>Buat kode undangan</CreatorButton>
              </div>
            </div>
            {newInvite && (
              <div ref={newInviteRef} tabIndex={-1} className="scroll-mt-24">
                <CreatorBanner tone="success" title={`Undangan ${newInvite.code} dibuat`}>
                  <div className="flex flex-wrap items-center gap-3">
                    <PlainLink to={ROUTES.respondentIntro(newInvite.token)} className="min-h-[44px] break-all">{absoluteRespondentUrl(newInvite.token)}</PlainLink>
                    <CreatorButton
                      type="button"
                      variant="secondary"
                      onClick={() => void copyLink(absoluteRespondentUrl(newInvite.token), newInvite.token)}
                    >
                      {copied === newInvite.token ? 'Tersalin' : 'Salin tautan'}
                    </CreatorButton>
                  </div>
                </CreatorBanner>
              </div>
            )}
            {invites.length > 0 ? (
              <div className="flex flex-col gap-3 pt-2">
                <TooltipProvider>
                  <DataTable
                    cards
                    fixedLayout
                    columns={invitationColumns}
                    data={invites}
                    caption="Daftar undangan khusus survei"
                    emptyMessage="Belum ada undangan khusus."
                    compact
                    filterPlaceholder="Cari undangan…"
                    filterText={(invite) => {
                      const assignment = assignments.find((a) => a.id === invite.assignment_id);
                      return `${invite.code} ${assignment?.label ?? ''} ${assignment?.participant_ref ?? ''} ${invite.recipient_email ?? ''}`;
                    }}
                  />
                </TooltipProvider>
              </div>
            ) : (
              <p className="pt-2 text-body-sm text-ink-muted">Belum ada undangan khusus.</p>
            )}
          </CreatorCard>
        </div>
      </StateView>

    </Shell>
  );

  return (
    <>
      {shareBody}
      <CreatorConfirmDialog
        open={tokenConfirm}
        title="Ganti tautan umum?"
        detail="Tautan umum yang lama langsung berhenti berlaku dan tidak bisa dipulihkan. Responden harus memakai tautan baru."
        confirmLabel="Ganti tautan"
        tone="primary"
        onClose={() => setTokenConfirm(false)}
        onConfirm={() => {
          setTokenConfirm(false);
          revealToken();
        }}
      />
      <CreatorConfirmDialog
        open={Boolean(revokeTarget)}
        title="Cabut kode undangan ini?"
        detail={revokeTarget
          ? `Kode ${revokeTarget.code} tidak dapat dipakai lagi. Responden yang sudah mengirim jawaban tidak terpengaruh.`
          : ''}
        confirmLabel="Cabut undangan"
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => {
          const target = revokeTarget;
          if (!target) return;
          setRevokeTarget(null);
          void revokeInvitation(target.id)
            .then(() => notify('Undangan dicabut.'))
            .catch(failShare('Undangan belum dicabut'));
        }}
      />
      <CreatorConfirmDialog
        open={reissueTarget !== null}
        tone="primary"
        title="Terbitkan ulang undangan ini?"
        detail={`Kode ${reissueTarget?.code ?? ''} tetap tidak aktif. Peserta mendapat kode dan tautan baru yang perlu Anda bagikan sendiri; email tidak dikirim ulang.`}
        confirmLabel="Terbitkan ulang"
        busy={busy}
        onClose={() => setReissueTarget(null)}
        onConfirm={() => {
          if (!reissueTarget) return;
          if (reissueNeedsDate && !reissueExpiry) {
            setReissueError({ id: REISSUE_EXPIRY_ID, message: 'Pilih tanggal baru.' });
            return;
          }
          setReissueError(null);
          setBusy(true);
          setNewInvite(null);
          void reissueInvitation(reissueTarget.id, reissueExpiry || undefined)
            .then((created) => {
              // Ditutup bersamaan agar fokus berpindah ke tautan baru, bukan ke tombol yang sudah hilang.
              setReissueTarget(null);
              setNewInvite(created);
              notify(`Undangan ${created.code} dibuat.`);
            })
            .catch((error: unknown) => setReissueError(formErrorFrom(error, { validation_error: REISSUE_EXPIRY_ID }, 'Periksa koneksi, lalu coba lagi.')))
            .finally(() => setBusy(false));
        }}
      >
        <Field
          id={REISSUE_EXPIRY_ID}
          label="Berlaku sampai"
          hint={reissueNeedsDate
            ? 'Batas waktu undangan lama sudah lewat, jadi pilih tanggal baru.'
            : reissueTarget?.expires_at
              ? `Kosongkan untuk memakai batas undangan lama: ${formatDeadline(reissueTarget.expires_at)}.`
              : 'Kosongkan bila undangan berlaku tanpa batas waktu.'}
          error={messageOf(reissueError, REISSUE_EXPIRY_ID)}
        >
          {(aria) => (
            <UiInput
              {...aria}
              type="date"
              min={localDateInputValue()}
              value={reissueExpiry}
              onChange={(e) => {
                setReissueExpiry(e.target.value);
                setReissueError(null);
              }}
            />
          )}
        </Field>
        {reissueGeneralError && <CreatorBanner tone="danger" title="Undangan belum diterbitkan ulang">{reissueGeneralError}</CreatorBanner>}
      </CreatorConfirmDialog>
    </>
  );
}

/* ---------------- Hasil ---------------- */

const EXCEL_FORMAT_NAMES = {
  xlsx_general: 'Excel',
  xlsx: 'Excel Technostress',
} satisfies Record<ExcelExportFormat, string>;

export function ResultsPage({ id }: { id: string }) {
  const notify = useToast();
  const { revision, session, grants, settings, admin } = useStore();
  void revision;
  const { state } = useScreenState('creator-results');
  // Daftar survei dari bootstrap server; sebelum itu tidak ada data nyata yang boleh dirender (NEW-UX-A).
  const survey = admin?.surveys.find((entry) => entry.id === id);
  const versionList = versionsFor(id);
  const selectableVersions = versionList.filter((version) => version.status !== 'draft');
  const [summary, setSummary] = useState<SummaryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [exportRequested, setExportRequested] = useState(false);
  const [excelVersion, setExcelVersion] = useState('all');
  const [excelError, setExcelError] = useState<{ format: ExcelExportFormat; message: string } | null>(null);
  const [excelBusy, setExcelBusy] = useState<ExcelExportFormat | null>(null);
  // BF-07: ekspor per responden wajib menyebut penerima dan tujuan.
  const [exportRecipient, setExportRecipient] = useState('');
  const [exportPurpose, setExportPurpose] = useState('');
  const [exportErrors, setExportErrors] = useState<{ recipient?: string; purpose?: string }>({});
  const [responses, setResponses] = useState<IndividualResponse[] | null>(null);
  const [responsesTotal, setResponsesTotal] = useState<number | null>(null);
  const [responsesError, setResponsesError] = useState<Error | null>(null);
  const [responsesBusy, setResponsesBusy] = useState(false);
  const [selectedResponse, setSelectedResponse] = useState<IndividualResponse | null>(null);
  const resultVersions = selectableVersions.filter((version) => version.published_at !== null);
  const fieldsForResponse = (response: IndividualResponse) => {
    const version = resultVersions.find((item) => item.id === response.version_id);
    const fields = visibleIdentityFields(version).map(({ key, label }) => ({ key, label }));
    if (!version?.identity_schema) {
      for (const key of ['gender', 'age'] as const) {
        if (identityDisplayValue(response, key) != null && !fields.some((field) => field.key === key)) {
          fields.push({ key, label: IDENTITY_LABELS[key] });
        }
      }
    }
    return fields;
  };
  const responseIdentityColumns = new Map<IdentityKey, string>();
  for (const version of [...resultVersions].reverse()) {
    for (const { key, label } of visibleIdentityFields(version)) {
      if (!responseIdentityColumns.has(key)) responseIdentityColumns.set(key, label);
    }
  }
  for (const response of responses ?? []) {
    for (const { key, label } of fieldsForResponse(response)) {
      if (!responseIdentityColumns.has(key)) responseIdentityColumns.set(key, label);
    }
  }
  const responseColumns: ColumnDef<IndividualResponse>[] = [
    ...[...responseIdentityColumns].map(([key, label]): ColumnDef<IndividualResponse> => ({
      id: `respondent_${key}`,
      header: identityFieldLabel(key, label),
      accessorFn: (response) => key === 'age' ? response.respondent_age : identityDisplayValue(response, key),
      cell: ({ row }) => (
        <span className="wrap-anywhere text-body-sm">
          {fieldsForResponse(row.original).some((field) => field.key === key)
            ? identityDisplayValue(row.original, key) ?? 'Tidak tercatat'
            : 'Tidak diminta'}
        </span>
      ),
    })),
    {
      accessorKey: 'version_number',
      header: 'Versi',
      cell: ({ row }) => `v${row.original.version_number ?? '?'}`,
    },
    {
      accessorKey: 'submitted_at',
      header: 'Dikirim',
      cell: ({ row }) => <StackedWIB iso={row.original.submitted_at} />,
    },
    {
      accessorKey: 'collection_mode',
      header: 'Jalur',
      cell: ({ row }) => COLLECTION_MODE_LABEL[row.original.collection_mode] ?? row.original.collection_mode,
    },
    {
      id: 'answers',
      header: 'Jawaban',
      accessorFn: (response) => response.answers.length,
    },
    {
      id: 'actions',
      header: 'Aksi',
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => (
        <div className="flex justify-end">
          <IconActionButton
            label={`Lihat jawaban ${row.original.id}`}
            icon={EyeIcon}
            onClick={() => setSelectedResponse(row.original)}
          />
        </div>
      ),
    },
  ];

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void getSummary(id)
      .then((data) => {
        if (!cancelled) setSummary(data);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error : new Error('Ringkasan gagal dimuat.'));
          setSummary(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const denied = loadError instanceof ApiError && loadError.status === 403;
  const responsesDenied = responsesError instanceof ApiError && responsesError.status === 403;
  // Grant dibaca dari bootstrap server lewat store, bukan fixture (NEW-UX-A), tetapi tetap per akun+survei.
  const myGrants = localGrantsFor(session?.id ?? '').filter((grant) => grant.survey_id === id);
  const canManage = canManageAs(session, survey);
  const expiredGrants = expiredGrantsFor(session?.id ?? '').filter((grant) => grant.survey_id === id);
  const accessExpired = !canManage && myGrants.length === 0 && expiredGrants.length > 0;
  // Server: canExport/canReadIndividual/canExportIndividual mengembalikan true untuk pengelola (pemilik atau org_admin lingkup).
  const exportAllowed = canManage || myGrants.some((grant) => grants[grant.id]?.export);
  const individualAllowed = canManage || (myGrants.some((grant) => grants[grant.id]?.read) && Boolean(settings[id]?.allowIndividual));
  // Cermin server canReadFreeText: pengelola selalu boleh; pemegang grant butuh can_read_free_text.
  // CSV memuat baris per responden: server mensyaratkan izin ekspor dan izin baca individual (canExportIndividual).
  const csvAllowed = exportAllowed && individualAllowed;
  const individualExportBlockedReason = !exportAllowed || csvAllowed
    ? null
    : myGrants.some((grant) => grants[grant.id]?.read)
      ? 'Pengaturan survei belum mengizinkan petugas membaca jawaban individual, jadi CSV dan Excel tidak dapat diunduh. Kodebook tetap dapat diunduh.'
      : 'CSV dan Excel memuat jawaban per responden dan memerlukan izin membaca jawaban individual. Administrator dapat memberikan izin itu; kodebook tetap dapat diunduh.';
  const blockedExportDescription = !denied && individualExportBlockedReason ? 'alasan-ekspor-individual' : undefined;
  const excelVersions = resultVersions;
  const excelUnavailable = !csvAllowed || denied || !summary?.total || loading || busy || excelVersions.length === 0;

  const downloadIndividualExport = (format: 'csv' | ExcelExportFormat) => {
    const missing = exportContextErrors(exportRecipient, exportPurpose);
    if (missing.recipient || missing.purpose) {
      setExportErrors(missing);
      document.getElementById(missing.recipient ? 'ekspor-penerima' : 'ekspor-tujuan')?.focus();
      return;
    }
    setExportErrors({});
    setBusy(true);
    if (format !== 'csv') {
      setExcelError(null);
      setExcelBusy(format);
    }
    const context = { recipient: exportRecipient.trim(), purpose: exportPurpose.trim() };
    const download = format === 'csv'
      ? downloadExport(id, 'csv', context)
      : downloadExport(id, format, context, excelVersion === 'all' ? undefined : excelVersion);
    void download
      .then(({ blob, filename }) => {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        URL.revokeObjectURL(url);
        if (format === 'csv') setExportRequested(true);
        notify(format === 'csv' ? 'CSV diunduh.' : `${EXCEL_FORMAT_NAMES[format]} diunduh.`);
      })
      .catch((error: unknown) => {
        if (format !== 'csv') {
          const message = error instanceof ApiError && error.status !== 0
            ? error.message
            : 'Periksa koneksi, lalu coba unduh kembali.';
          setExcelError({ format, message });
        } else {
          notify(error instanceof Error ? error.message : 'Ekspor gagal.', 'danger');
        }
      })
      .finally(() => {
        setBusy(false);
        if (format !== 'csv') setExcelBusy(null);
      });
  };

  const loadResponses = () => {
    setResponsesBusy(true);
    setResponsesError(null);
    void getResponses(id, { limit: 100, offset: 0 })
      .then((page) => {
        setResponses(page.data);
        setResponsesTotal(page.pagination.total);
      })
      .catch((error: unknown) => {
        setResponses(null);
        setResponsesTotal(null);
        setResponsesError(error instanceof Error ? error : new Error('Jawaban individual gagal dimuat.'));
      })
      .finally(() => setResponsesBusy(false));
  };

  const loadMoreResponses = () => {
    if (!responses) {
      loadResponses();
      return;
    }
    setResponsesBusy(true);
    setResponsesError(null);
    void getResponses(id, { limit: 100, offset: responses.length })
      .then((page) => {
        setResponses([...responses, ...page.data]);
        setResponsesTotal(page.pagination.total);
      })
      .catch((error: unknown) => setResponsesError(error instanceof Error ? error : new Error('Jawaban individual gagal dimuat.')))
      .finally(() => setResponsesBusy(false));
  };

  if (!survey) {
    return (
      <Shell kind="creator" title="Hasil survei" subtitle={inaccessibleSurveySubtitle(survey)}>
        <MissingSurvey />
      </Shell>
    );
  }

  // Draf tidak menerima kiriman; tanpa versi terbit tidak ada selector, ringkasan, atau ekspor yang bisa dipakai.
  if (selectableVersions.length === 0) {
    return (
      <Shell kind="creator" title="Ruang kerja survei">
        <SurveyWorkspaceChrome id={id} activeTab="results" />
        <StateView
          routeId="creator-results"
          state={state}
          emptyTitle="Belum ada versi diterbitkan"
          emptyDetail="Hasil hanya tersedia setelah versi diterbitkan."
          permissionDetail="Unduhan jawaban individual memerlukan izin ekspor terpisah."
        >
          <div className="mt-5 flex flex-col gap-5">
            <p className="max-w-[70ch] text-body text-ink-muted">Semua jawaban dari versi yang pernah terbit digabung menurut kode pertanyaan. Opsi tanpa pemilih tetap ditampilkan sebagai nol.</p>
            <EmptyState
              title="Belum ada versi diterbitkan"
              action={canManage ? <CreatorActionLink to={ROUTES.creatorSusun(id)}>Lanjut ke Susun</CreatorActionLink> : undefined}
            >
              {canManage
                ? 'Hasil dan ekspor tersedia setelah versi diterbitkan. Terbitkan draf dari halaman Susun untuk mulai menerima respons.'
                : 'Hasil dan ekspor tersedia setelah pemilik atau admin organisasi menerbitkan versi.'}
            </EmptyState>
          </div>
        </StateView>
      </Shell>
    );
  }

  return (
    <Shell kind="creator" title="Ruang kerja survei">
      <SurveyWorkspaceChrome id={id} activeTab="results" />
      <StateView
        routeId="creator-results"
        state={state}
        emptyTitle="Belum ada versi diterbitkan"
        emptyDetail="Hasil hanya tersedia setelah versi diterbitkan."
        permissionDetail="Unduhan jawaban individual memerlukan izin ekspor terpisah."
      >
        <div className="mt-5 flex flex-col gap-5">
          <p className="max-w-[70ch] text-body text-ink-muted">Semua jawaban dari versi yang pernah terbit digabung menurut kode pertanyaan. Opsi tanpa pemilih tetap ditampilkan sebagai nol.</p>

          {state === 'success' && <SuccessBanner title="Ringkasan diperbarui">Data dibaca dari respons final yang tersimpan.</SuccessBanner>}
          {state === 'closed' && <CreatorBanner tone="warning" title="Versi ditutup">Hasil versi yang ditutup tetap dapat dibaca sesuai retensi.</CreatorBanner>}
          {accessExpired && (
            <CreatorBanner tone="warning" title="Akses kamu sudah berakhir">
              Izin khusus untuk survei ini sudah melewati masa berlaku, jadi hasil dan jawaban individual tidak lagi dibuka untuk akun ini. Minta administrator memperbarui izin bila masih diperlukan.
            </CreatorBanner>
          )}

          <CreatorCard className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <CreatorLabel>Total respons final</CreatorLabel>
              <p className="text-h2 font-bold text-ink">
                {loading ? '…' : formatCount(summary?.total ?? 0)}
              </p>
            </div>
            <p className="text-caption text-ink-muted">
              Jawaban opsional yang kosong tidak dihitung sebagai nilai nol.
            </p>
            {loadError && !denied && <CreatorBanner tone="danger" title="Ringkasan gagal dimuat">{loadError.message}</CreatorBanner>}
            {denied && (
              <CreatorBanner tone="danger" title="Akses hasil ditolak">
                Akun ini tidak memiliki izin membaca hasil pada survei ini.
              </CreatorBanner>
            )}
          </CreatorCard>

          {isAllVersionsSummary(summary) && summary.items.map((item, itemIndex) => (
            <CombinedSummaryItemCard key={`${item.question_id}-${item.present_in.join('-')}`} item={item} index={itemIndex} latestNumber={summary.versions.at(-1)?.number} showPresence={summary.versions.length > 1} />
          ))}
          {summary && !isAllVersionsSummary(summary) && summary.items.map((item, itemIndex) => (
            <CreatorCard key={item.question_id} className="flex flex-col gap-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  {sectionDisplayName(item.section) && <CreatorLabel>{sectionDisplayName(item.section)}</CreatorLabel>}
                  <p className="mt-1 wrap-anywhere text-body font-bold text-ink">{itemIndex + 1}. {item.label}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <CreatorBadge tone="neutral">Terjawab {formatCount(item.answered)}</CreatorBadge>
                  <CreatorBadge tone="neutral">Dilewati {formatCount(item.skipped)}</CreatorBadge>
                  <CreatorBadge tone="info">Total {formatCount(item.total)}</CreatorBadge>
                </div>
              </div>
              <CreatorDivider />
              {item.type === 'short_text' ? (
                <div>
                  {denied || !individualAllowed ? (
                    <>
                      <p className="text-body-sm text-ink-muted">Isian teks bebas hanya untuk penerima berizin.</p>
                      <p className="mt-2 text-body-sm text-ink">
                        {item.free_text_count > 0 ? `${formatCount(item.free_text_count)} isian teks dalam dataset.` : 'Belum ada jawaban'}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-body-sm text-ink-muted">Isian teks bebas untuk penerima berizin.</p>
                      <p className="mt-2 text-body-sm text-ink">
                        {item.free_text_count > 0 ? `${formatCount(item.free_text_count)} isian teks dalam dataset.` : 'Belum ada jawaban'}
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <ul className="flex flex-col">
                  {item.options.map((option) => (
                    <li key={option.option_id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-n200 py-2 last:border-0">
                      <Code>{option.value ?? '—'}</Code>
                      <span className="min-w-0 flex-1 wrap-anywhere text-body-sm text-ink">{option.label}</span>
                      <span className="text-body-sm font-bold text-ink">{formatCount(option.count)}</span>
                      <span className="w-12 text-right text-body-sm text-ink-muted">
                        {item.answered === 0 ? '—' : `${Math.round((option.count / item.answered) * 100)}%`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {item.answered === 0 && item.type !== 'short_text' && (
                <CreatorBanner tone="neutral" title="Belum ada jawaban">Belum ada jawaban untuk pertanyaan ini. Semua pilihan tetap ditampilkan dengan jumlah nol.</CreatorBanner>
              )}
            </CreatorCard>
          ))}
          {!loading && summary && summary.total === 0 && (
            <CreatorBanner tone="neutral" title="Belum ada respons">Survei ini belum menerima respons final.</CreatorBanner>
          )}

          <CreatorCard className="flex flex-col gap-3">
            <CreatorSectionTitle>Jawaban individual</CreatorSectionTitle>
            <p className="text-body-sm text-ink-muted">
              Muat jawaban untuk melihat isian setiap responden satu per satu.
            </p>
            <div>
              <CreatorButton variant="secondary" loading={responsesBusy} disabled={responsesBusy || denied || !individualAllowed} onClick={loadResponses}>
                Muat jawaban individual
              </CreatorButton>
            </div>
            {!individualAllowed && !responsesError && (
              <CreatorBanner tone="info" title="Izin baca individual diperlukan">
                Akun ini belum memiliki izin membaca jawaban individual pada survei ini.
              </CreatorBanner>
            )}
            {responsesDenied && (
              <CreatorBanner tone="danger" title="Akses jawaban individual ditolak">
                Izin baca jawaban individual tidak diberikan untuk akun ini pada survei ini.
              </CreatorBanner>
            )}
            {responsesError && !responsesDenied && (
              <CreatorBanner tone="danger" title="Jawaban individual gagal dimuat">{responsesError.message}</CreatorBanner>
            )}
            {responses && responses.length === 0 && (
              <CreatorBanner tone="neutral" title="Belum ada respons">Survei ini belum memiliki respons final.</CreatorBanner>
            )}
            {responses && responses.length > 0 && (
              <>
                <TooltipProvider>
                  <DataTable
                    columns={responseColumns}
                    data={responses}
                    caption="Daftar jawaban individual survei"
                    emptyMessage="Belum ada respons."
                    compact
                    filterPlaceholder="Cari respons…"
                    filterText={(response) => `${response.id} v${response.version_number ?? ''} ${fieldsForResponse(response).map(({ key }) => identityDisplayValue(response, key) ?? '').join(' ')} ${response.collection_mode} ${response.answers.map((answer) => answer.question_code).join(' ')}`}
                  />
                </TooltipProvider>
                <ResponsesPaginationControl shown={responses.length} total={responsesTotal ?? responses.length} busy={responsesBusy} onLoadMore={loadMoreResponses} />
              </>
            )}
          </CreatorCard>

          <CreatorCard className="flex flex-col gap-3">
            <CreatorSectionTitle>Ekspor</CreatorSectionTitle>
            {denied ? (
              <CreatorBanner tone="danger" title="Ekspor ditolak">
                Akun ini tidak memiliki izin membaca hasil pada survei ini. Percobaan akses langsung ke URL tidak mengubah hasil.
              </CreatorBanner>
            ) : !exportAllowed ? (
              <CreatorBanner tone="info" title="Izin ekspor diperlukan">
                Akun ini belum memiliki izin ekspor pada survei ini. Administrator dapat memberikan izin ekspor terpisah.
              </CreatorBanner>
            ) : individualExportBlockedReason ? (
              <CreatorBanner tone="info" title="Hanya kodebook yang dapat diunduh">
                <span id="alasan-ekspor-individual">{individualExportBlockedReason}</span>
              </CreatorBanner>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="ekspor-penerima" label="Penerima data" hint="Untuk siapa data ini diunduh. Wajib untuk CSV dan Excel." required error={exportErrors.recipient}>
                {(aria) => <UiInput {...aria} maxLength={200} value={exportRecipient} onChange={(e) => { setExportRecipient(e.target.value); setExportErrors((current) => ({ ...current, recipient: undefined })); }} />}
              </Field>
              <Field id="ekspor-tujuan" label="Pemakaian data" hint="Untuk apa data dipakai. Dicatat di jejak audit." required error={exportErrors.purpose}>
                {(aria) => <UiInput {...aria} maxLength={200} value={exportPurpose} onChange={(e) => { setExportPurpose(e.target.value); setExportErrors((current) => ({ ...current, purpose: undefined })); }} />}
              </Field>
            </div>
            {csvAllowed && !denied && excelVersions.length > 1 && (
              <div className="max-w-sm">
                <Field id="ekspor-versi-excel" label="Versi untuk Excel" hint="Pilihan ini tidak mengubah cakupan CSV atau kodebook.">
                  {(aria) => (
                    <Select value={excelVersion} onValueChange={(value) => { setExcelVersion(value); setExcelError(null); }} disabled={busy}>
                      <SelectTrigger {...aria} className="h-11 w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Semua versi</SelectItem>
                        {excelVersions.map((version) => <SelectItem key={version.id} value={version.id}>Versi {version.number}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <UiButton
                type="button"
                className={CREATOR_PRESS}
                aria-describedby={blockedExportDescription}
                disabled={excelUnavailable}
                onClick={() => downloadIndividualExport('xlsx_general')}
              >
                <DownloadCsvIcon className="size-4" />
                Unduh Excel
              </UiButton>
              <ExportButton
                label={exportRequested ? 'CSV sudah diunduh' : 'Unduh CSV'}
                icon={DownloadCsvIcon}
                disabled={!csvAllowed || denied || !summary || !summary.total || loading || busy}
                describedBy={blockedExportDescription}
                onClick={() => downloadIndividualExport('csv')}
              />
              <ExportButton
                label="Unduh kodebook"
                icon={DownloadCodebookIcon}
                disabled={!exportAllowed || denied || !summary || loading || busy}
                onClick={() => {
                  setBusy(true);
                  void downloadExport(id, 'codebook')
                    .then(({ blob, filename }) => {
                      const url = URL.createObjectURL(blob);
                      const anchor = document.createElement('a');
                      anchor.href = url;
                      anchor.download = filename;
                      anchor.click();
                      URL.revokeObjectURL(url);
                      notify('Kodebook diunduh.');
                    })
                    .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Ekspor gagal.', 'danger'))
                    .finally(() => setBusy(false));
                }}
              />
            </div>
            <details>
              <summary className="min-h-11 w-fit cursor-pointer rounded-md px-2 py-3 text-body-sm font-semibold text-ink focus-visible:ring-[3px] focus-visible:ring-ring/50">
                Format lain
              </summary>
              <div className="flex flex-col items-start gap-1.5 px-2">
                <UiButton
                  type="button"
                  variant="outline"
                  className={`${CREATOR_PRESS} h-auto min-h-11 max-w-full whitespace-normal text-start`}
                  disabled={excelUnavailable}
                  aria-describedby={blockedExportDescription ? `${blockedExportDescription} petunjuk-impor-technostress` : 'petunjuk-impor-technostress'}
                  onClick={() => downloadIndividualExport('xlsx')}
                >
                  <DownloadCsvIcon className="size-4" />
                  Unduh untuk impor Technostress
                </UiButton>
                <p id="petunjuk-impor-technostress" className="text-caption text-ink-muted">
                  Hanya untuk Likert skala 1 sampai 5 dan esai. Nama responden wajib diisi.
                </p>
              </div>
            </details>
            <div role="status" className="text-body-sm text-ink-muted empty:sr-only">
              {excelBusy ? `Menyiapkan unduhan ${EXCEL_FORMAT_NAMES[excelBusy]}.` : ''}
            </div>
            {excelError && <CreatorBanner tone="danger" title={`${EXCEL_FORMAT_NAMES[excelError.format]} tidak dapat diunduh`}>{excelError.message}</CreatorBanner>}
          </CreatorCard>
        </div>
      </StateView>
      <Sheet open={selectedResponse !== null} onOpenChange={(open) => { if (!open) setSelectedResponse(null); }}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Detail jawaban individual</SheetTitle>
            <SheetDescription>
              {selectedResponse ? `${selectedResponse.id} · ${formatWIB(selectedResponse.submitted_at)} · ${COLLECTION_MODE_LABEL[selectedResponse.collection_mode] ?? selectedResponse.collection_mode}` : 'Jawaban individual'}
            </SheetDescription>
          </SheetHeader>
          {selectedResponse && (
            <div className="flex flex-col gap-4 px-4 pb-6">
              <dl className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2">
                <ProfileField label="ID respons"><span className="font-mono">{selectedResponse.id}</span></ProfileField>
                {fieldsForResponse(selectedResponse).map(({ key, label }) => (
                  <ProfileField key={key} label={identityFieldLabel(key, label)}>{identityDisplayValue(selectedResponse, key) ?? 'Tidak tercatat'}</ProfileField>
                ))}
                <ProfileField label="Dikirim">{formatWIB(selectedResponse.submitted_at)}</ProfileField>
                <ProfileField label="Jalur pengisian">{COLLECTION_MODE_LABEL[selectedResponse.collection_mode] ?? selectedResponse.collection_mode}</ProfileField>
                <ProfileField label="Jumlah jawaban">{selectedResponse.answers.length}</ProfileField>
              </dl>
              <div className="flex flex-col gap-2">
                <h3 className="text-body-sm font-bold text-foreground">Jawaban per item</h3>
                <dl className="flex flex-col gap-2">
                  {selectedResponse.answers.map((answer, answerIndex) => {
                    const resultQuestion = questionsFor(selectedResponse.version_id ?? '').find((question) => question.code === answer.question_code);
                    return (
                    <div key={`${selectedResponse.id}-${answer.question_code}`} className="rounded-md border border-border p-3">
                      <dt className="text-caption font-bold text-foreground">{answerIndex + 1}. {answerQuestionLabel(resultQuestion?.label, answer.question_code)}</dt>
                      <dd className="mt-1 text-body-sm text-foreground">
                        {answer.skipped
                          ? 'Dilewati'
                          : answer.text !== null
                            ? answer.text
                            : answer.value !== null
                              ? String(answer.value)
                              : '—'}
                      </dd>
                    </div>
                    );
                  })}
                </dl>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </Shell>
  );
}

/* ---------------- Pengaturan ---------------- */

export function SettingsPage({ id }: { id: string }) {
  const notify = useToast();
  const { settings, revision, session } = useStore();
  void revision;
  const { state } = useScreenState('creator-settings');
  const profile = surveyProfileOf(id);
  // NR-04: notice dipilih server dari sumber kebijakan survei ini (`surveyNotices`), sama dengan
  // halaman publik. Daftar `notices` legacy berkunci profil, bukan survei, jadi tidak dipakai di sini.
  const notice = surveyNoticeOf(id) ?? null;
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const [allowResults, setAllowResults] = useState(settings[id]?.allowResults ?? true);
  const [allowIndividual, setAllowIndividual] = useState(settings[id]?.allowIndividual ?? false);
  const [consentRequired, setConsentRequired] = useState<ConsentRequired>(settings[id]?.consentRequired ?? 'tidak');
  const [responseNotifications, setResponseNotifications] = useState(settings[id]?.responseNotifications ?? true);
  const [busy, setBusy] = useState(false);
  // Bukti pendukung hanya untuk survei organisasi; survei personal selalu persetujuan diri.
  const organizationSurvey = Boolean(survey?.organization_id);

  // Sinkronkan dari server setelah bootstrap; perubahan lokal sesudahnya tetap dipakai.
  useEffect(() => {
    setAllowResults(settings[id]?.allowResults ?? true);
    setAllowIndividual(settings[id]?.allowIndividual ?? false);
    setConsentRequired(settings[id]?.consentRequired ?? 'tidak');
    setResponseNotifications(settings[id]?.responseNotifications ?? true);
  }, [id, settings]);

  if (!survey || !canManage) {
    return (
      <Shell kind="creator" title="Pengaturan dan pemberitahuan" subtitle={inaccessibleSurveySubtitle(survey)}>
        <MissingSurvey />
      </Shell>
    );
  }

  return (
    <Shell kind="creator" title="Ruang kerja survei">
      <SurveyWorkspaceChrome id={id} />
      <StateView
        routeId="creator-settings"
        state={state}
        permissionDetail="Pengaturan hanya dapat diubah pemilik atau admin organisasi survei."
      >
        <div className="mt-5 flex flex-col gap-5">
          <p className="max-w-[70ch] text-body text-ink-muted">Kelola pemberitahuan, retensi, dan hak akses hasil untuk survei ini.</p>
          {state === 'success' && <SuccessBanner title="Pengaturan tersimpan">Hak akses hasil dan kebutuhan bukti persetujuan diperbarui.</SuccessBanner>}
          {state === 'validation' && <ValidationSummary items={['Kontak permintaan data tidak boleh kosong.', 'Masa retensi harus ditetapkan.']} />}

          <CreatorCard className="flex flex-col gap-4">
            <CreatorSectionTitle>Kebijakan yang berlaku</CreatorSectionTitle>
            {profile ? (
              <dl className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
                <ProfileField label="Nama organisasi">{profile.organization_name}</ProfileField>
                <ProfileField label="Tipe organisasi">{profile.organization_type === 'platform' ? 'Platform' : ORGANIZATION_TYPE_LABEL[profile.organization_type]}</ProfileField>
                <ProfileField label="Kebutuhan bukti persetujuan">{CONSENT_REQUIRED_LABEL[consentRequired]}</ProfileField>
                <ProfileField label="Masa retensi">{profile.retention_days === null ? 'Mengikuti kebijakan pengendali' : `${profile.retention_days} hari`}</ProfileField>
                <ProfileField label="Kontak permintaan data"><ContactChannel contact={profile.data_request_contact} empty="Belum ditetapkan pengendali." /></ProfileField>
                <ProfileField label="Transfer data lintas negara">{profile.cross_border_transfer === null ? 'Belum ditinjau' : profile.cross_border_transfer ? 'Ya' : 'Tidak'}</ProfileField>
                <ProfileField label="Kebijakan dan ketentuan" className="sm:col-span-2"><span className="flex flex-wrap gap-2"><PlainLink to={ROUTES.privacy}>Kebijakan privasi</PlainLink><span aria-hidden="true">·</span><PlainLink to={ROUTES.terms}>Ketentuan layanan</PlainLink></span></ProfileField>
              </dl>
            ) : (
              <p className="text-body-sm text-ink-muted">Profil kebijakan survei ini belum tersedia.</p>
            )}
            <CreatorBanner tone="info" title="Sumber konfigurasi">
              {profile?.source === 'organization' ? 'Kebijakan organisasi' : 'Kebijakan platform'}
              {' · '}
              Nama, ketentuan, dan retensi dibaca dari profil kebijakan server untuk survei ini.
            </CreatorBanner>
          </CreatorCard>

          <CreatorCard className="flex flex-col gap-3">
            <CreatorSectionTitle>Pemberitahuan per survei</CreatorSectionTitle>
            {notice ? (
              <>
                <p className="font-mono text-caption tracking-mono text-ink-muted">Versi pemberitahuan: {notice.version}</p>
                <dl className="grid gap-4 rounded-lg border border-border p-4">
                  <ProfileField label="Tujuan">{notice.purpose}</ProfileField>
                  <ProfileField label="Jenis data">{notice.data_categories}</ProfileField>
                  <ProfileField label="Penerusan data ke pihak lain">{notice.module15_usage}</ProfileField>
                  <ProfileField label="Retensi">{notice.retention_text}</ProfileField>
                  <ProfileField label="Penerima">{notice.recipients}</ProfileField>
                  <ProfileField label="Kontak">{notice.contact}</ProfileField>
                  <ProfileField label="Hak peserta">{notice.rights}</ProfileField>
                  <ProfileField label="Persetujuan dengan bukti pendukung">{notice.child_data_text}</ProfileField>
                </dl>
              </>
            ) : (
              <p className="text-body-sm text-ink-muted">Pemberitahuan untuk profil kebijakan survei ini belum tersedia.</p>
            )}
            <p className="text-caption text-ink-muted">Perubahan material membuat versi notice baru; persetujuan lama tetap merujuk versi yang disetujui.</p>
          </CreatorCard>

          <CreatorCard className="flex flex-col gap-3">
            <CreatorSectionTitle>Persetujuan pada survei ini</CreatorSectionTitle>
            <Field
              id="consent-required"
              label="Kebutuhan bukti persetujuan"
              hint={
                organizationSurvey
                  ? 'Persetujuan diri cukup untuk sebagian besar survei. Pilih bukti pendukung bila organisasi perlu menyimpan berkas persetujuan di samping pernyataan responden.'
                  : 'Survei personal selalu memakai persetujuan diri. Buat survei lingkup organisasi untuk mewajibkan bukti pendukung.'
              }
            >
              {(aria) => (
                <Select
                  value={consentRequired}
                  disabled={!organizationSurvey || state === 'loading' || state === 'closed'}
                  onValueChange={(value) => setConsentRequired(value as ConsentRequired)}
                >
                  <SelectTrigger {...aria} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="tidak">{CONSENT_REQUIRED_LABEL.tidak}</SelectItem>
                    {organizationSurvey && <SelectItem value="wajib_upload">{CONSENT_REQUIRED_LABEL.wajib_upload}</SelectItem>}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <p className="text-caption text-ink-muted">
              Bukti yang diunggah dicatat sebagai pernyataan responden, bukan verifikasi otomatis. Tanpa
              bukti, respons pada survei yang mewajibkannya ditolak.
            </p>
          </CreatorCard>

          <CreatorCard className="flex flex-col gap-3">
            <CreatorSectionTitle>Email respons baru</CreatorSectionTitle>
            <CheckboxField
              id="email-respons-baru"
              label="Kirim notifikasi respons baru"
              checked={responseNotifications}
              onChange={setResponseNotifications}
            />
            <p className="text-caption text-ink-muted">
              Bila aktif, pemilik survei menerima satu email ringkas untuk setiap respons baru. Email tidak memuat isi jawaban.
            </p>
          </CreatorCard>

          <CreatorCard className="flex flex-col gap-3">
            <CreatorSectionTitle>Akses hasil</CreatorSectionTitle>
            <CheckboxField id="izin-agregat" label="Pemegang izin akses boleh melihat ringkasan agregat" checked={allowResults} onChange={setAllowResults} />
            <CheckboxField id="izin-individual" label="Pemegang izin akses boleh membaca jawaban individual" checked={allowIndividual} onChange={setAllowIndividual} />
            <p className="text-caption text-ink-muted">
              Pembuat survei dan admin organisasi selalu dapat melihat hasil lengkap. Izin baca individual, izin ekspor, dan izin teks bebas adalah tiga izin terpisah untuk pemegang izin akses.
            </p>
            <div className="flex flex-wrap gap-3">
              <CreatorButton disabled={state === 'loading' || state === 'closed' || busy} loading={busy} onClick={() => {
                setBusy(true);
                void saveSettings(id, allowResults, allowIndividual, organizationSurvey ? consentRequired : 'tidak', responseNotifications)
                  .then(() => notify('Pengaturan berhasil disimpan.'))
                  .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Pengaturan gagal disimpan.', 'danger'))
                  .finally(() => setBusy(false));
              }}>Simpan pengaturan</CreatorButton>
            </div>
          </CreatorCard>
        </div>
      </StateView>

    </Shell>
  );
}

/* ---------------- Riwayat versi ---------------- */

export function HistoryPage({ id }: { id: string }) {
  const notify = useToast();
  const { revision, session } = useStore();
  void revision;
  const { state, link } = useScreenState('creator-history');
  const survey = findSurvey(id);
  const canManage = canManageAs(session, survey);
  const versionList = versionsFor(id);
  const activeVersion = versionList.find((version) => version.status === 'published');
  const archived = survey?.status === 'archived';
  const [pending, setPending] = useState<'close' | 'archive' | 'restore' | 'delete' | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<(typeof versionList)[number] | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const versionColumns: ColumnDef<(typeof versionList)[number]>[] = [
    {
      accessorKey: 'number',
      header: 'Versi',
      meta: { card: 'bare' },
      enableHiding: false,
      cell: ({ row }) => <Code>v{row.original.number}</Code>,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      meta: { card: 'bare' },
      cell: ({ row }) => <UiBadge variant={VERSION_STATUS_VARIANT[row.original.status]}>{STATUS_LABEL[row.original.status]}</UiBadge>,
    },
    {
      accessorKey: 'published_at',
      header: 'Diterbitkan',
      cell: ({ row }) => (row.original.published_at ? formatWIB(row.original.published_at) : 'Belum ada'),
    },
    {
      accessorKey: 'closed_at',
      header: 'Ditutup',
      cell: ({ row }) => (row.original.closed_at ? formatWIB(row.original.closed_at) : 'Belum ada'),
    },
    {
      id: 'items',
      header: 'Jumlah item',
      accessorFn: (version) => questionsFor(version.id).length,
    },
    {
      id: 'actions',
      header: 'Aksi',
      meta: { card: 'actions' },
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => row.original.published_at ? (
        <CreatorButton
          variant="secondary"
          disabled={busy}
          onClick={() => setRestoreTarget(row.original)}
        >
          Kembalikan ke versi ini
        </CreatorButton>
      ) : <span className="text-caption text-muted-foreground">Draf belum terbit</span>,
    },
  ];

  if (!survey || !canManage) {
    return (
      <Shell kind="creator" title="Riwayat versi" subtitle={inaccessibleSurveySubtitle(survey)}>
        <MissingSurvey />
      </Shell>
    );
  }

  const historyBody = (
    <Shell kind="creator" title="Ruang kerja survei">
      <SurveyWorkspaceChrome id={id} />
      <StateView
        routeId="creator-history"
        state={state}
        emptyTitle="Belum ada versi"
        emptyDetail="Versi dibuat saat publikasi pertama."
        permissionDetail="Riwayat hanya dapat dibaca pemilik atau admin organisasi survei."
      >
        <div className="mt-5 flex flex-col gap-5">
          <p className="max-w-[70ch] text-body text-ink-muted">Versi adalah catatan perubahan survei. Anda dapat mengembalikan versi lama ke draf, lalu menerbitkannya kembali.</p>
          {state === 'success' && <SuccessBanner title="Status versi diperbarui">Riwayat tetap tersimpan.</SuccessBanner>}
          {state === 'closed' && <CreatorBanner tone="warning" title="Versi lama ditutup">Respons baru ditolak; riwayat versi lama tetap dapat dibaca.</CreatorBanner>}

          <CreatorCard className="flex flex-col gap-3">
            <CreatorSectionTitle>Log versi terbit</CreatorSectionTitle>
            <DataTable
              columns={versionColumns}
              data={versionList}
              cards
              caption="Log versi terbit survei"
              emptyMessage="Belum ada versi."
              compact
            />
          </CreatorCard>

          <CreatorCard className="flex flex-col gap-3">
            <CreatorSectionTitle>Aturan siklus hidup</CreatorSectionTitle>
            <ul className="flex list-inside list-disc flex-col gap-2 text-body-sm text-ink">
              <li>Satu tautan umum selalu membuka versi terbit terbaru.</li>
              <li>Versi lama adalah catatan isi survei; jawaban lama tetap tergabung dalam hasil.</li>
              <li>Responden yang sedang mengisi saat survei diperbarui diminta memeriksa ulang jawabannya pada versi terbaru.</li>
              <li>Menutup survei atau mengarsipkannya menghentikan semua penerimaan seketika.</li>
              <li>Mengarsipkan survei mematikan tautan umum dan undangan yang belum terpakai secara permanen, tanpa menghapus riwayat.</li>
              <li>Salin survei tidak membawa respons, undangan, izin khusus, atau bukti persetujuan.</li>
            </ul>
            <CreatorPanel className="mt-2">
              <p className="text-body-sm font-bold text-ink">Satu tautan, selalu versi terbaru</p>
              <p className="mt-1 text-body-sm text-ink-muted">
                Bagikan satu tautan umum kepada siapa saja, atau buat kode khusus per orang bila setiap peserta hanya boleh mengisi sekali. Riwayat versi tidak memisahkan hasil; semua jawaban ditampilkan bersama.
              </p>
            </CreatorPanel>
          </CreatorCard>

          <div className="flex flex-wrap gap-3">
            <CreatorButton
              variant="danger"
              disabled={state === 'loading' || !activeVersion || busy}
              onClick={() => setPending('close')}
            >
              {activeVersion ? `Tutup versi ${activeVersion.number}` : 'Tidak ada versi aktif'}
            </CreatorButton>
            {archived ? (
              <CreatorButton
                disabled={state === 'loading' || busy}
                onClick={() => setPending('restore')}
              >
                Pulihkan survei
              </CreatorButton>
            ) : (
              <CreatorButton
                variant="danger"
                disabled={state === 'loading' || busy}
                onClick={() => setPending('archive')}
              >
                Arsipkan survei
              </CreatorButton>
            )}
            {survey && surveyNeverPublished(versionList) && (
              <CreatorButton
                variant="danger"
                disabled={state === 'loading' || busy}
                onClick={() => setPending('delete')}
              >
                Hapus draf
              </CreatorButton>
            )}
            <CreatorActionLink to={link(ROUTES.creatorResults(id))} variant="secondary">Lihat hasil survei</CreatorActionLink>
          </div>
        </div>
      </StateView>

    </Shell>
  );

  return (
    <>
      {historyBody}
      <CreatorConfirmDialog
        open={pending !== null}
        tone={historyActionTone(pending)}
        title={pending === 'archive'
          ? 'Arsipkan survei ini?'
          : pending === 'restore'
            ? 'Pulihkan survei ini?'
            : pending === 'delete'
              ? `Hapus draf “${survey?.title ?? ''}”?`
              : `Tutup versi ${activeVersion?.number ?? ''}?`}
        detail={pending === 'archive'
          ? 'Survei disembunyikan dari daftar bawaan dan semua tautan umumnya ditutup. Undangan yang belum terpakai ikut mati dan tidak hidup lagi saat survei diterbitkan ulang. Riwayat, respons, dan versi tetap tersimpan. Pulihkan kapan saja dari filter Arsip.'
          : pending === 'restore'
            ? 'Survei kembali berstatus Ditutup dan dapat diubah lalu diterbitkan ulang. Tautan umum dan undangan lama yang belum terpakai tetap tidak aktif.'
            : pending === 'delete'
              ? 'Draf dan semua pertanyaannya dihapus permanen dan tidak dapat dipulihkan.'
              : 'Versi ini tidak lagi menerima respons. Versi yang sudah ditutup tidak dapat dibuka kembali.'}
        confirmLabel={pending === 'archive' ? 'Arsipkan survei' : pending === 'restore' ? 'Pulihkan survei' : pending === 'delete' ? 'Hapus draf' : 'Tutup versi'}
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => {
          const action = pending;
          if (!action) return;
          setBusy(true);
          const request =
            action === 'archive'
              ? archiveSurvey(id)
              : action === 'restore'
                ? restoreSurvey(id)
                : action === 'delete'
                  ? deleteDraftSurvey(id)
                  : closeVersion(id);
          void request
            .then(() => {
              if (action === 'delete') {
                notify('Draf dihapus.');
                setPending(null);
                router.push(link(ROUTES.creator));
                return;
              }
              notify(
                action === 'archive'
                  ? 'Survei diarsipkan. Riwayat tetap dapat dibaca.'
                  : action === 'restore'
                    ? 'Survei dipulihkan dengan status Ditutup.'
                    : `Versi ${activeVersion?.number ?? ''} ditutup. Respons baru tidak diterima.`,
              );
              setPending(null);
            })
            .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Tindakan gagal.', 'danger'))
            .finally(() => setBusy(false));
        }}
      />
      <CreatorConfirmDialog
        open={Boolean(restoreTarget)}
        tone="primary"
        title={restoreTarget ? `Kembalikan ke versi ${restoreTarget.number}?` : ''}
        detail="Isi versi ini disalin ke draf terbaru. Versi terbit lama dan semua jawabannya tetap tersimpan; perubahan baru hanya berlaku setelah Anda menerbitkan draf."
        confirmLabel="Kembalikan ke versi ini"
        busy={busy}
        onClose={() => setRestoreTarget(null)}
        onConfirm={() => {
          const target = restoreTarget;
          if (!target) return;
          setBusy(true);
          void restoreSurveyVersion(id, target.id)
            .then(() => {
              notify(`Versi ${target.number} disalin ke draf terbaru.`);
              setRestoreTarget(null);
              router.push(link(ROUTES.creatorSusun(id)));
            })
            .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Versi gagal dikembalikan.', 'danger'))
            .finally(() => setBusy(false));
        }}
      />
    </>
  );
}
