'use client';

import { useEffect, useState } from 'react';
import { Shell } from '../components/Shell';
import { Code } from '../components/ui';
import { BusyButton } from '../components/BusyButton';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert';
import { Badge } from '../components/ui/badge';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/card';
import { CheckboxField } from '../components/ui/checkbox';
import { DataTable } from '../components/data-table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { Field } from '../components/ui/field';
import { Input } from '../components/ui/input';
import { Skeleton } from '../components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Check } from 'runeicons-react/icons/Check';
import { Copy } from 'runeicons-react/icons/Copy';
import { LogOut } from 'runeicons-react/icons/LogOut';
import { ShieldCheck } from 'runeicons-react/icons/ShieldCheck';
import { ShieldX } from 'runeicons-react/icons/ShieldX';
import { UserMinus } from 'runeicons-react/icons/UserMinus';
import { UserPlus } from 'runeicons-react/icons/UserPlus';
import { X } from 'runeicons-react/icons/X';
import { withIconClass } from '../components/rune-icon';
import { StateView, SuccessBanner, ValidationSummary } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { useToast } from '../components/Toast';
import {
  ApiError,
  createOrgNotice,
  demoteOrgMember,
  inviteOrgMember,
  publicOrgPrivacyFileUrl,
  promoteOrgMember,
  removeOrgMember,
  revokeOrgInvitation,
  saveOrgPrivacy,
  saveOrgProfile,
  setOrgMemberStatus,
  type OrgProfileInput,
} from '../lib/api';
import {
  ACCOUNT_STATUS_LABEL,
  INVITATION_STATUS_LABEL,
  INVITATION_STATUS_TONE,
  ORGANIZATION_TYPE_LABEL,
  ORGANIZATION_TYPES,
  ROLE_LABEL,
} from '../lib/labels';
import { cancelOrgWorkspaceLoad, loadOrgWorkspace, useStore } from '../lib/store';
import { AuditActor } from './Admin';
import { formatWIB } from '../lib/summary';
import { cn } from '../lib/utils';
import type { ColumnDef } from '@tanstack/react-table';
import type { OrgAuditRow, OrgInvitation, OrgMember, OrgProfile, OrganizationType } from '../lib/types';

const SuspendedMemberIcon = withIconClass(UserMinus);
const ActivatedMemberIcon = withIconClass(UserPlus);
const RemoveMemberIcon = withIconClass(LogOut);
const PromoteMemberIcon = withIconClass(ShieldCheck);
const DemoteMemberIcon = withIconClass(ShieldX);
const CopyIcon = withIconClass(Copy);
const CheckIcon = withIconClass(Check);
const XIcon = withIconClass(X);

/** Pesan field per kode validasi server (PRD §1.2). */
const FIELD_FOR_CODE: Record<string, 'organization_name' | 'organization_type' | 'retention_days' | 'cross_border_transfer' | 'data_request_contact' | 'notice_version'> = {
  validation_error: 'organization_name',
  notice_version_unavailable: 'notice_version',
};

interface FormState {
  organization_name: string;
  organization_type: OrganizationType;
  retention_days: string;
  data_request_contact: string;
  cross_border_transfer: boolean;
  notice_version: string;
}

function formFrom(profile: OrgProfile): FormState {
  return {
    organization_name: profile.organization_name,
    organization_type: profile.organization_type,
    retention_days: profile.retention_days === null ? '' : String(profile.retention_days),
    data_request_contact: profile.data_request_contact ?? '',
    cross_border_transfer: profile.cross_border_transfer === 1,
    notice_version: profile.notice_version,
  };
}

/** notice_version hanya dikirim bila berubah: versi terpasang yang tidak berubah tidak perlu divalidasi ulang katalog. */
function payloadFrom(form: FormState, profile: OrgProfile): OrgProfileInput {
  const retention = form.retention_days.trim();
  const payload: OrgProfileInput = {
    organization_name: form.organization_name.trim(),
    organization_type: form.organization_type,
    retention_days: retention === '' ? null : Number(retention),
    data_request_contact: form.data_request_contact.trim() || null,
    cross_border_transfer: form.cross_border_transfer,
  };
  if (form.notice_version !== profile.notice_version) payload.notice_version = form.notice_version;
  return payload;
}

/** Cermin aturan server (BF-06): batas baru selalu lebih pendek bila sebelumnya tanpa batas. */
function isRetentionShrink(current: number | null, next: number | null): boolean {
  return next !== null && (current === null || next < current);
}

function retentionLabel(days: number | null): string {
  return days === null ? 'tanpa batas' : `${days} hari`;
}

/** Sembilan bagian teks notice persis seperti yang dibaca responden di halaman pengantar survei. */
const NOTICE_SECTIONS: Array<{ key: string; label: string }> = [
  { key: 'purpose', label: 'Tujuan' },
  { key: 'data_categories', label: 'Jenis data' },
  { key: 'module15_usage', label: 'Penerusan data ke pihak lain' },
  { key: 'retention_text', label: 'Retensi' },
  { key: 'recipients', label: 'Penerima' },
  { key: 'contact', label: 'Kontak' },
  { key: 'rights', label: 'Hak responden' },
  { key: 'child_data_text', label: 'Persetujuan dengan bukti pendukung' },
  { key: 'cross_border_text', label: 'Transfer lintas negara' },
];

