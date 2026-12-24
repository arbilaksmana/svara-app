"use client";

import { useEffect, useState } from "react";
import { Shell } from "../../components/Shell";
import { StateView } from "../../components/StateView";
import {
  RANGE_OPTIONS,
  ResponsesAreaChart,
  ResponsesPerSurveyChart,
} from "../../components/stats-charts";
import { useScreenState } from "../../lib/state";
import { formatCount, formatWIBDate, formatWIBTime } from "../../lib/summary";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { DataTable } from "../../components/data-table";
import { ChartBar } from "runeicons-react/icons/ChartBar";
import { ChartLine } from "runeicons-react/icons/ChartLine";
import { Clock } from "runeicons-react/icons/Clock";
import { withIconClass } from "../../components/rune-icon";
import { cancelAdminStatsLoad, loadAdminStats, loadBootstrap, useStore } from "../../lib/store";
import type { AdminStats, ChartRange } from "../../lib/api";
import { AccountsIcon, BusyButton, LoadingState, ErrorState, StatCard } from "./admin-ui";
import { eventTypeLabel, integrationTargetLabel, EventStatusBadge } from "./integration-events";

const SurveysIcon = withIconClass(ChartBar);
const ResponsesIcon = withIconClass(ChartLine);
const PendingIcon = withIconClass(Clock);

export function AdminSummaryPage() {
  const { state } = useScreenState("admin-summary");
  const { stats, statsError, error } = useStore();
  const [range, setRange] = useState<ChartRange>("30d");
  useEffect(() => {
    void loadAdminStats(range);
    return cancelAdminStatsLoad;
  }, [range]);

  const failure = stats ? null : (statsError ?? error);
  const retry = () => {
    void (async () => {
      if (error) await loadBootstrap();
      await loadAdminStats(range);
    })();
  };

  return (
    <Shell
      kind="admin"
      title="Ringkasan operasional"
      subtitle="Pantau jumlah survei, respons, dan akun tanpa membuka jawaban individual."
    >
      {failure ? (
        <ErrorState
          title="Ringkasan operasional gagal dimuat"
          detail={`${failure} Tidak ada angka yang ditampilkan sampai data berhasil dimuat.`}
          action={
            <BusyButton variant="secondary" onClick={retry}>
              Coba lagi
            </BusyButton>
          }
        />
      ) : !stats ? (
        <LoadingState label="Memuat ringkasan operasional…" />
      ) : (
        <StateView
          routeId="admin-summary"
          state={state}
          emptyTitle="Belum ada survei"
          emptyDetail="Metrik akan muncul setelah survei dibuat dan menerima respons."
          permissionDetail="Akses ringkasan memerlukan peran super admin."
        >
          <div className="flex flex-col gap-5">
            <section
              aria-label="Metrik utama"
              className="grid grid-cols-1 gap-4 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs @xl/main:grid-cols-2 @5xl/main:grid-cols-4"
            >
              <StatCard label="Jumlah survei" value={stats.surveys} icon={<SurveysIcon aria-hidden="true" className="size-4" />} />
              <StatCard label="Total respons final" value={stats.responses} icon={<ResponsesIcon aria-hidden="true" className="size-4" />} />
              <StatCard label="Akun pengelola" value={stats.accounts} icon={<AccountsIcon aria-hidden="true" className="size-4" />} />
              <StatCard label="Permintaan menunggu" value={stats.pendingRequests} icon={<PendingIcon aria-hidden="true" className="size-4" />} />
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
                      Agregat respons final; periode tanpa data bernilai nol.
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
                <Card className="h-full gap-3">
                  <CardHeader>
                    <CardTitle>Log event integrasi</CardTitle>
                    <CardDescription>
                      Pengiriman terbaru ke layanan terhubung.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col">
                    {stats.recentEvents.length === 0 ? (
                      <p className="text-body-sm text-muted-foreground">
                        Belum ada event integrasi.
                      </p>
                    ) : (
                      <ul className="flex flex-1 flex-col divide-y divide-border">
                        {stats.recentEvents.map((event) => (
                          <li
                            key={event.id}
                            className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                          >
                            <div className="min-w-0">
                              <p className="wrap-anywhere text-body-sm font-bold text-foreground">
                                {eventTypeLabel(event.type)}
                              </p>
                              <p className="mt-0.5 text-caption text-muted-foreground">
                                {integrationTargetLabel(event.target)} ·{" "}
                                {formatWIBDate(event.at)} {formatWIBTime(event.at)}
                              </p>
                            </div>
                            <EventStatusBadge status={event.status} />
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
                <CardTitle>Respons per survei</CardTitle>
                <CardDescription>Total respons final tiap survei, terbanyak di atas.</CardDescription>
              </CardHeader>
              <CardContent>
                <ResponsesPerSurveyChart
                  rows={stats.perSurvey.map((survey) => ({ name: survey.title, responses: survey.responses }))}
                />
              </CardContent>
            </Card>

            <Tabs defaultValue="creators" asChild>
              <Card>
                <CardHeader>
                  <CardTitle>Metrik detail</CardTitle>
                  <CardDescription>
                    Jumlah per pembuat survei dan per survei, tanpa jawaban individual.
                  </CardDescription>
                  <CardAction>
                    <TabsList aria-label="Tabel metrik">
                      <TabsTrigger value="creators">Per pembuat survei</TabsTrigger>
                      <TabsTrigger value="surveys">Per survei</TabsTrigger>
                    </TabsList>
                  </CardAction>
                </CardHeader>
                <CardContent>
                  <TabsContent value="creators">
                    <DataTable
                      cards
                      columns={creatorColumns}
                      data={stats.perCreator}
                      caption="Jumlah survei dan respons per pembuat survei"
                      emptyMessage="Belum ada pembuat survei."
                    />
                  </TabsContent>
                  <TabsContent value="surveys">
                    <DataTable
                      cards
                      columns={surveyColumns}
                      data={stats.perSurvey}
                      caption="Jumlah versi dan respons per survei"
                      emptyMessage="Belum ada survei."
                    />
                  </TabsContent>
                </CardContent>
              </Card>
            </Tabs>
          </div>
        </StateView>
      )}
    </Shell>
  );
}

type CreatorRow = AdminStats["perCreator"][number];

type SurveyRow = AdminStats["perSurvey"][number];

const creatorColumns: ColumnDef<CreatorRow>[] = [
  {
    accessorKey: "display_name",
    header: "Pembuat survei",
    meta: { card: "bare", className: "@2xl/data-table:min-w-40 whitespace-normal wrap-anywhere" },
    cell: ({ row }) => (
      <>
        {row.original.display_name}
        {row.original.email ? (
          <span className="mt-1 block break-all text-annotation text-muted-foreground">
            {row.original.email}
          </span>
        ) : null}
      </>
    ),
  },
  { accessorKey: "surveys", header: "Survei", cell: ({ row }) => formatCount(row.original.surveys) },
  { accessorKey: "responses", header: "Respons", cell: ({ row }) => formatCount(row.original.responses) },
];

const surveyColumns: ColumnDef<SurveyRow>[] = [
  { accessorKey: "title", header: "Survei", meta: { card: "bare", className: "@2xl/data-table:min-w-40 whitespace-normal wrap-anywhere" } },
  { accessorKey: "owner", header: "Pemilik", meta: { className: "@2xl/data-table:min-w-40 whitespace-normal wrap-anywhere" } },
  { accessorKey: "versions", header: "Versi", cell: ({ row }) => formatCount(row.original.versions) },
  { accessorKey: "responses", header: "Respons", cell: ({ row }) => formatCount(row.original.responses) },
];
