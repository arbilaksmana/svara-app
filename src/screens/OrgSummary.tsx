'use client';

import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { Shell } from '../components/Shell';
import { ActionLink, ErrorState, LoadingState } from '../components/ui';
import { BusyButton } from '../components/BusyButton';
import { Badge } from '../components/ui/badge';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/card';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui/tabs';
import { StateView } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { allowNavigation, useNavigationGuard } from '../lib/navigation-guard';
import { ROUTES } from '../lib/routes';
import { cancelOrgWorkspaceLoad, loadOrgWorkspace, useStore } from '../lib/store';
import { orgStats, type ChartRange, type OrgStats } from '../lib/api';
import { formatWIB } from '../lib/summary';
import { withIconClass } from '../components/rune-icon';
import { PerSurveyBarChart, RANGE_OPTIONS, ResponsesAreaChart } from '../components/stats-charts';
import { ChartBar } from 'runeicons-react/icons/ChartBar';
import { ChartLine } from 'runeicons-react/icons/ChartLine';
import { Users } from 'runeicons-react/icons/Users';
import { Clock } from 'runeicons-react/icons/Clock';
import { ChevronRight } from 'runeicons-react/icons/ChevronRight';
import { AuditActor } from './Admin';
import type { OrgAuditRow } from '../lib/types';

const SurveysIcon = withIconClass(ChartBar);
const ResponsesIcon = withIconClass(ChartLine);
const MembersIcon = withIconClass(Users);
const PendingIcon = withIconClass(Clock);
const ChevronRightIcon = withIconClass(ChevronRight);

/** Kartu KPI: label, angka besar, dan ikon penanda — pola yang sama dengan ringkasan super admin. */
function StatCard({
  label,
  value,
  icon,
}: {
  label: string;
  value: number;
  icon: ReactNode;
}) {
  return (
    <Card className="@container/card">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
          {value}
        </CardTitle>
        <CardAction>
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground"
          >
            {icon}
          </span>
        </CardAction>
      </CardHeader>
    </Card>
  );
}

/** Tautan baris penuh untuk daftar tugas: guard navigasi sama dengan PlainLink, tetapi tanpa underline agar baris terbaca sebagai satu kesatuan. */
function TaskRowLink({ to, children }: { to: string; children: ReactNode }) {
  const guard = useNavigationGuard();
  return (
    <Link
      href={to}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        if (!allowNavigation(event, guard)) event.preventDefault();
      }}
      className="flex min-h-[44px] items-center justify-between gap-2 rounded-sm py-2 text-body-sm text-ink hover:text-action focus-visible:outline-2 focus-visible:outline-action"
    >
      {children}
    </Link>
  );
}

interface Task {
  id: string;
  text: string;
  to: string;
}

