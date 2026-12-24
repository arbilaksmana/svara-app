"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Shell } from "../../components/Shell";
import { Code } from "../../components/ui";
import { StateView } from "../../components/StateView";
import { useScreenState } from "../../lib/state";
import { cn } from "../../lib/utils";
import { formatCount, formatWIBDate, formatWIBTime } from "../../lib/summary";
import { useToast } from "../../components/Toast";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { Avatar, AvatarFallback } from "../../components/ui/avatar";
import { Button as DashButton } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { DataTable } from "../../components/data-table";
import { AuditActor, AuditDetailSheet, AuditOutcomeBadge } from "../AuditDetail";
import { refreshBootstrap, type AdminData } from "../../lib/store";
import { getPlatformProfile, savePlatformProfile } from "../../lib/api";
import { parseRetentionDays } from "../../lib/retention";
import type { AuditLog, AuditOutcome } from "../../lib/types";
import { initials, AdminDataGate, PagedCards } from "./admin-ui";

const AUDIT_FILTERS = [
  { value: "all", label: "Semua hasil" },
  { value: "berhasil", label: "Berhasil" },
  { value: "ditolak", label: "Ditolak" },
  { value: "gagal", label: "Gagal" },
  { value: "dimulai", label: "Dimulai" },
] as const;

type AuditFilter = (typeof AUDIT_FILTERS)[number]["value"];