function memberColumns({
  toggle,
  askPromote,
  askDemote,
  askRemove,
  busyId,
  promoteBusyId,
  demoteBusyId,
  removeBusyId,
  currentAccountId,
}: {
  toggle: (member: OrgMember) => void;
  askPromote: (member: OrgMember) => void;
  askDemote: (member: OrgMember) => void;
  askRemove: (member: OrgMember) => void;
  busyId: string | null;
  promoteBusyId: string | null;
  demoteBusyId: string | null;
  removeBusyId: string | null;
  currentAccountId: string | undefined;
}): ColumnDef<OrgMember>[] {
  return [
    {
      accessorKey: 'display_name',
      header: 'Nama',
      cell: ({ row }) => (
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-bold text-foreground">
            <span className="truncate">{row.original.display_name}</span>
            {row.original.id === currentAccountId ? (
              <Badge variant="outline" className="px-1.5 text-annotation">
                Anda
              </Badge>
            ) : null}
          </p>
          <p className="font-mono text-annotation tracking-mono text-muted-foreground">
            <Code>{row.original.id}</Code>
          </p>
        </div>
      ),
    },
    { accessorKey: 'email', header: 'Email' },
    {
      id: 'role',
      header: 'Peran',
      enableSorting: false,
      cell: ({ row }) => ROLE_LABEL[row.original.role],
    },
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: ({ row }) => {
        const member = row.original;
        return (
          <Badge
            variant={member.status === 'active' ? 'success' : 'secondary'}
            className="gap-1.5"
            title={ACCOUNT_STATUS_LABEL[member.status]}
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-1.5 rounded-full',
                member.status === 'active' ? 'bg-emerald-600' : 'bg-muted-foreground',
              )}
            />
            {member.status === 'active' ? (
              ACCOUNT_STATUS_LABEL[member.status]
            ) : (
              <>
                <SuspendedMemberIcon className="size-3" />
                <span className="sr-only">{ACCOUNT_STATUS_LABEL[member.status]}</span>
              </>
            )}
          </Badge>
        );
      },
    },
    {
      id: 'actions',
      header: '',
      enableSorting: false,
      enableHiding: false,
      /** Aksi tetap terjangkau saat tabel bergulir horizontal di layar sempit. */
      meta: { className: 'sticky right-0 z-10 border-l border-border bg-card sm:static sm:border-l-0' },
      cell: ({ row }) => {
        const member = row.original;
        const manageable = ['creator', 'org_admin'].includes(member.role) && member.id !== currentAccountId;
        const rowBusy = busyId === member.id || promoteBusyId === member.id || demoteBusyId === member.id || removeBusyId === member.id;
        return (
          <div className="flex justify-end gap-1">
            {member.role === 'creator' && member.status === 'active' ? (
              <BusyButton
                variant="ghost"
                size="icon"
                className="text-primary hover:bg-primary/10 hover:text-primary"
                aria-label={`Jadikan ${member.display_name} admin organisasi`}
                title={`Jadikan ${member.display_name} admin organisasi`}
                loading={promoteBusyId === member.id}
                disabled={rowBusy}
                onClick={() => askPromote(member)}
              >
                <PromoteMemberIcon className="size-4" />
              </BusyButton>
            ) : null}
            {member.role === 'org_admin' && member.id !== currentAccountId ? (
              <BusyButton
                variant="ghost"
                size="icon"
                className="text-amber-700 hover:bg-amber-50 hover:text-amber-800"
                aria-label={`Turunkan ${member.display_name} menjadi creator`}
                title={`Turunkan ${member.display_name} menjadi creator`}
                loading={demoteBusyId === member.id}
                disabled={rowBusy}
                onClick={() => askDemote(member)}
              >
                <DemoteMemberIcon className="size-4" />
              </BusyButton>
            ) : null}
            <BusyButton
              variant="ghost"
              size="icon"
              className={
                member.status === 'active'
                  ? 'text-destructive hover:bg-destructive/10 hover:text-destructive'
                  : 'text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800'
              }
              aria-label={`${member.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'} ${member.display_name}`}
              title={`${member.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'} ${member.display_name}`}
              loading={busyId === member.id}
              disabled={!manageable || rowBusy}
              onClick={() => toggle(member)}
            >
              {member.status === 'active' ? (
                <SuspendedMemberIcon className="size-4" />
              ) : (
                <ActivatedMemberIcon className="size-4" />
              )}
            </BusyButton>
            <BusyButton
              variant="ghost"
              size="icon"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              aria-label={`Keluarkan ${member.display_name} dari organisasi`}
              title={`Keluarkan ${member.display_name} dari organisasi`}
              loading={removeBusyId === member.id}
              disabled={!manageable || rowBusy}
              onClick={() => askRemove(member)}
            >
              <RemoveMemberIcon className="size-4" />
            </BusyButton>
          </div>
        );
      },
    },
  ];
}

