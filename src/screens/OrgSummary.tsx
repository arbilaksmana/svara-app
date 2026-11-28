'use client';

import { useEffect, useState } from 'react';
import { Shell } from '../components/Shell';
import { PlainLink } from '../components/ui';
import { Badge } from '../components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/card';
import { StateView } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { ROUTES } from '../lib/routes';
import { cancelOrgWorkspaceLoad, loadOrgWorkspace, useStore } from '../lib/store';
import { listOrgGuardianEvidence } from '../lib/api';
import { surveys } from '../lib/fixtures/surveys';
import { formatWIB } from '../lib/summary';
import { AuditActor } from './Admin';
import type { OrgAuditRow } from '../lib/types';

/** Satu angka ringkas dengan label bahasa awam; seluruh kartu bukan tautan karena angka bukan tujuan. */
function StatCard({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 pt-5">
        <p className="text-display font-bold tabular-nums text-ink">{value}</p>
        <p className="text-body-sm font-bold text-ink">{label}</p>
        <p className="text-caption text-ink-muted">{hint}</p>
      </CardContent>
    </Card>
  );
}

interface Task {
  id: string;
  text: string;
  to: string;
  action: string;
}

function TaskRow({ task, link }: { task: Task; link: (to: string) => string }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b border-n100 py-3 last:border-0">
      <span className="text-body-sm text-ink">{task.text}</span>
      <PlainLink to={link(task.to)} className="min-h-[44px] font-bold text-action">
        {task.action}
      </PlainLink>
    </li>
  );
}

/** Penjelasan satu kalimat per menu; bahasa awam karena pemakai bukan ahli perlindungan data. */
const MENU_GUIDE = [
  {
    to: ROUTES.adminOrg,
    label: 'Organisasi',
    text: 'Data organisasi, aturan penyimpanan jawaban, anggota, dan kode undangan untuk creator baru.',
  },
  {
    to: ROUTES.adminOrgEvidence,
    label: 'Bukti pendukung',
    text: 'Bukti persetujuan orang tua atau wali yang diunggah responden dan perlu Anda periksa.',
  },
  {
    to: ROUTES.creatorOrg,
    label: 'Daftar survei',
    text: 'Semua survei milik organisasi Anda: membuka hasil, membagikan tautan, dan mengatur survei.',
  },
] as const;