export function OrgSummaryPage() {
  const { state, link } = useScreenState('admin-org-summary');
  const { org, orgError, ready } = useStore();
  const [range, setRange] = useState<ChartRange>('30d');
  const [stats, setStats] = useState<OrgStats | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);

  useEffect(() => {
    void loadOrgWorkspace();
    return cancelOrgWorkspaceLoad;
  }, []);

  useEffect(() => {
    let cancelled = false;
    orgStats(range)
      .then((data) => {
        if (!cancelled) {
          setStats(data);
          setStatsError(null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setStatsError(error instanceof Error ? error.message : 'Statistik organisasi gagal dimuat.');
      });
    return () => {
      cancelled = true;
    };
  }, [range]);

  const failure = stats ? null : (statsError ?? orgError);
  const retry = () => {
    void (async () => {
      await loadOrgWorkspace();
      try {
        setStats(await orgStats(range));
        setStatsError(null);
      } catch (error) {
        setStatsError(error instanceof Error ? error.message : 'Statistik organisasi gagal dimuat.');
      }
    })();
  };

  const profile = org?.profile ?? null;
  const members = org?.members ?? [];
  const audit = org?.audit ?? [];
  const memberNames = new Map(members.map((member) => [member.id, member.display_name]));
  const activeCreators = members.filter((member) => member.status === 'active' && member.role === 'creator').length;

  // Daftar tugas dibangun dari data nyata; setiap butir membawa tautan ke tempat penyelesaiannya.
  const tasks: Task[] = [];
  if (profile && stats) {
    if (stats.evidencePending > 0) {
      tasks.push({
        id: 'evidence',
        text: `${stats.evidencePending} bukti persetujuan wali menunggu diperiksa`,
        to: ROUTES.adminOrgEvidence,
      });
    }
    if (!profile.privacy_text && !profile.privacy_file_name) {
      tasks.push({
        id: 'privacy',
        text: 'Dokumen kebijakan privasi belum dibuat',
        to: ROUTES.adminOrg,
      });
    }
    if (!profile.data_request_contact) {
      tasks.push({
        id: 'contact',
        text: 'Kontak permintaan data belum diisi',
        to: ROUTES.adminOrg,
      });
    }
    if (profile.retention_days === null) {
      tasks.push({
        id: 'retention',
        text: 'Masa retensi belum diatur',
        to: ROUTES.adminOrg,
      });
    }
    if (activeCreators === 0) {
      tasks.push({
        id: 'members',
        text: 'Belum ada anggota creator yang aktif',
        to: ROUTES.adminOrg,
      });
    }
  }

  return (
    <Shell
      kind="admin"
      title="Ringkasan organisasi"
      subtitle="Pantau survei, respons, dan hal yang perlu ditindaklanjuti di organisasi Anda."
    >
      {failure ? (
        <ErrorState
          title="Ringkasan organisasi gagal dimuat"
          detail={`${failure} Tidak ada angka yang ditampilkan sampai data berhasil dimuat.`}
          action={
            <BusyButton variant="secondary" onClick={retry}>
              Coba lagi
            </BusyButton>
          }
        />
      ) : !ready || !org || !stats ? (
        <LoadingState label="Memuat ringkasan organisasi…" />
      ) : (
        <StateView routeId="admin-org-summary" state={state} errorDetail={orgError ?? undefined}>
          <div className="flex flex-col gap-5">
            <section
              aria-label="Metrik utama"
              className="grid grid-cols-1 gap-4 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs @xl/main:grid-cols-2 @5xl/main:grid-cols-4"
            >
              <StatCard label="Survei organisasi" value={stats.surveys} icon={<SurveysIcon aria-hidden="true" className="size-4" />} />
              <StatCard label="Total respons final" value={stats.responses} icon={<ResponsesIcon aria-hidden="true" className="size-4" />} />
              <StatCard label="Anggota aktif" value={stats.members} icon={<MembersIcon aria-hidden="true" className="size-4" />} />
              <StatCard label="Bukti menunggu tinjauan" value={stats.evidencePending} icon={<PendingIcon aria-hidden="true" className="size-4" />} />
            </section>

            <div className="grid gap-4 xl:grid-cols-5">
              <Tabs
                value={range}
                onValueChange={(value) => setRange(value as ChartRange)}
                asChild
              >
                <Card className="xl:col-span-3">
                  <CardHeader>
                    <CardTitle>Tren respons</CardTitle>
                    <CardDescription>
                      Agregat respons final survei organisasi; periode tanpa data bernilai nol.
                    </CardDescription>
                    <CardAction>
                      <TabsList aria-label="Rentang waktu grafik tren respons">
                        {RANGE_OPTIONS.map((option) => (
                          <TabsTrigger key={option.value} value={option.value}>
                            {option.short}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                    </CardAction>
                  </CardHeader>
                  <CardContent className="px-2 sm:px-6">
                    {RANGE_OPTIONS.map((option) => (
                      <TabsContent key={option.value} value={option.value}>
                        <ResponsesAreaChart chart={stats.chart} range={option.value} />
                      </TabsContent>
                    ))}
                  </CardContent>
                </Card>
              </Tabs>
              <div className="flex flex-col gap-4 xl:col-span-2">
                <Card className="flex-1">
                  <CardHeader>
                    <CardTitle>Respons per survei</CardTitle>
                    <CardDescription>
                      Total respons final tiap survei organisasi.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <PerSurveyBarChart rows={stats.perSurvey.map((survey) => ({ name: survey.title, responses: survey.responses }))} />
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle>Perlu tindakan</CardTitle>
                    <CardDescription>
                      Pengaturan yang belum lengkap; pilih satu untuk menyelesaikannya.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {tasks.length === 0 ? (
                      <p className="text-body-sm text-muted-foreground">
                        Tidak ada yang perlu ditindaklanjuti. Semua pengaturan penting sudah lengkap.
                      </p>
                    ) : (
                      <ul className="flex flex-col">
                        {tasks.map((task) => (
                          <li key={task.id} className="border-b border-n100 last:border-0">
                            <TaskRowLink to={link(task.to)}>
                              <span>{task.text}</span>
                              <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                            </TaskRowLink>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>

            <Card>
              <CardHeader>
                <CardTitle>Aktivitas terakhir</CardTitle>
                <CardDescription>
                  Lima kejadian terbaru di organisasi Anda. Daftar lengkap ada di menu Organisasi.
                </CardDescription>
                <CardAction>
                  <ActionLink to={ROUTES.adminOrg}>Lihat log audit</ActionLink>
                </CardAction>
              </CardHeader>
              <CardContent>
                {audit.length === 0 ? (
                  <p className="text-body-sm text-muted-foreground">Belum ada aktivitas tercatat.</p>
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
        </StateView>
      )}
    </Shell>
  );
}