function invitationColumns(
  copyCode: (code: string) => void,
  askRevoke: (row: OrgInvitation) => void,
  busy: boolean,
): ColumnDef<OrgInvitation>[] {
  return [
    {
      accessorKey: 'code',
      header: 'Kode',
      enableSorting: false,
      cell: ({ row }) => (
        <span className="inline-flex items-center gap-1 font-mono tracking-mono">
          <Code>{row.original.code}</Code>
          {row.original.status === 'active' && (
            <BusyButton
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={`Salin kode undangan ${row.original.code}`}
              title="Salin kode"
              onClick={() => copyCode(row.original.code)}
            >
              <CopyIcon className="size-3.5" />
            </BusyButton>
          )}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: ({ row }) => (
        <Badge variant={INVITATION_STATUS_TONE[row.original.status]}>
          {INVITATION_STATUS_LABEL[row.original.status]}
        </Badge>
      ),
    },
    {
      accessorKey: 'created_at',
      header: 'Dibuat',
      cell: ({ row }) => formatWIB(row.original.created_at),
    },
    {
      accessorKey: 'expires_at',
      header: 'Kedaluwarsa',
      cell: ({ row }) => formatWIB(row.original.expires_at),
    },
    {
      id: 'actions',
      header: '',
      enableSorting: false,
      enableHiding: false,
      meta: { className: 'sticky right-0 z-10 border-l border-border bg-card sm:static sm:border-l-0' },
      cell: ({ row }) =>
        row.original.status === 'active' ? (
          <div className="flex justify-end">
            <BusyButton
              variant="ghost"
              size="icon"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              aria-label={`Cabut kode undangan ${row.original.code}`}
              title={`Cabut kode undangan ${row.original.code}`}
              disabled={busy}
              onClick={() => askRevoke(row.original)}
            >
              <XIcon className="size-4" />
            </BusyButton>
          </div>
        ) : (
          <span className="block text-end text-caption text-muted-foreground">—</span>
        ),
    },
  ];
}

function auditColumns(names: Map<string, string>): ColumnDef<OrgAuditRow>[] {
  return [
    {
      accessorKey: 'at',
      header: 'Waktu',
      cell: ({ row }) => formatWIB(row.original.at),
    },
    {
      id: 'actor',
      header: 'Aktor',
      enableSorting: false,
      cell: ({ row }) => <AuditActor actor={row.original.actor} names={names} />,
    },
    {
      accessorKey: 'action',
      header: 'Tindakan',
    },
    {
      accessorKey: 'object',
      header: 'Objek',
      enableSorting: false,
      cell: ({ row }) => (
        <span className="font-mono tracking-mono">
          <Code>{row.original.object}</Code>
        </span>
      ),
    },
    {
      accessorKey: 'outcome',
      header: 'Hasil',
      enableSorting: false,
    },
  ];
}

type OrgSection = 'identity' | 'retention' | 'consent' | 'privacydoc' | 'members' | 'invitations' | 'audit';

function OrgWorkspace({ sections, title, subtitle }: { sections: OrgSection[]; title: string; subtitle: string }) {
  const notify = useToast();
  const { state } = useScreenState('admin-org');
  const { org, orgError, session } = useStore();
  const profile = org?.profile ?? null;
  const [draft, setDraft] = useState<FormState | null>(null);
  // Formulir mengikuti profil server sampai pengguna mengubahnya.
  const form = draft ?? (profile ? formFrom(profile) : null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [memberBusy, setMemberBusy] = useState<string | null>(null);
  const [promoteBusy, setPromoteBusy] = useState<string | null>(null);
  const [demoteBusy, setDemoteBusy] = useState<string | null>(null);
  const [removeBusy, setRemoveBusy] = useState<string | null>(null);
  const [invitationBusy, setInvitationBusy] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<OrgInvitation | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<OrgMember | null>(null);
  const [promoteTarget, setPromoteTarget] = useState<OrgMember | null>(null);
  const [demoteTarget, setDemoteTarget] = useState<OrgMember | null>(null);
  const [removeTarget, setRemoveTarget] = useState<OrgMember | null>(null);
  const [shrinkPayload, setShrinkPayload] = useState<OrgProfileInput | null>(null);
  const [freshInvitation, setFreshInvitation] = useState<OrgInvitation | null>(null);
  const [privacyMode, setPrivacyMode] = useState<'text' | 'file'>('text');
  const [privacyText, setPrivacyText] = useState<string | null>(null);
  const [privacyFile, setPrivacyFile] = useState<File | null>(null);
  const [privacyFileError, setPrivacyFileError] = useState<string | null>(null);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privacyClearTarget, setPrivacyClearTarget] = useState(false);
  const [noticeDialogOpen, setNoticeDialogOpen] = useState(false);
  const [noticeDraft, setNoticeDraft] = useState<Record<string, string>>({});
  const [noticeBusy, setNoticeBusy] = useState(false);
  const [noticeFormError, setNoticeFormError] = useState<string | null>(null);

  useEffect(() => {
    // Muat sekali saat halaman dibuka; aksi pengguna memuat ulang secara eksplisit.
    void loadOrgWorkspace();
    return cancelOrgWorkspaceLoad;
  }, []);

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setDraft((current) => {
      const base = current ?? (profile ? formFrom(profile) : null);
      return base ? { ...base, [key]: value } : base;
    });
    setFieldErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key as string];
      return next;
    });
    setSaved(false);
  };

  const performSave = (payload: OrgProfileInput, confirmShrink = false) => {
    setBusy(true);
    setFieldErrors({});
    setSaved(false);
    const body = confirmShrink ? { ...payload, confirm_retention_shrink: true } : payload;
    void saveOrgProfile(body)
      .then((result) => {
        setDraft(formFrom(result.profile));
        setSaved(true);
        setShrinkPayload(null);
        notify('Profil organisasi disimpan.');
        return loadOrgWorkspace();
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.code === 'retention_shrink_confirmation_required') {
          // Server tetap meminta konfirmasi (mis. profil berubah di sesi lain): buka dialog yang sama.
          setShrinkPayload(payload);
          return;
        }
        if (error instanceof ApiError && error.code) {
          // Tampilkan di dekat field, bukan hanya toast.
          setFieldErrors({ [FIELD_FOR_CODE[error.code] ?? 'organization_name']: error.message });
        }
        notify(error instanceof Error ? error.message : 'Profil gagal disimpan.', 'danger');
      })
      .finally(() => setBusy(false));
  };

  const onSave = () => {
    if (!form || !profile) return;
    const payload = payloadFrom(form, profile);
    const nextRetention = payload.retention_days === undefined ? profile.retention_days : payload.retention_days;
    // BF-06: memperpendek masa simpan menghapus data lama pada run retensi berikutnya, jadi
    // konfirmasi destruktif dimuka; server tetap menjadi penjaga terakhir lewat confirm_retention_shrink.
    if (isRetentionShrink(profile.retention_days, nextRetention ?? null)) {
      setShrinkPayload(payload);
      return;
    }
    performSave(payload);
  };

  // Dokumen privasi: teks yang ditampilkan langsung atau PDF yang diunggah; satu bentuk aktif.
  const privacyDocType = profile ? (profile.privacy_text ? 'text' : profile.privacy_file_name ? 'file' : 'none') : 'none';
  const privacyTextValue = privacyText ?? profile?.privacy_text ?? '';

  const applyPrivacyResult = () => {
    setPrivacyText(null);
    setPrivacyFile(null);
    setPrivacyFileError(null);
    void loadOrgWorkspace();
  };

  const savePrivacyText = () => {
    const text = privacyTextValue.trim();
    if (!text) {
      notify('Isi kebijakan privasi tidak boleh kosong.', 'danger');
      return;
    }
    setPrivacyBusy(true);
    void saveOrgPrivacy({ mode: 'text', text })
      .then(() => {
        applyPrivacyResult();
        notify('Kebijakan privasi organisasi disimpan.');
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Kebijakan gagal disimpan.', 'danger'))
      .finally(() => setPrivacyBusy(false));
  };

  const savePrivacyFile = () => {
    if (!privacyFile) {
      notify('Pilih berkas PDF terlebih dahulu.', 'danger');
      return;
    }
    setPrivacyBusy(true);
    const reader = new FileReader();
    reader.onload = () => {
      void saveOrgPrivacy({ mode: 'file', file: String(reader.result), file_name: privacyFile.name })
        .then(() => {
          applyPrivacyResult();
          notify('Berkas kebijakan privasi diunggah.');
        })
        .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Berkas gagal diunggah.', 'danger'))
        .finally(() => setPrivacyBusy(false));
    };
    reader.onerror = () => {
      setPrivacyBusy(false);
      notify('Berkas tidak dapat dibaca.', 'danger');
    };
    reader.readAsDataURL(privacyFile);
  };

  const clearPrivacy = () => {
    setPrivacyBusy(true);
    void saveOrgPrivacy({ mode: 'clear' })
      .then(() => {
        applyPrivacyResult();
        setPrivacyClearTarget(false);
        notify('Dokumen kebijakan privasi dihapus; responden kembali melihat kebijakan platform.');
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Dokumen gagal dihapus.', 'danger'))
      .finally(() => setPrivacyBusy(false));
  };

  const NOTICE_FIELDS: Array<{ key: string; label: string; hint: string }> = [
    { key: 'purpose', label: 'Tujuan', hint: 'Untuk apa data responden dikumpulkan.' },
    { key: 'data_categories', label: 'Jenis data', hint: 'Data apa saja yang dikumpulkan dari responden.' },
    { key: 'module15_usage', label: 'Penerusan data ke pihak lain', hint: 'Ke siapa data atau ringkasannya boleh diteruskan.' },
    { key: 'retention_text', label: 'Retensi', hint: 'Berapa lama data disimpan sebelum dihapus.' },
    { key: 'recipients', label: 'Penerima', hint: 'Siapa saja yang dapat melihat jawaban responden.' },
    { key: 'contact', label: 'Kontak', hint: 'Ke mana responden menyampaikan pertanyaan atau permintaan data.' },
    { key: 'rights', label: 'Hak responden', hint: 'Hak responden: akses, koreksi, penarikan persetujuan, penghapusan.' },
    { key: 'child_data_text', label: 'Persetujuan dengan bukti pendukung', hint: 'Ketentuan bila responden memerlukan persetujuan orang tua atau wali.' },
    { key: 'cross_border_text', label: 'Transfer lintas negara', hint: 'Apakah data diproses ke luar Indonesia.' },
  ];

  const createNotice = () => {
    const missing = NOTICE_FIELDS.find((field) => !(noticeDraft[field.key] ?? '').trim());
    if (missing) {
      setNoticeFormError(`Bagian "${missing.label}" belum diisi.`);
      return;
    }
    setNoticeBusy(true);
    setNoticeFormError(null);
    const input = Object.fromEntries(NOTICE_FIELDS.map((field) => [field.key, (noticeDraft[field.key] ?? '').trim()])) as never;
    void createOrgNotice(input)
      .then((result) => {
        notify(`Versi ${result.notice.version} diterbitkan dan langsung aktif untuk survei baru.`);
        setNoticeDialogOpen(false);
        setNoticeDraft({});
        return loadOrgWorkspace();
      })
      .catch((error: unknown) => {
        setNoticeFormError(error instanceof Error ? error.message : 'Versi gagal diterbitkan.');
      })
      .finally(() => setNoticeBusy(false));
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      notify('Kode undangan disalin ke papan klip.');
    } catch {
      notify(`Salin kode undangan: ${code}`, 'info');
    }
  };

  // Penonaktifan mencabut sesi login anggota seketika — pekerjaan yang belum tersimpan bisa hilang —
  // sehingga wajib konfirmasi seperti tindakan merusak lain; pengaktifan kembali bersifat memulihkan
  // dan tetap berjalan langsung.
  const applyMemberStatus = (member: OrgMember, status: 'active' | 'suspended') => {
    setMemberBusy(member.id);
    void setOrgMemberStatus(member.id, status)
      .then((updated) => {
        notify(`Status ${updated.display_name} diperbarui.`);
        setSuspendTarget(null);
        return loadOrgWorkspace();
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Status gagal diubah.', 'danger'))
      .finally(() => setMemberBusy(null));
  };

  const toggleMember = (member: OrgMember) => {
    if (member.status === 'active') {
      setSuspendTarget(member);
      return;
    }
    applyMemberStatus(member, 'active');
  };

  const confirmSuspend = () => {
    if (suspendTarget) applyMemberStatus(suspendTarget, 'suspended');
  };

  const confirmPromote = () => {
    const target = promoteTarget;
    if (!target) return;
    setPromoteBusy(target.id);
    void promoteOrgMember(target.id)
      .then((updated) => {
        notify(`${updated.display_name} kini menjadi admin organisasi.`);
        setPromoteTarget(null);
        return loadOrgWorkspace();
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Anggota gagal diangkat menjadi admin organisasi.', 'danger'))
      .finally(() => setPromoteBusy(null));
  };

  const confirmDemote = () => {
    const target = demoteTarget;
    if (!target) return;
    setDemoteBusy(target.id);
    void demoteOrgMember(target.id)
      .then((updated) => {
        notify(`${updated.display_name} kini menjadi creator.`);
        setDemoteTarget(null);
        return loadOrgWorkspace();
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Admin organisasi gagal diturunkan.', 'danger'))
      .finally(() => setDemoteBusy(null));
  };

  const confirmRemove = () => {
    const target = removeTarget;
    if (!target) return;
    setRemoveBusy(target.id);
    void removeOrgMember(target.id)
      .then((updated) => {
        notify(`${updated.display_name} dikeluarkan dari organisasi.`);
        setRemoveTarget(null);
        return loadOrgWorkspace();
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Anggota gagal dikeluarkan.', 'danger'))
      .finally(() => setRemoveBusy(null));
  };

  const createInvitation = () => {
    setInvitationBusy(true);
    void inviteOrgMember()
      .then((invitation) => {
        setFreshInvitation(invitation);
        notify('Kode undangan organisasi dibuat.');
        return loadOrgWorkspace();
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Undangan gagal dibuat.', 'danger'))
      .finally(() => setInvitationBusy(false));
  };

  const revokeInvitation = () => {
    const target = revokeTarget;
    if (!target) return;
    setRevokeTarget(null);
    setInvitationBusy(true);
    void revokeOrgInvitation(target.id)
      .then(() => {
        notify('Kode undangan dicabut.');
        return loadOrgWorkspace();
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Undangan gagal dicabut.', 'danger'))
      .finally(() => setInvitationBusy(false));
  };

  // Galat, memuat, dan data saling eksklusif: kegagalan tidak boleh tampil sebagai organisasi kosong.
  if (orgError || !org) {
    return (
      <Shell kind="admin" title={title} subtitle={subtitle}>
        {orgError ? (
          <Alert variant="destructive" className="flex flex-col items-start gap-3">
            <AlertTitle>Data organisasi gagal dimuat</AlertTitle>
            <AlertDescription className="text-body-sm">
              <p>
                {orgError} Profil, anggota, undangan, dan log audit tidak ditampilkan sampai data
                berhasil dimuat.
              </p>
              <BusyButton
                variant="outline"
                className="mt-3"
                onClick={() => void loadOrgWorkspace()}
              >
                Coba lagi
              </BusyButton>
            </AlertDescription>
          </Alert>
        ) : (
          <div aria-busy="true" aria-live="polite" className="flex flex-col gap-3">
            <p className="text-body-sm text-muted-foreground">Memuat data organisasi…</p>
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-20 w-full rounded-xl" />
            ))}
          </div>
        )}
      </Shell>
    );
  }
  const { members, invitations, audit, notices, invitationTtlDays } = org;
  const memberNames = new Map(members.map((member) => [member.id, member.display_name]));
  // Versi terpasang yang tidak ada di katalog tetap dapat dipilih agar pemilih tidak kosong;
  // server menolak versi di luar katalog saat penyimpanan.
  const noticeVersions = notices.some((row) => row.version === profile?.notice_version) || !profile
    ? notices
    : notices;
  const selectedNotice = form ? notices.find((row) => row.version === form.notice_version) ?? null : null;

  return (
    <Shell kind="admin" title={title} subtitle={subtitle}>
      <StateView
        routeId="admin-org"
        state={state}
        permissionDetail="Halaman ini hanya tersedia untuk admin organisasi."
      >
        <div className="flex flex-col gap-5">
          {sections.includes('identity') && state === 'success' && <SuccessBanner title="Profil tersimpan">Profil organisasi diperbarui.</SuccessBanner>}
          {sections.includes('identity') && state === 'validation' && <ValidationSummary items={['Nama organisasi tidak boleh kosong.', 'Masa retensi harus berupa angka.']} />}

          {sections.includes('identity') && (
          <Card>
            <CardHeader>
              <CardTitle>Identitas organisasi</CardTitle>
              <CardDescription>
                Nama dan tipe ini tampil pada halaman survei yang dibaca responden.
              </CardDescription>
              {profile && (
                <CardAction>
                  <span className="text-caption text-muted-foreground">
                    Kode organisasi: <Code>{profile.id}</Code>
                  </span>
                </CardAction>
              )}
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {saved && (
                <p role="status" className="text-body-sm font-bold text-emerald-700">
                  Tersimpan.
                </p>
              )}
              {form ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <Field id="org-name" label="Nama organisasi" required error={fieldErrors.organization_name}>
                    {(aria) => (
                      <Input
                        {...aria}
                        value={form.organization_name}
                        onChange={(event) => setField('organization_name', event.target.value)}
                      />
                    )}
                  </Field>
                  <Field id="org-type" label="Tipe organisasi" required error={fieldErrors.organization_type}>
                    {(aria) => (
                      <Select
                        value={form.organization_type}
                        onValueChange={(value) => setField('organization_type', value as OrganizationType)}
                      >
                        <SelectTrigger {...aria} aria-label="Tipe organisasi" className="h-11 w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ORGANIZATION_TYPES.map((value) => (
                            <SelectItem key={value} value={value}>
                              {ORGANIZATION_TYPE_LABEL[value]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </Field>
                </div>
              ) : (
                <p className="text-body-sm text-muted-foreground">Profil organisasi belum dimuat.</p>
              )}
            </CardContent>
          </Card>
          )}

          {sections.includes('retention') && (
          <Card>
            <CardHeader>
              <CardTitle>Aturan penyimpanan dan kontak data</CardTitle>
              <CardDescription>
                Berapa lama jawaban disimpan, ke mana responden mengajukan permintaan data, dan deklarasi transfer lintas negara.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {form ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <Field
                    id="org-retention"
                    label="Masa retensi (hari)"
                    hint="Jawaban responden dihapus permanen setelah lewat jumlah hari ini. Kosongkan untuk menyimpan tanpa batas."
                    error={fieldErrors.retention_days}
                  >
                    {(aria) => (
                      <Input
                        {...aria}
                        inputMode="numeric"
                        value={form.retention_days}
                        onChange={(event) =>
                          setField('retention_days', event.target.value.replace(/[^0-9]/g, ''))
                        }
                      />
                    )}
                  </Field>
                  <Field id="org-contact" label="Kontak permintaan data" hint="Email atau tautan yang dituju responden saat ingin meminta salinan, perbaikan, atau penghapusan data mereka." error={fieldErrors.data_request_contact}>
                    {(aria) => (
                      <Input
                        {...aria}
                        value={form.data_request_contact}
                        onChange={(event) => setField('data_request_contact', event.target.value)}
                      />
                    )}
                  </Field>
                  <div className="md:col-span-2">
                    <CheckboxField
                      id="org-cross-border"
                      label="Ada transfer data lintas negara"
                      hint="Centang jika data responden dipindahkan atau diproses ke luar Indonesia, misalnya server atau layanan di luar negeri. Ini deklarasi transparansi perlindungan data."
                      checked={form.cross_border_transfer}
                      onChange={(next) => setField('cross_border_transfer', next)}
                      invalid={Boolean(fieldErrors.cross_border_transfer)}
                      describedBy={fieldErrors.cross_border_transfer ? 'org-cross-border-error' : undefined}
                    />
                    {fieldErrors.cross_border_transfer && (
                      <p id="org-cross-border-error" role="alert" className="text-caption font-bold text-destructive">
                        {fieldErrors.cross_border_transfer}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-body-sm text-muted-foreground">Profil organisasi belum dimuat.</p>
              )}
            </CardContent>
          </Card>
          )}

          {sections.includes('consent') && (
          <Card>
            <CardHeader>
              <CardTitle>Teks persetujuan responden</CardTitle>
              <CardDescription>
                Teks yang dibaca dan disetujui responden sebelum mengisi survei: data apa yang dikumpulkan, untuk apa, dan apa hak mereka.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {form && noticeVersions.length > 0 ? (
                <Field
                  id="org-notice-version"
                  label="Versi pemberitahuan responden"
                  hint="Versi baru berlaku untuk survei baru. Persetujuan yang sudah diberikan responden tidak berubah karena terikat pada teks yang mereka baca saat itu."
                  error={fieldErrors.notice_version}
                >
                  {(aria) => (
                    <Select
                      value={form.notice_version}
                      onValueChange={(value) => setField('notice_version', value)}
                    >
                      <SelectTrigger {...aria} aria-label="Versi pemberitahuan responden" className="h-11 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {noticeVersions.map((row) => (
                          <SelectItem key={row.version} value={row.version}>
                            Versi {row.version}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
              ) : (
                <p className="text-body-sm text-muted-foreground">
                  Belum ada versi pemberitahuan yang dapat dipilih untuk organisasi ini.
                </p>
              )}
              {form && selectedNotice && (
                <section aria-label={`Isi pemberitahuan versi ${selectedNotice.version}`} className="rounded-md border border-n200 bg-n50 p-4">
                  <p className="text-caption font-bold text-ink-muted">
                    Isi versi {selectedNotice.version} yang dibaca responden
                    {selectedNotice.effective_date ? ` · berlaku ${selectedNotice.effective_date}` : ''}
                  </p>
                  <dl className="mt-2 flex flex-col gap-3">
                    {NOTICE_SECTIONS.map(({ key, label }) => (
                      <div key={key} className="border-b border-n200 pb-3 last:border-0 last:pb-0">
                        <dt className="text-caption font-bold text-ink-muted">{label}</dt>
                        <dd className="mt-1 whitespace-pre-line break-words text-body-sm text-ink">
                          {(selectedNotice as unknown as Record<string, string>)[key]}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <BusyButton variant="outline" onClick={() => { setNoticeFormError(null); setNoticeDialogOpen(true); }} disabled={!profile}>
                  Buat versi baru
                </BusyButton>
                <p className="text-caption text-muted-foreground">
                  Versi lama tidak dapat diubah karena persetujuan responden terikat padanya; memperbarui teks berarti menerbitkan versi baru.
                </p>
              </div>
            </CardContent>
          </Card>
          )}

          <Dialog open={noticeDialogOpen} onOpenChange={(next) => !next && !noticeBusy && setNoticeDialogOpen(false)}>
            <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle>Buat versi pemberitahuan baru</DialogTitle>
                <DialogDescription>
                  Isi sembilan bagian seperti yang akan dibaca responden. Versi baru langsung aktif untuk survei baru; versi lama dan persetujuan yang sudah diberikan tidak berubah.
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-4 overflow-y-auto pe-1">
                {NOTICE_FIELDS.map((field) => (
                  <Field key={field.key} id={`notice-${field.key}`} label={field.label} hint={field.hint} required>
                    {(aria) => (
                      <textarea
                        {...aria}
                        rows={2}
                        value={noticeDraft[field.key] ?? ''}
                        onChange={(event) => setNoticeDraft((current) => ({ ...current, [field.key]: event.target.value }))}
                        className="w-full rounded-md border border-control-border bg-n0 px-3 py-2 text-body-sm text-ink focus:border-action"
                      />
                    )}
                  </Field>
                ))}
                {noticeFormError && (
                  <p role="alert" className="text-body-sm font-bold text-destructive">{noticeFormError}</p>
                )}
              </div>
              <DialogFooter>
                <BusyButton variant="outline" onClick={() => setNoticeDialogOpen(false)} disabled={noticeBusy}>
                  Batal
                </BusyButton>
                <BusyButton onClick={createNotice} loading={noticeBusy} disabled={noticeBusy}>
                  Terbitkan versi baru
                </BusyButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {(sections.includes('identity') || sections.includes('retention')) && (
          <div className="flex flex-wrap items-center gap-3">
            <BusyButton onClick={onSave} loading={busy} disabled={!form || busy}>
              Simpan profil
            </BusyButton>
            <p className="text-caption text-muted-foreground">
              Perubahan profil organisasi di atas disimpan sekaligus dengan satu tombol ini.
            </p>
          </div>
          )}

          {sections.includes('privacydoc') && (
          <Card>
            <CardHeader>
              <CardTitle>Dokumen kebijakan privasi</CardTitle>
              <CardDescription>
                Dokumen ini menggantikan kebijakan platform untuk responden survei organisasi Anda.
                Tulis teks langsung atau unggah PDF; hanya satu bentuk yang aktif. Ketentuan layanan
                tetap mengikuti platform.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {profile && (
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={privacyDocType === 'none' ? 'neutral' : 'success'}>
                    {privacyDocType === 'text'
                      ? 'Aktif: teks'
                      : privacyDocType === 'file'
                        ? `Aktif: PDF ${profile.privacy_file_name ?? ''}`
                        : 'Belum ada — mengikuti platform'}
                  </Badge>
                  {privacyDocType === 'file' && (
                    <a
                      href={publicOrgPrivacyFileUrl(profile.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-body-sm font-bold text-action underline underline-offset-2"
                    >
                      Lihat berkas aktif
                    </a>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-2" role="group" aria-label="Bentuk dokumen">
                <BusyButton
                  variant={privacyMode === 'text' ? 'default' : 'outline'}
                  onClick={() => setPrivacyMode('text')}
                  disabled={privacyBusy}
                >
                  Tulis teks
                </BusyButton>
                <BusyButton
                  variant={privacyMode === 'file' ? 'default' : 'outline'}
                  onClick={() => setPrivacyMode('file')}
                  disabled={privacyBusy}
                >
                  Unggah PDF
                </BusyButton>
              </div>
              {privacyMode === 'text' ? (
                <Field
                  id="org-privacy-text"
                  label="Isi kebijakan privasi"
                  hint="Maksimal 20.000 karakter. Pisahkan bagian dengan baris kosong; teks tampil apa adanya kepada responden."
                >
                  {(aria) => (
                    <textarea
                      {...aria}
                      rows={12}
                      value={privacyTextValue}
                      onChange={(event) => setPrivacyText(event.target.value)}
                      className="w-full rounded-md border border-control-border bg-n0 px-3 py-2 text-body-sm text-ink focus:border-action"
                    />
                  )}
                </Field>
              ) : (
                <Field
                  id="org-privacy-file"
                  label="Berkas PDF kebijakan"
                  hint="Hanya PDF, maksimal 10 MB. Mengunggah berkas menggantikan teks yang tersimpan."
                  error={privacyFileError ?? undefined}
                >
                  {(aria) => (
                    <>
                      <input
                        {...aria}
                        type="file"
                        accept="application/pdf"
                        onChange={(event) => {
                          const next = event.target.files?.[0] ?? null;
                          const problem = next && next.size > 10 * 1024 * 1024 ? 'Berkas maksimal 10 MB.' : null;
                          setPrivacyFile(problem ? null : next);
                          setPrivacyFileError(problem);
                        }}
                        className="min-h-[52px] w-full rounded-md border border-control-border bg-n0 px-3 py-2 text-body-sm text-ink file:me-3 file:rounded-sm file:border-0 file:bg-action-soft file:px-3 file:py-2 file:text-body-sm file:font-bold file:text-action focus:border-action aria-invalid:border-2 aria-invalid:border-danger"
                      />
                      {privacyFile && (
                        <p className="mt-1 text-caption text-ink-muted">Terpilih: {privacyFile.name}</p>
                      )}
                    </>
                  )}
                </Field>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <BusyButton
                  onClick={privacyMode === 'text' ? savePrivacyText : savePrivacyFile}
                  loading={privacyBusy}
                  disabled={privacyBusy}
                >
                  Simpan dokumen
                </BusyButton>
                {privacyDocType !== 'none' && (
                  <BusyButton
                    variant="outline"
                    onClick={() => setPrivacyClearTarget(true)}
                    disabled={privacyBusy}
                  >
                    Hapus dokumen
                  </BusyButton>
                )}
              </div>
            </CardContent>
          </Card>
          )}

          <Dialog open={privacyClearTarget} onOpenChange={(next) => !next && !privacyBusy && setPrivacyClearTarget(false)}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Hapus dokumen kebijakan privasi?</DialogTitle>
                <DialogDescription>
                  Responden survei organisasi Anda akan kembali melihat kebijakan privasi platform.
                  Dokumen yang dihapus tidak dapat dikembalikan.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <BusyButton variant="outline" onClick={() => setPrivacyClearTarget(false)} disabled={privacyBusy}>
                  Batal
                </BusyButton>
                <BusyButton variant="destructive" loading={privacyBusy} onClick={clearPrivacy}>
                  Hapus dokumen
                </BusyButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={shrinkPayload !== null} onOpenChange={(next) => !next && !busy && setShrinkPayload(null)}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Perpendek masa retensi?</DialogTitle>
                <DialogDescription>
                  {shrinkPayload && profile
                    ? `Masa retensi berubah dari ${retentionLabel(profile.retention_days)} menjadi ${retentionLabel(shrinkPayload.retention_days ?? null)}. Data yang lebih tua dari batas baru akan dihapus pada run retensi berikutnya dan tidak dapat dikembalikan.`
                    : ''}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <BusyButton variant="outline" onClick={() => setShrinkPayload(null)} disabled={busy}>
                  Batal
                </BusyButton>
                <BusyButton
                  variant="destructive"
                  loading={busy}
                  onClick={() => shrinkPayload && performSave(shrinkPayload, true)}
                >
                  Perpendek retensi
                </BusyButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {sections.includes('members') && (
          <Card>
            <CardHeader>
              <CardTitle>Anggota</CardTitle>
              <CardDescription>
                Creator aktif dapat diangkat menjadi admin organisasi. Creator dan admin organisasi
                lain dapat dinonaktifkan, diaktifkan kembali, diturunkan, atau dikeluarkan. Anda tidak
                dapat mengubah akun Anda sendiri.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DataTable
                columns={memberColumns({
                  toggle: toggleMember,
                  askPromote: setPromoteTarget,
                  askDemote: setDemoteTarget,
                  askRemove: setRemoveTarget,
                  busyId: memberBusy,
                  promoteBusyId: promoteBusy,
                  demoteBusyId: demoteBusy,
                  removeBusyId: removeBusy,
                  currentAccountId: session?.id,
                })}
                data={members}
                caption="Anggota organisasi: peran, status, dan aksi"
                emptyMessage="Belum ada anggota."
                filterPlaceholder="Cari nama atau email"
                filterText={(member) => `${member.display_name} ${member.email} ${ROLE_LABEL[member.role]}`}
              />
            </CardContent>
          </Card>
          )}

          {sections.includes('invitations') && (
          <Card>
            <CardHeader>
              <CardTitle>Undangan creator</CardTitle>
              <CardDescription>
                Kode undangan dipakai sekali saat pendaftaran dan menautkan akun baru ke organisasi
                ini. Setiap kode berlaku {invitationTtlDays} hari dan dapat dicabut sebelum dipakai.
              </CardDescription>
              <CardAction>
                <BusyButton
                  variant="secondary"
                  onClick={createInvitation}
                  loading={invitationBusy}
                  disabled={invitationBusy}
                >
                  Buat kode undangan
                </BusyButton>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {freshInvitation && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2">
                  <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-emerald-700" />
                  <p className="min-w-0 flex-1 text-body-sm text-foreground">
                    Kode undangan baru:{' '}
                    <span className="font-mono tracking-mono">
                      <Code>{freshInvitation.code}</Code>
                    </span>
                  </p>
                  <BusyButton
                    variant="outline"
                    size="sm"
                    onClick={() => void copyCode(freshInvitation.code)}
                  >
                    <CopyIcon aria-hidden="true" className="size-3.5" />
                    Salin kode
                  </BusyButton>
                  <BusyButton
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label="Tutup pemberitahuan kode baru"
                    onClick={() => setFreshInvitation(null)}
                  >
                    <XIcon className="size-4" />
                  </BusyButton>
                </div>
              )}
              <DataTable
                columns={invitationColumns((code) => void copyCode(code), setRevokeTarget, invitationBusy)}
                data={invitations}
                caption="Kode undangan creator: status, masa berlaku, dan aksi"
                emptyMessage="Belum ada kode undangan."
                filterPlaceholder="Cari kode undangan"
                filterText={(row) => `${row.code} ${INVITATION_STATUS_LABEL[row.status]}`}
              />
            </CardContent>
          </Card>
          )}

          <Dialog open={suspendTarget !== null} onOpenChange={(next) => !next && memberBusy === null && setSuspendTarget(null)}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>
                  {suspendTarget ? `Nonaktifkan ${suspendTarget.display_name}?` : ''}
                </DialogTitle>
                <DialogDescription>
                  Sesi login mereka langsung dicabut dan mereka tidak dapat masuk sampai Anda
                  mengaktifkan kembali akunnya. Survei yang sudah mereka buat tetap ada.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <BusyButton variant="outline" onClick={() => setSuspendTarget(null)} disabled={memberBusy !== null}>
                  Batal
                </BusyButton>
                <BusyButton
                  variant="destructive"
                  loading={suspendTarget !== null && memberBusy === suspendTarget.id}
                  onClick={confirmSuspend}
                >
                  Nonaktifkan anggota
                </BusyButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={promoteTarget !== null} onOpenChange={(next) => !next && promoteBusy === null && setPromoteTarget(null)}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>
                  {promoteTarget ? `Jadikan ${promoteTarget.display_name} admin organisasi?` : ''}
                </DialogTitle>
                <DialogDescription>
                  Mereka akan mendapatkan akses administratif penuh terhadap organisasi ini, termasuk
                  mengelola survei organisasi, anggota, persetujuan, privasi, bukti pendukung, dan
                  permintaan data. Mereka tidak lagi dapat membuat survei baru sebagai creator, tetapi
                  survei yang sudah mereka buat tetap dapat mereka kelola. Admin organisasi lain dapat
                  menurunkan, menonaktifkan, atau mengeluarkan mereka bila diperlukan.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <BusyButton variant="outline" onClick={() => setPromoteTarget(null)} disabled={promoteBusy !== null}>
                  Batal
                </BusyButton>
                <BusyButton
                  variant="destructive"
                  loading={promoteTarget !== null && promoteBusy === promoteTarget.id}
                  onClick={confirmPromote}
                >
                  Jadikan admin organisasi
                </BusyButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={demoteTarget !== null} onOpenChange={(next) => !next && demoteBusy === null && setDemoteTarget(null)}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>
                  {demoteTarget ? `Turunkan ${demoteTarget.display_name} menjadi creator?` : ''}
                </DialogTitle>
                <DialogDescription>
                  Mereka kehilangan akses admin organisasi pada permintaan berikutnya, tetapi tetap
                  menjadi anggota organisasi dan dapat membuat serta mengelola survei sebagai creator.
                  Survei yang sudah mereka buat tetap ada. Mereka dapat diangkat kembali menjadi admin
                  organisasi nanti.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <BusyButton variant="outline" onClick={() => setDemoteTarget(null)} disabled={demoteBusy !== null}>
                  Batal
                </BusyButton>
                <BusyButton
                  variant="destructive"
                  loading={demoteTarget !== null && demoteBusy === demoteTarget.id}
                  onClick={confirmDemote}
                >
                  Turunkan menjadi creator
                </BusyButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={removeTarget !== null} onOpenChange={(next) => !next && removeBusy === null && setRemoveTarget(null)}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>
                  {removeTarget ? `Keluarkan ${removeTarget.display_name} dari organisasi?` : ''}
                </DialogTitle>
                <DialogDescription>
                  {removeTarget
                    ? `${removeTarget.role === 'org_admin'
                        ? 'Mereka juga diturunkan menjadi creator karena admin organisasi harus terikat organisasi. '
                        : ''}${removeTarget.status === 'active'
                        ? 'Akun mereka tetap aktif dan masih bisa masuk sebagai akun individual.'
                        : 'Status akun mereka tetap nonaktif.'} Survei individual tetap milik mereka. Survei organisasi yang mereka buat tetap milik organisasi, tetapi tidak lagi dapat mereka kelola. Izin akses khusus mereka ke survei organisasi juga dicabut. Mereka dapat bergabung kembali melalui undangan baru.`
                    : ''}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <BusyButton variant="outline" onClick={() => setRemoveTarget(null)} disabled={removeBusy !== null}>
                  Batal
                </BusyButton>
                <BusyButton
                  variant="destructive"
                  loading={removeTarget !== null && removeBusy === removeTarget.id}
                  onClick={confirmRemove}
                >
                  Keluarkan dari organisasi
                </BusyButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={revokeTarget !== null} onOpenChange={(next) => !next && setRevokeTarget(null)}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Cabut kode undangan ini?</DialogTitle>
                <DialogDescription>
                  {revokeTarget
                    ? `Kode ${revokeTarget.code} tidak dapat dipakai lagi untuk mendaftar. Anggota yang sudah bergabung tidak terpengaruh.`
                    : ''}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <BusyButton variant="outline" onClick={() => setRevokeTarget(null)}>
                  Batal
                </BusyButton>
                <BusyButton
                  variant="destructive"
                  loading={invitationBusy}
                  onClick={revokeInvitation}
                >
                  Cabut kode
                </BusyButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {sections.includes('audit') && (
          <Card id="log-audit">
            <CardHeader>
              <CardTitle>Log audit organisasi</CardTitle>
              <CardDescription>
                Tindakan anggota dan perubahan profil tercatat di sini sampai data retensi
                diberlakukan.
              </CardDescription>
              <CardAction>
                {/* Tautan unduhan biasa: cookie sesi ikut terkirim, server memeriksa org_admin dan lingkup. */}
                <a
                  href="/api/v1/org/audit/export"
                  className="inline-flex min-h-[44px] items-center text-body-sm font-bold text-action underline underline-offset-4 hover:text-action-hover"
                >
                  Unduh CSV
                </a>
              </CardAction>
            </CardHeader>
            <CardContent>
              <DataTable
                columns={auditColumns(memberNames)}
                data={audit}
                caption="Log audit organisasi: waktu, aktor, tindakan, dan hasil"
                emptyMessage="Belum ada aktivitas organisasi."
                filterPlaceholder="Cari tindakan atau objek"
                filterText={(row) => `${row.action} ${row.object} ${row.actor} ${row.outcome}`}
              />
            </CardContent>
          </Card>
          )}
        </div>
      </StateView>
    </Shell>
  );
}

/** Pengaturan: identitas, retensi, dan log audit — konfigurasi yang jarang berubah. */
export function AdminOrgPage() {
  return (
    <OrgWorkspace
      sections={['identity', 'retention', 'audit']}
      title="Pengaturan"
      subtitle="Profil organisasi, aturan penyimpanan data, dan log audit lingkup organisasi Anda."
    />
  );
}

/** Anggota: pengelolaan creator dan undangan — pekerjaan operasional rutin. */
export function AdminOrgMembersPage() {
  return (
    <OrgWorkspace
      sections={['members', 'invitations']}
      title="Anggota"
      subtitle="Kelola anggota creator organisasi dan undangan untuk anggota baru."
    />
  );
}

/** Persetujuan & privasi: konten kepatuhan yang dibaca responden. */
export function AdminOrgPrivacyPage() {
  return (
    <OrgWorkspace
      sections={['consent', 'privacydoc']}
      title="Persetujuan & privasi"
      subtitle="Teks persetujuan responden dan dokumen kebijakan privasi organisasi Anda."
    />
  );
}