export function OrgSummaryPage() {
  const { state, link } = useScreenState('admin-org-summary');
  const { org, orgError, ready } = useStore();
  const [evidencePending, setEvidencePending] = useState<number | null>(null);

  useEffect(() => {
    void loadOrgWorkspace();
    return cancelOrgWorkspaceLoad;
  }, []);

  useEffect(() => {
    let cancelled = false;
    listOrgGuardianEvidence('self_attested')
      .then((rows) => {
        if (!cancelled) setEvidencePending(rows.length);
      })
      .catch(() => {
        if (!cancelled) setEvidencePending(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const profile = org?.profile ?? null;
  const members = org?.members ?? [];
  const invitations = org?.invitations ?? [];
  const audit = org?.audit ?? [];
  const memberNames = new Map(members.map((member) => [member.id, member.display_name]));

  const publishedCount = surveys.filter((survey) => survey.status === 'published').length;
  const draftCount = surveys.filter((survey) => survey.status === 'draft').length;
  const memberCount = members.filter((member) => member.status === 'active').length;
  const invitationCount = invitations.filter((invitation) => invitation.status === 'active').length;

  // Daftar tugas dibangun dari data nyata; setiap butir membawa tautan ke tempat penyelesaiannya.
  const tasks: Task[] = [];
  if (profile) {
    if (evidencePending !== null && evidencePending > 0) {
      tasks.push({
        id: 'evidence',
        text: `${evidencePending} bukti persetujuan wali menunggu pemeriksaan Anda.`,
        to: ROUTES.adminOrgEvidence,
        action: 'Periksa sekarang',
      });
    }
    if (!profile.privacy_text && !profile.privacy_file_name) {
      tasks.push({
        id: 'privacy',
        text: 'Dokumen kebijakan privasi belum dibuat; responden masih membaca kebijakan bawaan platform.',
        to: ROUTES.adminOrg,
        action: 'Buat dokumen',
      });
    }
    if (!profile.data_request_contact) {
      tasks.push({
        id: 'contact',
        text: 'Kontak permintaan data belum diisi; responden tidak tahu ke mana meminta akses atau penghapusan data.',
        to: ROUTES.adminOrg,
        action: 'Isi kontak',
      });
    }
    if (profile.retention_days === null) {
      tasks.push({
        id: 'retention',
        text: 'Masa retensi belum diatur; jawaban responden disimpan tanpa batas waktu.',
        to: ROUTES.adminOrg,
        action: 'Atur retensi',
      });
    }
    if (memberCount === 0) {
      tasks.push({
        id: 'members',
        text: 'Belum ada anggota creator yang aktif. Buat kode undangan agar creator bisa bergabung.',
        to: ROUTES.adminOrg,
        action: 'Buat undangan',
      });
    }
  }

  return (
    <Shell
      kind="admin"
      title="Ringkasan"
      subtitle="Keadaan organisasi Anda hari ini dan hal yang perlu ditindaklanjuti."
    >
      <StateView routeId="admin-org-summary" state={state} errorDetail={orgError ?? undefined}>
        {!ready || !org ? null : (
          <div className="flex flex-col gap-6">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Survei terbit"
                value={publishedCount}
                hint={draftCount > 0 ? `${draftCount} draf belum diterbitkan` : 'Tidak ada draf tersisa'}
              />
              <StatCard
                label="Anggota creator aktif"
                value={memberCount}
                hint="Creator yang dapat membuat survei organisasi"
              />
              <StatCard
                label="Undangan berlaku"
                value={invitationCount}
                hint="Kode undangan yang masih dapat dipakai"
              />
              <StatCard
                label="Bukti menunggu tinjauan"
                value={evidencePending ?? 0}
                hint="Persetujuan wali yang perlu diperiksa"
              />
            </div>

            <Card>
              <CardHeader>
                <CardTitle>Perlu tindakan</CardTitle>
                <CardDescription>
                  Hal yang sebaiknya diselesaikan agar data responden terkelola dengan benar.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {tasks.length === 0 ? (
                  <p className="text-body-sm text-ink-muted">
                    Tidak ada yang perlu ditindaklanjuti. Semua pengaturan penting sudah lengkap.
                  </p>
                ) : (
                  <ul className="flex flex-col">
                    {tasks.map((task) => (
                      <TaskRow key={task.id} task={task} link={link} />
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Panduan menu</CardTitle>
                <CardDescription>Apa yang dapat Anda kerjakan di setiap menu.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col">
                  {MENU_GUIDE.map((item) => (
                    <li key={item.to} className="border-b border-n100 py-3 last:border-0">
                      <PlainLink to={link(item.to)} className="min-h-[44px] font-bold text-action">
                        {item.label}
                      </PlainLink>
                      <p className="mt-1 text-body-sm text-ink-muted">{item.text}</p>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Aktivitas terakhir</CardTitle>
                <CardDescription>
                  Lima kejadian terbaru di organisasi Anda. Daftar lengkap ada di menu Organisasi.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {audit.length === 0 ? (
                  <p className="text-body-sm text-ink-muted">Belum ada aktivitas tercatat.</p>
                ) : (
                  <ul className="flex flex-col">
                    {audit.slice(0, 5).map((row: OrgAuditRow) => (
                      <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-n100 py-3 last:border-0">
                        <div className="min-w-0">
                          <p className="text-body-sm text-ink">
                            {row.action} — {row.object}
                          </p>
                          <p className="text-caption text-ink-muted">
                            <AuditActor actor={row.actor} names={memberNames} /> · {formatWIB(row.at)}
                          </p>
                        </div>
                        <Badge variant={row.outcome === 'berhasil' ? 'success' : 'danger'}>{row.outcome}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </StateView>
    </Shell>
  );
}
