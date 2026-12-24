'use client';

import { useEffect, useState } from 'react';
import { Shell } from '../components/Shell';
import { Code } from '../components/ui';
import { BusyButton } from '../components/BusyButton';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/card';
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
import { StateView, SuccessBanner, ValidationSummary } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { useToast } from '../components/Toast';
import {
  ApiError,
  orgAuditExportUrl,
  saveOrgProfile,
  type OrgProfileInput,
} from '../lib/api';
import {
  ORGANIZATION_TYPE_LABEL,
  ORGANIZATION_TYPES,
} from '../lib/labels';
import { cancelOrgWorkspaceLoad, loadOrgWorkspace, useStore } from '../lib/store';
import { AuditActor, AuditDetailSheet } from './AuditDetail';
import { OrgPrivacyNoticePanel } from './OrgPrivacyNoticePanel';
import { formatWIB } from '../lib/summary';
import type { ColumnDef } from '@tanstack/react-table';
import type { OrgAuditRow, OrgProfile, OrganizationType } from '../lib/types';


/** Pesan field per kode validasi server (PRD §1.2). */
const FIELD_FOR_CODE: Record<string, 'organization_name' | 'organization_type' | 'policy_url' | 'terms_url' | 'retention_days' | 'cross_border_transfer' | 'data_request_contact' | 'notice_version'> = {
  validation_error: 'organization_name',
  notice_version_unavailable: 'notice_version',
};

interface FormState {
  organization_name: string;
  organization_type: OrganizationType;
  policy_url: string;
  terms_url: string;
  retention_days: string;
  data_request_contact: string;
  cross_border_transfer: boolean | null;
  notice_version: string;
}

function formFrom(profile: OrgProfile): FormState {
  return {
    organization_name: profile.organization_name,
    organization_type: profile.organization_type,
    policy_url: profile.policy_url,
    terms_url: profile.terms_url,
    retention_days: profile.retention_days === null ? '' : String(profile.retention_days),
    data_request_contact: profile.data_request_contact ?? '',
    cross_border_transfer: profile.cross_border_transfer === null ? null : profile.cross_border_transfer === 1,
    notice_version: profile.notice_version,
  };
}