/** Pemilih hasil audit ala Select shadcn; dipakai di header desktop dan baris kontrol mobile. */
function AuditOutcomeSelect({
  outcome,
  counts,
  total,
  onOutcome,
  className,
}: {
  outcome: AuditFilter;
  counts: Record<AuditOutcome, number>;
  total: number;
  onOutcome: (value: AuditFilter) => void;
  className?: string;
}) {
  return (
    <Select
      value={outcome}
      onValueChange={(value) => onOutcome(value as AuditFilter)}
    >
      <SelectTrigger
        aria-label="Saring entri menurut hasil"
        className={cn("h-11", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {AUDIT_FILTERS.map((filter) => {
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

/**
 * Kolom tabel audit: jam dan tanggal ditumpuk, aktor ber-avatar, aksi bercampur objeknya,
 * dan hasil memakai badge. Aksi detail tetap ringkas agar tabel tidak melebar di layar sedang.
 */
function auditColumnDefs(
  names: ReadonlyMap<string, string>,
  emails: ReadonlyMap<string, string | null | undefined>,
  onDetail: (log: AuditLog) => void,
): ColumnDef<AuditLog>[] {
  return [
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
      accessorKey: "actor",
      header: "Aktor",
      cell: ({ row }) => {
        const name = names.get(row.original.actor);
        return (
          <div className="flex items-center gap-2.5">
            {/* Inisial hanya bermakna untuk aktor yang dikenal; ID mentah tampil tanpa avatar. */}
            {name ? (
              <Avatar className="size-8 bg-muted">
                <AvatarFallback className="text-annotation font-bold text-muted-foreground">
                  {initials(name)}
                </AvatarFallback>
              </Avatar>
            ) : null}
            <span className="min-w-32 font-bold text-foreground">
              <AuditActor actor={row.original.actor} names={names} emails={emails} />
            </span>
          </div>
        );
      },
    },
    {
      accessorKey: "action",
      header: "Kejadian",
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-bold text-foreground">{row.original.action}</span>
          {/* ID mentah (mis. `dr_demo01`) tidak membantu pengelola membaca log; objek tetap ada di
              pencarian dan drawer detail. */}
          {/\s/u.test(row.original.object) ? <Code>{row.original.object}</Code> : null}
        </div>
      ),
    },
    {
      accessorKey: "outcome",
      header: "Hasil",
      cell: ({ row }) => <AuditOutcomeBadge outcome={row.original.outcome} />,
    },
    {
      // ID kolom sengaja bukan "action": kolom Kejadian di atas memakai accessorKey "action",
      // dan dua kolom ber-id sama membuat React memakai kunci ganda.
      id: "detail",
      header: "Aksi",
      enableSorting: false,
      cell: ({ row }) => (
        <DashButton
          variant="ghost"
          size="sm"
          onClick={() => onDetail(row.original)}
          aria-label={`Lihat detail audit ${row.original.id}`}
        >
          Detail
        </DashButton>
      ),
    },
  ];
}

export function AdminAuditPage() {
  useEffect(() => {
    void refreshBootstrap().catch(() => undefined);
  }, []);
  return (
    <Shell
      kind="admin"
      title="Log audit"
      subtitle="Telusuri siapa melakukan apa dan hasilnya, lalu saring kejadian yang perlu ditinjau."
    >
      <AdminDataGate subject="Log audit">
        {(data) => <AdminAuditContent data={data} />}
      </AdminDataGate>
    </Shell>
  );
}

/**
 * Masa retensi platform. Halaman Profil platform dihapus: hanya nilai operasional ini yang
 * dipakai, dan konteksnya cocok dengan Log audit karena batch penghapusan tercatat di sana.
 */
function RetentionCard() {
  const notify = useToast();
  const [raw, setRaw] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void getPlatformProfile()
      .then((profile) => {
        setRaw(profile.retention_days === null ? "" : String(profile.retention_days));
      })
      .catch(() => setError("Masa retensi gagal dimuat."));
  }, []);

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    const days = parseRetentionDays(raw);
    if (days === undefined) {
      setError("Masa retensi harus bilangan bulat 0 atau lebih.");
      return;
    }
    setError("");
    setBusy(true);
    void savePlatformProfile({ retention_days: days })
      .then((profile) => {
        setRaw(profile.retention_days === null ? "" : String(profile.retention_days));
        setSaved(true);
        notify("Masa retensi tersimpan.");
      })
      .catch((failure: unknown) =>
        notify(failure instanceof Error ? failure.message : "Masa retensi gagal disimpan.", "danger"),
      )
      .finally(() => setBusy(false));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Retensi data</CardTitle>
        <CardDescription>
          Survei tanpa organisasi; yang berorganisasi memakai retensi organisasinya.
          Kosong atau 0 berarti tanpa penghapusan otomatis.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSave} className="flex flex-wrap items-start gap-3">
          <div className="flex w-40 flex-col gap-1">
            <Input
              aria-label="Masa retensi (hari)"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "platform-retention-error" : undefined}
              inputMode="numeric"
              placeholder="Hari, mis. 30"
              value={raw}
              disabled={busy}
              onChange={(event) => {
                setSaved(false);
                setError("");
                setRaw(event.target.value);
              }}
            />
            {error ? (
              <p
                id="platform-retention-error"
                role="alert"
                className="text-caption font-bold text-destructive"
              >
                {error}
              </p>
            ) : (
              <p className="text-caption text-muted-foreground">
                Bilangan bulat 0 atau lebih.
              </p>
            )}
          </div>
          <DashButton type="submit" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan"}
          </DashButton>
          {saved && (
            <p role="status" className="text-caption font-bold text-emerald-600">
              Tersimpan.
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function AdminAuditContent({ data }: { data: AdminData }) {
  const { auditLogs, accounts } = data;
  const { state } = useScreenState("admin-audit");
  const [outcome, setOutcome] = useState<AuditFilter>("all");
  const [query, setQuery] = useState("");
  const [detailLog, setDetailLog] = useState<AuditLog | null>(null);
  const names = new Map(
    accounts.map((account) => [account.id, account.display_name]),
  );
  const emails = new Map(accounts.map((account) => [account.id, account.email]));
  const auditColumns = auditColumnDefs(names, emails, setDetailLog);
  const outcomeCounts = auditLogs.reduce<Record<AuditOutcome, number>>(
    (counts, log) => ({
      ...counts,
      [log.outcome]: (counts[log.outcome] ?? 0) + 1,
    }),
    { berhasil: 0, ditolak: 0, gagal: 0, dimulai: 0 },
  );
  const haystack = (log: AuditLog) =>
    `${names.get(log.actor) ?? ""} ${log.actor} ${log.action} ${log.object} ${formatWIBDate(log.at)} ${formatWIBTime(log.at)}`;
  const shown =
    outcome === "all"
      ? auditLogs
      : auditLogs.filter((log) => log.outcome === outcome);
  const needle = query.trim().toLowerCase();
  const mobileShown = needle
    ? shown.filter((log) => haystack(log).toLowerCase().includes(needle))
    : shown;
  const emptyOutcome =
    outcome !== "all"
      ? "Tidak ada entri dengan hasil ini."
      : "Belum ada entri audit.";
  const emptyMobile = needle
    ? "Tidak ada entri yang cocok dengan pencarian."
    : emptyOutcome;
  return (
    <>
      <StateView
        routeId="admin-audit"
        state={state}
        emptyTitle="Belum ada entri audit"
        emptyDetail="Entri muncul setelah publikasi, perubahan izin, akses individual, atau ekspor."
        permissionDetail="Log operasional hanya dapat dibaca sesuai tugas."
      >
        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle>Entri audit</CardTitle>
              <CardDescription>
                Aktor dikenal tampil sebagai nama dan email; entri publik atau sistem
                tampil sebagai label. Isi jawaban tidak pernah dicatat di sini.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="hidden lg:block">
                <DataTable
                  columns={auditColumns}
                  data={shown}
                  caption="Entri audit: waktu, aktor, kejadian, hasil, dan aksi"
                  emptyMessage={emptyOutcome}
                  compact
                  filter={query}
                  onFilterChange={setQuery}
                  filterPlaceholder="Cari aktor, aksi, atau objek"
                  filterText={haystack}
                  toolbarExtra={
                    <AuditOutcomeSelect
                      outcome={outcome}
                      counts={outcomeCounts}
                      total={auditLogs.length}
                      onOutcome={setOutcome}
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
                  placeholder="Cari aktor, aksi, atau objek"
                  aria-label="Cari entri audit"
                />
                <AuditOutcomeSelect
                  outcome={outcome}
                  counts={outcomeCounts}
                  total={auditLogs.length}
                  onOutcome={setOutcome}
                  className="w-full"
                />
              </div>

              <PagedCards
                items={mobileShown}
                resetKey={`${outcome}|${needle}`}
                label="Entri audit"
                empty={
                  <li className="rounded-lg border border-dashed border-border p-6 text-center text-caption text-muted-foreground">
                    {emptyMobile}
                  </li>
                }
              >
                {(log) => {
                  const name = names.get(log.actor);
                  return (
                    <li
                      key={log.id}
                      className="flex flex-col gap-2 rounded-lg border border-border p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 wrap-anywhere">
                          <p className="font-bold text-foreground">{log.action}</p>
                          <p className="mt-0.5">
                            <Code>{log.object}</Code>
                          </p>
                        </div>
                        <AuditOutcomeBadge outcome={log.outcome} />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-caption text-muted-foreground">
                        <span className="flex min-w-0 items-center gap-2">
                          <Avatar className="size-6 bg-muted">
                            <AvatarFallback className="text-annotation font-bold text-muted-foreground">
                              {initials(name ?? log.actor)}
                            </AvatarFallback>
                          </Avatar>
                          <span className="truncate">
                            {name ?? <Code>{log.actor}</Code>}
                          </span>
                        </span>
                        <span className="tabular-nums">
                          {formatWIBTime(log.at)} · {formatWIBDate(log.at)}
                        </span>
                      </div>
                      <div className="flex justify-end">
                        <DashButton
                          variant="ghost"
                          size="sm"
                          onClick={() => setDetailLog(log)}
                          aria-label={`Lihat detail audit ${log.id}`}
                        >
                          Detail
                        </DashButton>
                      </div>
                    </li>
                  );
                }}
              </PagedCards>
            </CardContent>
          </Card>

          <RetentionCard />
        </div>
      </StateView>
      <AuditDetailSheet log={detailLog} names={names} emails={emails} onClose={() => setDetailLog(null)} />
    </>
  );
}
