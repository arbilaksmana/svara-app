"use client";

import { useEffect, useMemo, useState } from "react";
import { Shell } from "../../components/Shell";
import { Code } from "../../components/ui";
import { StateView, SuccessBanner } from "../../components/StateView";
import { useScreenState } from "../../lib/state";
import { cn } from "../../lib/utils";
import { ROUTES } from "../../lib/routes";
import { formatCount, formatWIBDate, formatWIBTime } from "../../lib/summary";
import { useToast } from "../../components/Toast";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Button as DashButton } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../components/ui/sheet";
import { DataTable } from "../../components/data-table";
import { replayEvent, type AdminData } from "../../lib/store";
import {
  fetchIntegrationEvents,
  fetchIntegrationTokens,
  integrationEventFromApiError,
  revokeIntegrationToken,
  deleteIntegrationToken,
} from "../../lib/api";
import type { EventStatus, IntegrationEvent, IntegrationTokenCredential } from "../../lib/types";
import {
  PlusIcon,
  BusyButton,
  ErrorState,
  AdminDataGate,
  PagedCards,
  ProfileField,
} from "./admin-ui";
import {
  eventTypeLabel,
  integrationTargetLabel,
  eventDeliveryLabel,
  eventDescription,
  EVENT_STATUS_LABEL,
  EventStatusBadge,
} from "./integration-events";
import {
  INTEGRATION_TOKEN_STATUS_LABEL,
  type IssuedIntegrationToken,
  IntegrationTokenStatusBadge,
  integrationTokenExpiryText,
  integrationTokenColumns,
  IssueIntegrationTokenDialog,
  IssuedIntegrationTokenDialog,
  RevokeIntegrationTokenDialog,
  DeleteIntegrationTokenDialog,
} from "./integration-tokens";

const EVENT_FILTERS = [
  { value: "all", label: "Semua status" },
  { value: "delivered", label: "Terkirim" },
  { value: "pending", label: "Menunggu" },
  { value: "failed", label: "Gagal" },
] as const;

type EventFilter = (typeof EVENT_FILTERS)[number]["value"];

