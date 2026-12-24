'use client';

import { useEffect, useState } from 'react';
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
import { ROUTES } from '../lib/routes';
import {
  cancelOrgStatsLoad,
  cancelOrgWorkspaceLoad,
  loadOrgStats,
  loadOrgWorkspace,
  useStore,
} from '../lib/store';
import type { ChartRange } from '../lib/api';
import { formatWIB } from '../lib/summary';
import { withIconClass } from '../components/rune-icon';
import { RANGE_OPTIONS, ResponsesAreaChart, ResponsesPerSurveyChart } from '../components/stats-charts';
import { ChartBar } from 'runeicons-react/icons/ChartBar';
import { ChartLine } from 'runeicons-react/icons/ChartLine';
import { Users } from 'runeicons-react/icons/Users';
import { Clock } from 'runeicons-react/icons/Clock';
import { StatCard } from './admin/admin-ui';
import { AuditActor } from './AuditDetail';

const SurveysIcon = withIconClass(ChartBar);
const ResponsesIcon = withIconClass(ChartLine);
const MembersIcon = withIconClass(Users);
const PendingIcon = withIconClass(Clock);

/** Aktivitas terakhir di kartu ringkasan; daftar lengkap tetap di halaman Pengaturan. */
const RECENT_ACTIVITY = 5;

/**
 * Ringkasan lingkup organisasi sesi: agregat survei, respons, anggota, dan bukti wali yang
 * menunggu tinjauan, plus tren respons per rentang. Angka berasal dari `/org/stats` (server
 * memfilter `organization_id` sesi) dan buku kerja organisasi untuk aktivitas terakhir.
 */
export function OrgSummaryPage() {
  const { state } = useScreenState('admin-org-summary');
  const { org, orgError, ready, orgStats: stats, orgStatsError: statsError } = useStore();
  const [range, setRange] = useState<ChartRange>('30d');

  useEffect(() => {
    void loadOrgWorkspace();
    return cancelOrgWorkspaceLoad;
  }, []);

  useEffect(() => {
    void loadOrgStats(range);
    return cancelOrgStatsLoad;
  }, [range]);

  // Galat statistik atau galat buku kerja sama-sama menggagalkan angka: tampilkan satu pesan
  // dengan "Coba lagi" alih-alih KPI kosong atau nol palsu.
  const failure = stats ? null : (statsError ?? orgError);
  const retry = () => {
    void (async () => {
      await Promise.all([loadOrgWorkspace(), loadOrgStats(range)]);
    })();
  };

  const members = org?.members ?? [];
  const audit = org?.audit ?? [];
  const memberNames = new Map(members.map((member) => [member.id, member.display_name]));
  const memberEmails = new Map(members.map((member) => [member.id, member.email]));
  const perSurveyRows = stats?.perSurvey.map((survey) => ({ name: survey.title, responses: survey.responses })) ?? [];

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
        <StateView
          routeId="admin-org-summary"
          state={state}
          emptyTitle="Belum ada survei"
          emptyDetail="Angka akan muncul setelah organisasi membuat survei dan menerima respons."
          permissionDetail="Halaman ini hanya tersedia untuk admin organisasi."
        >
          <div className="flex flex-col gap-5">
            <section
              aria-label="Metrik utama"
              className="grid grid-cols-1 gap-4 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs @xl/main:grid-cols-2 @5xl/main:grid-cols-4"
            >
              <StatCard
                label="Survei organisasi"
                value={stats.surveys}
                to={ROUTES.creatorOrg}
                icon={<SurveysIcon aria-hidden="true" className="size-4" />}
              />
              <StatCard
                label="Total respons final"
                value={stats.responses}
                icon={<ResponsesIcon aria-hidden="true" className="size-4" />}
              />
              <StatCard
                label="Anggota aktif"
                value={stats.members}
                to={ROUTES.adminOrgMembers}
                icon={<MembersIcon aria-hidden="true" className="size-4" />}
              />
              <StatCard
                label="Bukti menunggu tinjauan"
                value={stats.evidencePending}
                to={ROUTES.adminOrgEvidence}
                icon={<PendingIcon aria-hidden="true" className="size-4" />}
              />
            </section>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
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
                  <CardContent className="flex flex-1 flex-col px-2 sm:px-6">
                    {RANGE_OPTIONS.map((option) => (
                      <TabsContent
                        key={option.value}
                        value={option.value}
                        className="flex flex-1 flex-col"
                      >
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
                  <CardContent className="flex flex-1 flex-col">
                    {perSurveyRows.length === 0 ? (
                      <p className="text-caption text-muted-foreground">
                        Belum ada survei untuk ditampilkan.
                      </p>
                    ) : (
                      <ResponsesPerSurveyChart rows={perSurveyRows} />
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>

            <Card>
              <CardHeader>
                <CardTitle>Aktivitas terakhir</CardTitle>
                <CardDescription>
                  Lima kejadian terbaru di organisasi Anda. Daftar lengkap ada di halaman Organisasi.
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
                    {audit.slice(0, RECENT_ACTIVITY).map((row) => (
                      <li
                        key={row.id}
                        className="flex flex-wrap items-baseline justify-between gap-2 border-b border-n100 py-3 last:border-0"
                      >
                        <div className="min-w-0">
                          <p className="wrap-anywhere text-body-sm text-ink">
                            {row.action} — {row.object}
                          </p>
                          <p className="text-caption text-ink-muted">
                            <AuditActor actor={row.actor} names={memberNames} emails={memberEmails} integration={row.integration_actor} /> · {formatWIB(row.at)}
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