/** notice_version hanya dikirim bila berubah: versi terpasang yang tidak berubah tidak perlu divalidasi ulang katalog. */
function payloadFrom(form: FormState, profile: OrgProfile): OrgProfileInput {
  const retention = form.retention_days.trim();
  const payload: OrgProfileInput = {
    organization_name: form.organization_name.trim(),
    organization_type: form.organization_type,
    policy_url: form.policy_url.trim(),
    terms_url: form.terms_url.trim(),
    retention_days: retention === '' ? null : Number(retention),
    data_request_contact: form.data_request_contact.trim() || null,
  };
  // undefined berarti "jangan ubah": profil yang belum memutuskan transfer lintas batas tidak
  // berubah menjadi "Tidak" hanya karena pengelola menyimpan field lain.
  if (form.cross_border_transfer !== null) payload.cross_border_transfer = form.cross_border_transfer;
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

function auditColumns(
  names: Map<string, string>,
  emails: Map<string, string | null | undefined>,
  onDetail: (row: OrgAuditRow) => void,
): ColumnDef<OrgAuditRow>[] {
  return [
    {
      accessorKey: 'at',
      header: 'Waktu',
      cell: ({ row }) => formatWIB(row.original.at),
    },
    {
      id: 'actor',
      header: 'Aktor',
      meta: { className: '@2xl/data-table:min-w-40' },
      enableSorting: false,
      cell: ({ row }) => (
        <AuditActor
          actor={row.original.actor}
          names={names}
          emails={emails}
          integration={row.original.integration_actor}
        />
      ),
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
    {
      id: 'detail',
      header: 'Aksi',
      meta: { card: 'actions' },
      enableSorting: false,
      cell: ({ row }) => (
        <BusyButton
          variant="ghost"
          size="sm"
          onClick={() => onDetail(row.original)}
          aria-label={`Lihat detail audit ${row.original.id}`}
        >
          Detail
        </BusyButton>
      ),
    },
  ];
}

export function AdminOrgPage() {
  const notify = useToast();
  const { state } = useScreenState('admin-org');
  const { org, orgError } = useStore();
  const profile = org?.profile ?? null;
  const [draft, setDraft] = useState<FormState | null>(null);
  // Formulir mengikuti profil server sampai pengguna mengubahnya.
  const form = draft ?? (profile ? formFrom(profile) : null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [shrinkPayload, setShrinkPayload] = useState<OrgProfileInput | null>(null);
  const [detailAudit, setDetailAudit] = useState<OrgAuditRow | null>(null);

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

  // Galat, memuat, dan data saling eksklusif: kegagalan tidak boleh tampil sebagai organisasi kosong.
  if (orgError || !org) {
    return (
      <Shell kind="admin" title="Organisasi" subtitle="Profil kebijakan dan audit lingkup organisasi Anda.">
        {orgError ? (
          <Alert variant="destructive" className="flex flex-col items-start gap-3">
            <AlertTitle>Data organisasi gagal dimuat</AlertTitle>
            <AlertDescription className="text-body-sm">
              <p>
                {orgError} Profil dan log audit tidak ditampilkan sampai data berhasil
                dimuat.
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
  const { members, audit, notices } = org;
  const memberNames = new Map(members.map((member) => [member.id, member.display_name]));
  const memberEmails = new Map(members.map((member) => [member.id, member.email]));
  // Versi terpasang yang tidak ada di katalog tetap dapat dipilih agar pemilih tidak kosong;
  // server menolak versi di luar katalog saat penyimpanan.
  const noticeVersions = notices.some((row) => row.version === profile?.notice_version) || !profile
    ? notices
    : [...notices, { version: profile.notice_version, effective_date: '' }];

  return (
    <Shell kind="admin" title="Organisasi" subtitle="Profil kebijakan dan audit lingkup organisasi Anda.">
      <StateView
        routeId="admin-org"
        state={state}
        permissionDetail="Halaman ini hanya tersedia untuk admin organisasi."
      >
        <div className="flex flex-col gap-5">
          {state === 'success' && <SuccessBanner title="Profil tersimpan">Profil organisasi diperbarui.</SuccessBanner>}
          {state === 'validation' && <ValidationSummary items={['Nama organisasi tidak boleh kosong.', 'URL kebijakan privasi tidak boleh kosong.']} />}

          <Card>
            <CardHeader>
              <CardTitle>Profil organisasi</CardTitle>
              <CardDescription>
                Data ini tampil pada halaman survei dan dipakai saat responden meminta akses atau
                penghapusan data.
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
                          <SelectValue>{ORGANIZATION_TYPE_LABEL[form.organization_type]}</SelectValue>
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
                  <Field id="org-policy" label="URL kebijakan privasi" required error={fieldErrors.policy_url}>
                    {(aria) => (
                      <Input
                        {...aria}
                        value={form.policy_url}
                        onChange={(event) => setField('policy_url', event.target.value)}
                      />
                    )}
                  </Field>
                  <Field id="org-terms" label="URL ketentuan layanan" required error={fieldErrors.terms_url}>
                    {(aria) => (
                      <Input
                        {...aria}
                        value={form.terms_url}
                        onChange={(event) => setField('terms_url', event.target.value)}
                      />
                    )}
                  </Field>
                  <Field
                    id="org-retention"
                    label="Masa retensi (hari)"
                    hint="Kosongkan bila masih menunggu keputusan pengendali. Memperpendek masa simpan menghapus data yang lebih tua pada run retensi berikutnya dan meminta konfirmasi."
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
                  <Field id="org-contact" label="Kontak permintaan data" error={fieldErrors.data_request_contact}>
                    {(aria) => (
                      <Input
                        {...aria}
                        value={form.data_request_contact}
                        onChange={(event) => setField('data_request_contact', event.target.value)}
                      />
                    )}
                  </Field>
                  {noticeVersions.length > 0 && (
                    <Field
                      id="org-notice-version"
                      label="Versi pemberitahuan responden"
                      hint="Draf yang belum pernah dijawab mengikuti versi baru; versi yang sudah disetujui responden tidak berubah."
                      error={fieldErrors.notice_version}
                    >
                      {(aria) => (
                        <Select
                          value={form.notice_version}
                          onValueChange={(value) => setField('notice_version', value)}
                        >
                          <SelectTrigger {...aria} aria-label="Versi pemberitahuan responden" className="h-11 w-full">
                            <SelectValue>{`Versi ${form.notice_version}`}</SelectValue>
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
                  )}
                  <div className="md:col-span-2">
                    <Field
                      id="org-cross-border"
                      label="Transfer data lintas negara"
                      hint={form.cross_border_transfer === null ? 'Belum diputuskan. Pilih Ya atau Tidak saat keputusan sudah dibuat; menyimpan field lain tidak mengubah status ini.' : 'Pilih sesuai keputusan organisasi.'}
                      error={fieldErrors.cross_border_transfer}
                    >
                      {(aria) => (
                        <Select
                          value={form.cross_border_transfer === null ? 'undecided' : form.cross_border_transfer ? 'yes' : 'no'}
                          onValueChange={(value) => setField('cross_border_transfer', value === 'undecided' ? null : value === 'yes')}
                        >
                          <SelectTrigger {...aria} aria-label="Transfer data lintas negara" className="h-11 w-full">
                            <SelectValue>{form.cross_border_transfer === null ? 'Belum diputuskan' : form.cross_border_transfer ? 'Ya, ada transfer' : 'Tidak ada transfer'}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {(form.cross_border_transfer === null || profile?.cross_border_transfer === null) && (
                              <SelectItem value="undecided">Belum diputuskan</SelectItem>
                            )}
                            <SelectItem value="yes">Ya, ada transfer</SelectItem>
                            <SelectItem value="no">Tidak ada transfer</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </Field>
                  </div>
                </div>
              ) : (
                <p className="text-body-sm text-muted-foreground">Profil organisasi belum dimuat.</p>
              )}
              <div>
                <BusyButton onClick={onSave} loading={busy} disabled={!form || busy}>
                  Simpan profil
                </BusyButton>
              </div>
            </CardContent>
          </Card>

          {profile && (
            <OrgPrivacyNoticePanel
              profile={profile}
              notices={noticeVersions}
              reload={() => loadOrgWorkspace()}
            />
          )}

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

          <Card>
            <CardHeader>
              <CardTitle>Log audit organisasi</CardTitle>
              <CardDescription>
                Tindakan anggota, perubahan profil, dan aktivitas integrasi yang menyentuh data
                organisasi tercatat di sini sampai data retensi diberlakukan.
              </CardDescription>
              <CardAction>
                {/* Tautan unduhan biasa: cookie sesi ikut terkirim, server memeriksa org_admin dan lingkup. */}
                <a
                  href={orgAuditExportUrl()}
                  className="inline-flex min-h-[44px] items-center text-body-sm font-bold text-action underline underline-offset-4 hover:text-action-hover"
                >
                  Unduh CSV
                </a>
              </CardAction>
            </CardHeader>
            <CardContent>
              <DataTable
                columns={auditColumns(memberNames, memberEmails, setDetailAudit)}
                data={audit}
                cards
                caption="Log audit organisasi: waktu, aktor, tindakan, hasil, dan aksi"
                emptyMessage="Belum ada aktivitas organisasi."
                filterPlaceholder="Cari tindakan atau objek"
                filterText={(row) => `${row.action} ${row.object} ${row.actor} ${row.outcome} ${row.integration_actor ? 'integrasi layanan eksternal' : ''}`}
              />
            </CardContent>
          </Card>
          <AuditDetailSheet
            log={detailAudit}
            names={memberNames}
            emails={memberEmails}
            onClose={() => setDetailAudit(null)}
          />
        </div>
      </StateView>
    </Shell>
  );
}