/** Pemilih status event ala Select shadcn; dipakai di toolbar tabel dan baris kontrol mobile. */
function EventStatusSelect({
  status,
  counts,
  total,
  onStatus,
  className,
}: {
  status: EventFilter;
  counts: Record<EventStatus, number>;
  total: number;
  onStatus: (value: EventFilter) => void;
  className?: string;
}) {
  return (
    <Select
      value={status}
      onValueChange={(value) => onStatus(value as EventFilter)}
    >
      <SelectTrigger
        aria-label="Saring event menurut status"
        className={cn("h-11", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {EVENT_FILTERS.map((filter) => {
          const count = filter.value === "all" ? total : counts[filter.value];
          return (
            <SelectItem key={filter.value} value={filter.value}>
              {`${filter.label} (${formatCount(count)})`}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

/** Kolom event integrasi; aksi ulang dinonaktifkan saat muat atau saat event itu sendiri sedang diulang. */
function prettyPayload(raw: string | null | undefined): string {
  if (!raw) return "—";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function integrationColumns({
  busyEvent,
  replayed,
  locked,
  onReplay,
  onDetail,
}: {
  busyEvent: string | null;
  replayed: string | null;
  locked: boolean;
  onReplay: (event: IntegrationEvent) => void;
  onDetail: (event: IntegrationEvent) => void;
}): ColumnDef<IntegrationEvent>[] {
  return [
    {
      // IDevent hanya dipakai sebagai kata kunci pencarian dan label tombol, bukan isi sel.
      accessorKey: "type",
      header: "Kejadian",
      cell: ({ row }) => (
        <div className="flex flex-col gap-1">
          <span className="font-bold text-foreground">{eventTypeLabel(row.original.type)}</span>
          <span className="text-caption text-muted-foreground">
            {eventDeliveryLabel(row.original)}
          </span>
        </div>
      ),
    },
    {
      accessorKey: "at",
      header: "Waktu",
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="tabular-nums font-bold text-foreground">
            {formatWIBTime(row.original.at)}
          </span>
          <span className="text-annotation text-muted-foreground">
            {formatWIBDate(row.original.at)}
          </span>
        </div>
      ),
    },
    {
      accessorKey: "target",
      header: "Tujuan",
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-bold text-foreground">
            {integrationTargetLabel(row.original.target)}
          </span>
          <span className="text-caption text-muted-foreground">
            <Code>{row.original.target}</Code>
          </span>
        </div>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => (
        <div className="flex flex-col items-start gap-1">
          <EventStatusBadge status={row.original.status} />
          <span className="text-caption text-muted-foreground">
            {row.original.attempts} percobaan
          </span>
        </div>
      ),
    },
    {
      id: "action",
      header: "Aksi",
      cell: ({ row }) => {
        const event = row.original;
        return (
          <div className="flex items-center gap-2">
            <DashButton
              variant="outline"
              size="sm"
              onClick={() => onReplay(event)}
              disabled={
                locked ||
                busyEvent === event.id ||
                event.type !== "survey.submitted"
              }
              title={
                event.type !== "survey.submitted"
                  ? "Hanya event pengiriman respons survei yang dapat diulang."
                  : undefined
              }
            >
              {busyEvent === event.id
                ? "Mengulang…"
                : replayed === event.id
                  ? "Diulang"
                  : "Ulangi"}
            </DashButton>
            <DashButton
              variant="ghost"
              size="sm"
              onClick={() => onDetail(event)}
              aria-label={`Lihat detail ${eventTypeLabel(event.type)} ${formatWIBDate(event.at)}`}
            >
              Detail
            </DashButton>
          </div>
        );
      },
    },
  ];
}

export function AdminIntegrationPage() {
  return (
    <Shell
      kind="admin"
      title="Status integrasi"
      subtitle="Pantau status pertukaran data dengan layanan identitas dan aplikasi penerima data."
    >
      <AdminDataGate subject="Event integrasi">
        {(data) => <AdminIntegrationContent data={data} />}
      </AdminDataGate>
    </Shell>
  );
}

function AdminIntegrationContent({ data }: { data: AdminData }) {
  const { integrationEvents } = data;
  const { state } = useScreenState("admin-integration");
  const notify = useToast();
  const [replayed, setReplayed] = useState<string | null>(null);
  const [busyEvent, setBusyEvent] = useState<string | null>(null);
  const [status, setStatus] = useState<EventFilter>("all");
  const [query, setQuery] = useState("");
  const [extraEvents, setExtraEvents] = useState<IntegrationEvent[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(data.integrationEventsNextCursor);
  const [hasMore, setHasMore] = useState(data.integrationEventsHasMore);
  const [detailEvent, setDetailEvent] = useState<IntegrationEvent | null>(null);
  const [tokens, setTokens] = useState<IntegrationTokenCredential[]>([]);
  const [tokensLoading, setTokensLoading] = useState(true);
  const [tokensError, setTokensError] = useState<string | null>(null);
  const [tokenReload, setTokenReload] = useState(0);
  const [tokenQuery, setTokenQuery] = useState("");
  const [issueOpen, setIssueOpen] = useState(false);
  const [issuedToken, setIssuedToken] = useState<IssuedIntegrationToken | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<IntegrationTokenCredential | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<IntegrationTokenCredential | null>(null);
  const [revokeBusyId, setRevokeBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setTokensLoading(true);
    setTokensError(null);
    void fetchIntegrationTokens()
      .then((page) => {
        if (active) setTokens(page.tokens);
      })
      .catch((error: unknown) => {
        if (active) {
          setTokensError(error instanceof Error ? error.message : "Kredensial integrasi gagal dimuat.");
        }
      })
      .finally(() => {
        if (active) setTokensLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tokenReload]);

  const allEvents = useMemo(() => {
    const seen = new Set<string>();
    return [...integrationEvents, ...extraEvents].filter((event) => {
      if (seen.has(event.id)) return false;
      seen.add(event.id);
      return true;
    });
  }, [integrationEvents, extraEvents]);
  const mayHaveMore = hasMore && nextCursor !== null;
  const loadMore = () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    void fetchIntegrationEvents(nextCursor)
      .then((page) => {
        setHasMore(page.has_more);
        setNextCursor(page.next_cursor);
        setExtraEvents((current) => [...current, ...page.events]);
      })
      .catch((error: unknown) =>
        notify(
          error instanceof Error ? error.message : "Event lama gagal dimuat.",
          "danger",
        ),
      )
      .finally(() => setLoadingMore(false));
  };
  const statusCounts = allEvents.reduce<Record<EventStatus, number>>(
    (counts, event) => {
      counts[event.status] += 1;
      return counts;
    },
    { delivered: 0, pending: 0, failed: 0 },
  );
  const byStatus =
    status === "all"
      ? allEvents
      : allEvents.filter((event) => event.status === status);
  const haystack = (event: IntegrationEvent) =>
    `${event.event_id} ${event.type} ${eventTypeLabel(event.type)} ${event.target} ${EVENT_STATUS_LABEL[event.status]} ${formatWIBDate(event.at)} ${formatWIBTime(event.at)}`;
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? byStatus.filter((event) => haystack(event).toLowerCase().includes(needle))
    : byStatus;
  const emptyStatus =
    status === "all"
      ? "Belum ada event integrasi."
      : "Tidak ada event dengan status ini.";
  const emptyVisible = needle
    ? "Tidak ada event yang cocok dengan pencarian."
    : emptyStatus;

  const tokenHaystack = (credential: IntegrationTokenCredential) =>
    `${credential.consumer} ${credential.id} ${credential.scope_name} ${credential.scope_id} ${credential.scope_type} ${INTEGRATION_TOKEN_STATUS_LABEL[credential.status]}`;
  const tokenNeedle = tokenQuery.trim().toLowerCase();
  const visibleTokens = tokenNeedle
    ? tokens.filter((credential) => tokenHaystack(credential).toLowerCase().includes(tokenNeedle))
    : tokens;
  const emptyTokens = tokensLoading
    ? "Memuat kredensial integrasi…"
    : tokenNeedle
      ? "Tidak ada kredensial yang cocok dengan pencarian."
      : "Belum ada token integrasi.";

  const handleTokenIssued = (issued: IssuedIntegrationToken) => {
    setTokens((current) => [
      issued.credential,
      ...current.filter((credential) => credential.id !== issued.credential.id),
    ]);
    setIssueOpen(false);
    setIssuedToken(issued);
  };

  const confirmTokenRevoke = () => {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setRevokeBusyId(target.id);
    void revokeIntegrationToken(target.id)
      .then((result) => {
        setTokens((current) =>
          current.map((credential) =>
            credential.id === target.id ? result.credential : credential,
          ),
        );
        setRevokeTarget(null);
        notify(`Token untuk ${target.consumer} dicabut. Akses aplikasi itu langsung berhenti.`);
      })
      .catch((error: unknown) => {
        notify(error instanceof Error ? error.message : "Token integrasi gagal dicabut.", "danger");
      })
      .finally(() => setRevokeBusyId(null));
  };

  const confirmTokenDelete = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setRevokeBusyId(target.id);
    void deleteIntegrationToken(target.id)
      .then(() => {
        setTokens((current) => current.filter((credential) => credential.id !== target.id));
        setDeleteTarget(null);
        notify(`Token untuk ${target.consumer} dihapus. Jejak auditnya tetap tersimpan.`);
      })
      .catch((error: unknown) => {
        notify(error instanceof Error ? error.message : "Token integrasi gagal dihapus.", "danger");
      })
      .finally(() => setRevokeBusyId(null));
  };

  const handleReplay = (event: IntegrationEvent) => {
    setBusyEvent(event.id);
    void replayEvent(event.id)
      .then((updated) => {
        if (updated) {
          const merge = (row: IntegrationEvent) =>
            row.id === updated.id || row.event_id === updated.event_id ? { ...row, ...updated } : row;
          setExtraEvents((current) => current.map(merge));
          setDetailEvent((current) => (current ? merge(current) : current));
        }
        setReplayed(event.id);
        notify(`Event ${event.event_id} diulang dengan ID yang sama.`);
      })
      .catch((error: unknown) => {
        const updated = integrationEventFromApiError(error);
        if (updated) {
          const merge = (row: IntegrationEvent) =>
            row.id === updated.id || row.event_id === updated.event_id ? { ...row, ...updated } : row;
          setExtraEvents((current) => current.map(merge));
          setDetailEvent((current) => (current ? merge(current) : current));
        }
        const message =
          error instanceof Error ? error.message : "Event gagal diulang.";
        notify(message, "danger");
      })
      .finally(() => setBusyEvent(null));
  };

  return (
    <>
      <StateView
        routeId="admin-integration"
        state={state}
        permissionDetail="Status integrasi hanya untuk peran yang berwenang."
        conflictTo={ROUTES.adminAudit}
        errorTitle="Layanan integrasi terputus"
        errorDetail="Alur mandiri tetap berjalan meski layanan integrasi sedang terganggu."
      >
        <div className="flex flex-col gap-5">
          {state === "success" && (
            <SuccessBanner title="Event berhasil diulang">
              ID kejadian tetap dipakai dan tidak membuat respons kedua.
            </SuccessBanner>
          )}
          <Card>
            <CardHeader>
              <CardTitle>Kredensial integrasi</CardTitle>
              <CardDescription>
                Token untuk aplikasi di luar Svara yang membaca data survei. Isi token hanya tampil sekali
                saat diterbitkan.
              </CardDescription>
              <CardAction>
                <BusyButton
                  variant="secondary"
                  onClick={() => setIssueOpen(true)}
                  disabled={data.organizations.length === 0 && data.surveys.length === 0}
                >
                  <PlusIcon aria-hidden="true" className="size-4" />
                  Terbitkan token
                </BusyButton>
              </CardAction>
            </CardHeader>
            <CardContent>
              {tokensError ? (
                <ErrorState
                  title="Kredensial integrasi gagal dimuat"
                  detail={tokensError}
                  action={
                    <BusyButton variant="secondary" onClick={() => setTokenReload((value) => value + 1)}>
                      Coba lagi
                    </BusyButton>
                  }
                />
              ) : (
                <>
                  <div className="hidden lg:block">
                    <DataTable
                      columns={integrationTokenColumns({
                        revokeBusyId,
                        onRevoke: setRevokeTarget,
                        onDelete: setDeleteTarget,
                      })}
                      data={tokens}
                      caption="Kredensial integrasi: aplikasi, cakupan, masa berlaku, status, dan aksi"
                      emptyMessage={emptyTokens}
                      compact
                      filter={tokenQuery}
                      onFilterChange={setTokenQuery}
                      filterPlaceholder="Cari aplikasi atau cakupan"
                      filterText={tokenHaystack}
                    />
                  </div>
                  <div className="mb-3 lg:hidden">
                    <Input
                      type="search"
                      value={tokenQuery}
                      onChange={(event) => setTokenQuery(event.target.value)}
                      placeholder="Cari aplikasi atau cakupan"
                      aria-label="Cari kredensial integrasi"
                      className="w-full"
                    />
                  </div>
                  {tokensLoading ? (
                    <p role="status" className="py-6 text-center text-body-sm text-muted-foreground lg:hidden">
                      Memuat kredensial integrasi…
                    </p>
                  ) : visibleTokens.length === 0 ? (
                    <p className="py-6 text-center text-body-sm text-muted-foreground lg:hidden">
                      {emptyTokens}
                    </p>
                  ) : (
                    <PagedCards items={visibleTokens} resetKey={tokenQuery} label="Kredensial integrasi">
                      {(credential) => (
                        <li
                          key={credential.id}
                          className="flex flex-col gap-3 rounded-lg border border-border p-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 flex-col gap-1">
                              <span className="font-bold text-foreground">{credential.consumer}</span>
                              <Code>{credential.id}</Code>
                            </div>
                            <IntegrationTokenStatusBadge status={credential.status} />
                          </div>
                          <div className="flex flex-col gap-1 text-caption text-muted-foreground">
                            <span className="font-bold text-foreground">{credential.scope_name}</span>
                            <span>
                              {credential.scope_type === "organization" ? "Organisasi" : "Survei"} · {credential.scope_id}
                            </span>
                            <span className="tabular-nums">Berlaku: {integrationTokenExpiryText(credential)}</span>
                          </div>
                          {credential.status === "active" ? (
                            <div className="flex justify-end">
                              <DashButton
                                variant="outline"
                                size="sm"
                                onClick={() => setRevokeTarget(credential)}
                                disabled={revokeBusyId === credential.id}
                                aria-label={`Cabut token ${credential.consumer}`}
                              >
                                {revokeBusyId === credential.id ? "Mencabut…" : "Cabut"}
                              </DashButton>
                            </div>
                          ) : (
                            <div className="flex justify-end">
                              <DashButton
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeleteTarget(credential)}
                                disabled={revokeBusyId === credential.id}
                                aria-label={`Hapus token ${credential.consumer}`}
                              >
                                {revokeBusyId === credential.id ? "Menghapus…" : "Hapus"}
                              </DashButton>
                            </div>
                          )}
                        </li>
                      )}
                    </PagedCards>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          <IssueIntegrationTokenDialog
            open={issueOpen}
            organizations={data.organizations}
            surveys={data.surveys}
            onClose={() => setIssueOpen(false)}
            onIssued={handleTokenIssued}
          />
          <IssuedIntegrationTokenDialog
            issued={issuedToken}
            onClose={() => setIssuedToken(null)}
            notify={notify}
          />
          <RevokeIntegrationTokenDialog
            target={revokeTarget}
            busy={revokeTarget !== null && revokeBusyId === revokeTarget.id}
            onClose={() => setRevokeTarget(null)}
            onConfirm={confirmTokenRevoke}
          />
          <DeleteIntegrationTokenDialog
            target={deleteTarget}
            busy={deleteTarget !== null && revokeBusyId === deleteTarget.id}
            onClose={() => setDeleteTarget(null)}
            onConfirm={confirmTokenDelete}
          />

          <Card>
            <CardHeader>
              <CardTitle>Event integrasi</CardTitle>
              <CardDescription>
                Satu event per respons tersimpan. Mengulang memakai ID kejadian
                yang sama; event selesai hanya untuk respons tersimpan.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="hidden lg:block">
                <DataTable
                  columns={integrationColumns({
                    busyEvent,
                    replayed,
                    locked: state === "loading",
                    onReplay: handleReplay,
                    onDetail: setDetailEvent,
                  })}
                  data={byStatus}
                  caption="Event integrasi: kejadian, waktu, tujuan, status, dan aksi"
                  emptyMessage={emptyStatus}
                  compact
                  filter={query}
                  onFilterChange={setQuery}
                  filterPlaceholder="Cari kejadian, tipe, tujuan"
                  filterText={haystack}
                  toolbarExtra={
                    <EventStatusSelect
                      status={status}
                      counts={statusCounts}
                      total={allEvents.length}
                      onStatus={setStatus}
                      className="w-40"
                    />
                  }
                />
              </div>
              <div className="mb-3 flex flex-col gap-2 lg:hidden">
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Cari kejadian, tipe, tujuan"
                  aria-label="Cari event integrasi"
                  className="w-full"
                />
                <EventStatusSelect
                  status={status}
                  counts={statusCounts}
                  total={allEvents.length}
                  onStatus={setStatus}
                  className="w-full"
                />
              </div>
              {visible.length === 0 ? (
                <p className="py-6 text-center text-body-sm text-muted-foreground lg:hidden">
                  {emptyVisible}
                </p>
              ) : (
                <PagedCards items={visible} resetKey={`${status}|${query}`} label="Event integrasi">
                  {(event) => (
                    <li
                      key={event.id}
                      className="flex flex-col gap-3 rounded-lg border border-border p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-col gap-1">
                          <span className="font-bold text-foreground">
                            {eventTypeLabel(event.type)}
                          </span>
                          <span className="text-caption text-muted-foreground">
                            {eventDescription(event)} ·{" "}
                            {eventDeliveryLabel(event)}
                          </span>
                        </div>
                        <EventStatusBadge status={event.status} />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground">
                        <span>Tujuan: {integrationTargetLabel(event.target)}</span>
                        <span className="tabular-nums">
                          {formatWIBTime(event.at)} · {formatWIBDate(event.at)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          className="min-h-8 min-w-8 text-caption font-bold text-primary underline-offset-2 hover:underline"
                          onClick={() => setDetailEvent(event)}
                          aria-label={`Lihat detail ${event.event_id}`}
                        >
                          Detail
                        </button>
                        <span className="text-caption text-muted-foreground">
                          {event.attempts} percobaan
                        </span>
                        <DashButton
                          variant="outline"
                          size="sm"
                          onClick={() => handleReplay(event)}
                          disabled={
                            state === "loading" ||
                            busyEvent === event.id ||
                            event.type !== "survey.submitted"
                          }
                          title={
                            event.type !== "survey.submitted"
                              ? "Hanya event pengiriman respons survei yang dapat diulang."
                              : undefined
                          }
                        >
                          {busyEvent === event.id
                            ? "Mengulang…"
                            : replayed === event.id
                              ? "Diulang"
                              : "Ulangi"}
                        </DashButton>
                      </div>
                    </li>
                  )}
                </PagedCards>
              )}
              {mayHaveMore && (
                <div className="mt-3 flex justify-center">
                  <DashButton
                    variant="outline"
                    size="sm"
                    onClick={loadMore}
                    disabled={loadingMore}
                  >
                    {loadingMore ? "Memuat…" : "Muat event lebih lama"}
                  </DashButton>
                </div>
              )}
            </CardContent>
          </Card>

          <Sheet
            open={detailEvent !== null}
            onOpenChange={(open) => {
              if (!open) setDetailEvent(null);
            }}
          >
            <SheetContent
              side="right"
              className="w-full overflow-y-auto [scrollbar-gutter:stable] sm:max-w-xl"
            >
              <SheetHeader>
                <SheetTitle>Detail event integrasi</SheetTitle>
                <SheetDescription>
                  Salinan lengkap satu catatan event, termasuk muatan yang
                  tercatat.
                </SheetDescription>
              </SheetHeader>
              {detailEvent && (
                <div className="mt-4 flex flex-col gap-4 px-4 pb-4">
                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <ProfileField label="Kejadian">
                      <Code>{detailEvent.event_id}</Code>
                    </ProfileField>
                    <ProfileField label="Tipe">
                      {eventTypeLabel(detailEvent.type)}
                      <span className="ms-2 text-caption text-muted-foreground">
                        <Code>{detailEvent.type}</Code>
                      </span>
                    </ProfileField>
                    <ProfileField label="Tujuan">
                      {integrationTargetLabel(detailEvent.target)}
                    </ProfileField>
                    <ProfileField label="Status">
                      <EventStatusBadge status={detailEvent.status} />
                    </ProfileField>
                    <ProfileField label="Percobaan">
                      {detailEvent.attempts}
                    </ProfileField>
                    <ProfileField label="Waktu">
                      {formatWIBTime(detailEvent.at)} ·{" "}
                      {formatWIBDate(detailEvent.at)}
                    </ProfileField>
                    <ProfileField label="Pengiriman">
                      {eventDeliveryLabel(detailEvent)}
                    </ProfileField>
                    <ProfileField label="Respons terkait">
                      {detailEvent.response_id ? (
                        <Code>{detailEvent.response_id}</Code>
                      ) : (
                        "—"
                      )}
                    </ProfileField>
                  </dl>
                  <div className="flex flex-col gap-1">
                    <p className="text-caption font-bold text-muted-foreground">
                      Error terakhir
                    </p>
                    <p className="text-body-sm text-foreground">
                      {detailEvent.last_error ?? "—"}
                    </p>
                  </div>
                  <div className="flex flex-col gap-1">
                    <p className="text-caption font-bold text-muted-foreground">
                      Muatan tercatat
                    </p>
                    <pre className="overflow-x-auto rounded-lg border border-border bg-muted p-3 text-caption whitespace-pre-wrap">
                      {prettyPayload(detailEvent.payload)}
                    </pre>
                  </div>
                </div>
              )}
            </SheetContent>
          </Sheet>

          <Card>
            <CardHeader>
              <CardTitle>Layanan terhubung</CardTitle>
              <CardDescription>
                Integrasi berjalan sebagai layanan produksi: API membaca data survei dan membuat
                undangan per peserta dengan kredensial per cakupan, dan setiap peristiwa tercatat
                di log integrasi serta audit. Mitra memantau kemajuan lewat polling endpoint status
                dan data.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <ul className="flex flex-col divide-y divide-border">
                <li className="flex items-start justify-between gap-3 pb-4">
                  <div className="min-w-0">
                    <p className="font-bold text-foreground">
                      Layanan identitas
                    </p>
                    <p className="mt-1 text-caption text-muted-foreground">
                      Layanan mitra yang memasok identitas dan penugasan
                      terverifikasi lewat API integrasi.
                    </p>
                    <details className="mt-2">
                      <summary className="cursor-pointer py-1 text-caption font-bold text-foreground">
                        Catatan kontrak
                      </summary>
                      <ul className="mt-2 flex list-disc flex-col gap-1 ps-4 text-caption text-muted-foreground">
                        <li>
                          Identitas lokal dan kode individual dipakai bila layanan mitra belum
                          mengirim daftar peserta.
                        </li>
                        <li>
                          Layanan mitra mencatat tautan dibuka; platform ini mencatat respons tersimpan.
                        </li>
                        <li>Tidak membuat identitas kedua secara otomatis.</li>
                      </ul>
                    </details>
                  </div>
                  <Badge variant="secondary">Production</Badge>
                </li>
                <li className="flex items-start justify-between gap-3 py-4">
                  <div className="min-w-0">
                    <p className="font-bold text-foreground">Aplikasi penerima data</p>
                    <p className="mt-1 text-caption text-muted-foreground">
                      Layanan mitra yang membaca data survei lewat API integrasi dengan
                      kredensial per cakupan; nama aplikasi dan tujuan pembacaan tercatat di
                      audit.
                    </p>
                    <details className="mt-2">
                      <summary className="cursor-pointer py-1 text-caption font-bold text-foreground">
                        Catatan kontrak
                      </summary>
                      <ul className="mt-2 flex list-disc flex-col gap-1 ps-4 text-caption text-muted-foreground">
                        <li>Filter cakupan dan kolom, catat penerima.</li>
                        <li>
                          <Code>schema_version</Code>, versi survei, kode item,
                          nilai atau teks sesuai izin.
                        </li>
                        <li>
                          <Code>collection_mode</Code> — nilai yang mungkin:
                          <ul className="mt-1 flex list-disc flex-col gap-0.5 ps-4">
                            <li>
                              <Code>standalone</Code>: respons diproses platform ini sendiri
                              (tautan umum atau undangan yang dibuat di sini).
                            </li>
                            <li>
                              <Code>integrated</Code>: respons diproses lewat layanan
                              terintegrasi (identitas dan penugasan dikelola layanan mitra).
                            </li>
                          </ul>
                        </li>
                        <li>
                          <Code>identity_source</Code> — nilai yang mungkin:
                          <ul className="mt-1 flex list-disc flex-col gap-0.5 ps-4">
                            <li>
                              <Code>local</Code>: identitas peserta dibuat platform ini.
                            </li>
                            <li>
                              <Code>partner</Code>: identitas datang dari penyedia identitas
                              mitra yang terverifikasi.
                            </li>
                          </ul>
                        </li>
                      </ul>
                    </details>
                  </div>
                  <Badge variant="secondary">API final</Badge>
                </li>
              </ul>
            </CardContent>
          </Card>
        </div>
      </StateView>
    </>
  );
}
