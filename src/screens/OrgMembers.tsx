'use client';

import { useEffect, useRef, useState } from 'react';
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
import { DataTable } from '../components/data-table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { focusIsLost } from '../components/ui/return-focus';
import { Skeleton } from '../components/ui/skeleton';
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
  demoteOrgMember,
  inviteOrgMember,
  promoteOrgMember,
  removeOrgMember,
  revokeOrgInvitation,
  setOrgMemberStatus,
} from '../lib/api';
import {
  ACCOUNT_STATUS_LABEL,
  INVITATION_STATUS_LABEL,
  INVITATION_STATUS_TONE,
  ROLE_LABEL,
} from '../lib/labels';
import { cancelOrgWorkspaceLoad, loadOrgWorkspace, useStore } from '../lib/store';
import { formatWIB } from '../lib/summary';
import { cn } from '../lib/utils';
import type { ColumnDef } from '@tanstack/react-table';
import type { OrgInvitation, OrgMember } from '../lib/types';

const SuspendedMemberIcon = withIconClass(UserMinus);
const ActivatedMemberIcon = withIconClass(UserPlus);
const PromoteMemberIcon = withIconClass(ShieldCheck);
const DemoteMemberIcon = withIconClass(ShieldX);
const RemoveMemberIcon = withIconClass(LogOut);
const CopyIcon = withIconClass(Copy);
const CheckIcon = withIconClass(Check);
const XIcon = withIconClass(X);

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
      meta: { card: 'bare' },
      cell: ({ row }) => (
        <div className="min-w-0 whitespace-normal">
          <p className="flex items-center gap-2 font-bold text-foreground">
            <span className="wrap-anywhere">{row.original.display_name}</span>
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
    { accessorKey: 'email', header: 'Email', meta: { className: 'whitespace-normal wrap-anywhere' } },
    {
      id: 'role',
      header: 'Peran',
      enableSorting: false,
      cell: ({ row }) => ROLE_LABEL[row.original.role],
    },
    {
      id: 'status',
      header: 'Status',
      meta: { card: 'bare' },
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
      header: 'Aksi',
      enableSorting: false,
      enableHiding: false,
      meta: { card: 'actions' },
      cell: ({ row }) => {
        const member = row.original;
        const notSelf = member.id !== currentAccountId;
        // PATCH /org/members hanya menerima creator; status org_admin tidak dapat diubah dari sini.
        const statusManageable = member.role === 'creator' && notSelf;
        const removable = ['creator', 'org_admin'].includes(member.role) && notSelf;
        const rowBusy = busyId === member.id || promoteBusyId === member.id || demoteBusyId === member.id || removeBusyId === member.id;
        return (
          <div className="flex gap-1 @2xl/data-table:justify-end">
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
            {member.role === 'org_admin' && notSelf ? (
              <BusyButton
                variant="ghost"
                size="icon"
                className="text-amber-700 hover:bg-amber-50 hover:text-amber-800"
                aria-label={`Turunkan ${member.display_name} menjadi pembuat survei`}
                title={`Turunkan ${member.display_name} menjadi pembuat survei`}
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
              disabled={!statusManageable || rowBusy}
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
              disabled={!removable || rowBusy}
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
      meta: { card: 'bare' },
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
      meta: { card: 'bare' },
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
      header: 'Aksi',
      enableSorting: false,
      enableHiding: false,
      meta: { card: 'actions' },
      cell: ({ row }) =>
        row.original.status === 'active' ? (
          <div className="flex @2xl/data-table:justify-end">
            <BusyButton
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={busy}
              onClick={() => askRevoke(row.original)}
            >
              Cabut
            </BusyButton>
          </div>
        ) : (
          <span className="block text-caption text-muted-foreground @2xl/data-table:text-end">Tidak ada aksi</span>
        ),
    },
  ];
}

/** Manajemen anggota + undangan organisasi: satu sumber kebenaran untuk peran, status, dan keanggotaan. */
export function AdminOrgMembersPage() {
  const notify = useToast();
  const { state } = useScreenState('admin-org-members');
  const { org, orgError, session } = useStore();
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
  const [freshInvitation, setFreshInvitation] = useState<OrgInvitation | null>(null);
  const inviteButtonRef = useRef<HTMLButtonElement>(null);
  const freshCodeRef = useRef<HTMLDivElement>(null);
  const inviteAsked = useRef(false);

  // Tombol buat kode nonaktif selama menunggu server, jadi fokusnya hilang: pindahkan ke kode barunya,
  // atau kembali ke tombol bila gagal.
  useEffect(() => {
    if (freshInvitation) freshCodeRef.current?.focus();
  }, [freshInvitation]);
  useEffect(() => {
    if (!invitationBusy && inviteAsked.current) {
      inviteAsked.current = false;
      if (focusIsLost()) inviteButtonRef.current?.focus();
    }
  }, [invitationBusy]);

  useEffect(() => {
    // Muat sekali saat halaman dibuka; aksi pengguna memuat ulang secara eksplisit.
    void loadOrgWorkspace();
    return cancelOrgWorkspaceLoad;
  }, []);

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
        notify(`${updated.display_name} kini menjadi pembuat survei.`);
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
    inviteAsked.current = true;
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

  // Galat, memuat, dan data saling eksklusif: kegagalan tidak boleh tampil sebagai daftar anggota kosong.
  if (orgError || !org) {
    return (
      <Shell kind="admin" title="Anggota" subtitle="Kelola anggota, peran, dan undangan organisasi Anda.">
        {orgError ? (
          <Alert variant="destructive" className="flex flex-col items-start gap-3">
            <AlertTitle>Data organisasi gagal dimuat</AlertTitle>
            <AlertDescription className="text-body-sm">
              <p>
                {orgError} Anggota dan undangan tidak ditampilkan sampai data berhasil dimuat.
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
  const { members, invitations, invitationTtlDays } = org;

  return (
    <Shell kind="admin" title="Anggota" subtitle="Kelola anggota, peran, dan undangan organisasi Anda.">
      <StateView
        routeId="admin-org-members"
        state={state}
        permissionDetail="Halaman ini hanya tersedia untuk admin organisasi."
      >
        <div className="flex flex-col gap-5">
          {state === 'success' && <SuccessBanner title="Perubahan tersimpan">Data anggota organisasi diperbarui.</SuccessBanner>}
          {state === 'validation' && <ValidationSummary items={['Pilih anggota yang ingin diubah.']} />}

          <Card>
            <CardHeader>
              <CardTitle>Anggota</CardTitle>
              <CardDescription>
                Angkat pembuat survei aktif menjadi admin organisasi, turunkan admin lain menjadi pembuat
                survei, atau keluarkan anggota dari organisasi. Status akun pembuat survei dapat
                dinonaktifkan dan diaktifkan kembali.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DataTable
                cards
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

          <Card>
            <CardHeader>
              <CardTitle>Undangan pembuat survei</CardTitle>
              <CardDescription>
                Kode undangan dipakai sekali saat pendaftaran dan menautkan akun baru ke organisasi
                ini. Setiap kode berlaku {invitationTtlDays} hari dan dapat dicabut sebelum dipakai.
              </CardDescription>
              <CardAction>
                <BusyButton
                  ref={inviteButtonRef}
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
                <div
                  ref={freshCodeRef}
                  tabIndex={-1}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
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
                    onClick={() => {
                      setFreshInvitation(null);
                      inviteButtonRef.current?.focus();
                    }}
                  >
                    <XIcon className="size-4" />
                  </BusyButton>
                </div>
              )}
              <DataTable
                cards
                columns={invitationColumns((code) => void copyCode(code), setRevokeTarget, invitationBusy)}
                data={invitations}
                caption="Kode undangan pembuat survei: status, masa berlaku, dan aksi"
                emptyMessage="Belum ada kode undangan."
                filterPlaceholder="Cari kode undangan"
                filterText={(row) => `${row.code} ${INVITATION_STATUS_LABEL[row.status]}`}
              />
            </CardContent>
          </Card>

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
                  permintaan data. Mereka tidak lagi dapat membuat survei baru, tetapi
                  survei yang sudah mereka buat tetap dapat mereka kelola. Admin organisasi lain dapat
                  menurunkan atau mengeluarkan mereka bila diperlukan.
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
                  {demoteTarget ? `Turunkan ${demoteTarget.display_name} menjadi pembuat survei?` : ''}
                </DialogTitle>
                <DialogDescription>
                  Mereka kehilangan akses admin organisasi pada permintaan berikutnya, tetapi tetap
                  menjadi anggota organisasi dan dapat membuat serta mengelola survei.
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
                  Turunkan menjadi pembuat survei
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
                        ? 'Mereka juga diturunkan menjadi pembuat survei karena admin organisasi harus terikat organisasi. '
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
        </div>
      </StateView>
    </Shell>
  );
}