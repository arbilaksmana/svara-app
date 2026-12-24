"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Shell } from "../../components/Shell";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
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
import { Badge } from "../../components/ui/badge";
import { Button as DashButton } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { DataTable } from "../../components/data-table";
import { cancelDataRequestsLoad, loadDataRequests, useStore } from "../../lib/store";
import { updateDataRequest, type DataRequest, type DataRequestStatus } from "../../lib/api";
import { channelLabel } from "../../lib/request-channels";
import { DATA_REQUEST_TYPE_LABEL } from "../../lib/labels";
import { FormDialog, BusyButton, ErrorState, PagedCards } from "./admin-ui";

const REQUEST_LABELS: Record<DataRequestStatus, string> = {
  pending: "Menunggu",
  in_progress: "Diproses",
  handled: "Selesai",
  rejected: "Ditolak",
};

const REQUEST_STATUS_VARIANT: Record<
  DataRequestStatus,
  "success" | "warning" | "info" | "danger"
> = {
  pending: "warning",
  in_progress: "info",
  handled: "success",
  rejected: "danger",
};

const REQUEST_STATUS_DOT: Record<DataRequestStatus, string> = {
  pending: "bg-amber-600",
  in_progress: "bg-sky-600",
  handled: "bg-emerald-600",
  rejected: "bg-white/80",
};

const REQUEST_FILTERS = [
  { value: "all", label: "Semua status" },
  { value: "pending", label: "Menunggu" },
  { value: "in_progress", label: "Diproses" },
  { value: "handled", label: "Selesai" },
  { value: "rejected", label: "Ditolak" },
] as const;

type RequestFilter = (typeof REQUEST_FILTERS)[number]["value"];

function RequestStatusBadge({ status }: { status: DataRequestStatus }) {
  return (
    <Badge variant={REQUEST_STATUS_VARIANT[status]} className="gap-1.5">
      <span
        aria-hidden="true"
        className={cn("size-1.5 rounded-full", REQUEST_STATUS_DOT[status])}
      />
      {REQUEST_LABELS[status]}
    </Badge>
  );
}

/** Pemilih status permintaan ala Select shadcn; dipakai di toolbar tabel dan baris kontrol mobile. */
function RequestStatusSelect({
  status,
  counts,
  total,
  onStatus,
  className,
}: {
  status: RequestFilter;
  counts: Record<DataRequestStatus, number>;
  total: number;
  onStatus: (value: RequestFilter) => void;
  className?: string;
}) {
  return (
    <Select
      value={status}
      onValueChange={(value) => onStatus(value as RequestFilter)}
    >
      <SelectTrigger
        aria-label="Saring permintaan menurut status"
        className={cn("h-11", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {REQUEST_FILTERS.map((filter) => {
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

/** Kolom tabel permintaan; tombol aksi membuka dialog tindak lanjut. */
function requestColumns(
  onOpen: (request: DataRequest) => void,
  organizationNames: ReadonlyMap<string, string>,
): ColumnDef<DataRequest>[] {
  return [
    {
      accessorKey: "type",
      header: "Permintaan",
      cell: ({ row }) => {
        const organization = row.original.organization_id
          ? organizationNames.get(row.original.organization_id)
          : null;
        return (
          <div className="flex min-w-0 flex-col gap-1">
            <span className="font-bold text-foreground">
              {DATA_REQUEST_TYPE_LABEL[row.original.type] ?? row.original.type}
            </span>
            <span className="text-caption text-muted-foreground">
              {row.original.organization_id
                ? `Organisasi: ${organization ?? "tidak dikenal"}`
                : "Platform"}
            </span>
            <span className="break-all whitespace-normal text-body-sm text-muted-foreground">
              {row.original.contact}
            </span>
          </div>
        );
      },
    },
    {
      accessorKey: "created_at",
      header: "Diajukan",
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="tabular-nums font-bold text-foreground">
            {formatWIBTime(row.original.created_at)}
          </span>
          <span className="text-annotation text-muted-foreground">
            {formatWIBDate(row.original.created_at)}
          </span>
        </div>
      ),
    },
    {
      accessorKey: "note",
      header: "Keterangan",
      cell: ({ row }) => (
        <p className="line-clamp-2 whitespace-normal text-body-sm text-muted-foreground">
          {row.original.note ?? "—"}
        </p>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => {
        const request = row.original;
        const channelText = request.response_channel
          ? channelLabel(request.response_channel)
          : null;
        return (
          <div className="flex flex-col items-start gap-1">
            <RequestStatusBadge status={request.status} />
            {channelText ? (
              <span className="text-caption text-muted-foreground">
                {channelText}
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "action",
      header: "Aksi",
      cell: ({ row }) => (
        <DashButton
          variant="outline"
          size="sm"
          onClick={() => onOpen(row.original)}
        >
          Tinjau
        </DashButton>
      ),
    },
  ];
}

function RequestForm({
  request,
  onSaved,
  onCancel,
}: {
  request: DataRequest;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [status, setStatus] = useState<DataRequestStatus>(request.status);
  const [note, setNote] = useState(request.outcome_note ?? "");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const notify = useToast();
  const fieldId = `request-${request.id}`;

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaveError(null);
    const outcomeNote = note.trim();
    setBusy(true);
    void updateDataRequest(
      request.id,
      status === "handled"
        ? // Svara hanya membalas lewat email, jadi kanal bukti balasan selalu "email".
          { status, outcome_note: outcomeNote, response_channel: "email" }
        : { status, outcome_note: outcomeNote },
    )
      .then((result) => {
        notify(
          result.rejection_notified === false
            ? "Permintaan ditolak, tetapi email pemberitahuan tidak masuk antrean: kontak pemohon bukan alamat email atau antrean gagal. Log audit mencatatnya."
            : status === "rejected"
              ? "Permintaan ditolak dan email pemberitahuan masuk antrean ke pemohon. Log audit mencatat tindakan ini."
              : "Permintaan data diperbarui. Log audit mencatat tindakan ini.",
        );
        onSaved();
      })
      .catch((error: unknown) => {
        setSaveError(
          error instanceof Error
            ? error.message
            : "Permintaan data gagal diperbarui.",
        );
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid gap-3 rounded-md border border-border bg-muted p-3 text-body-sm sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-caption font-bold text-muted-foreground">
            Jenis
          </dt>
          <dd className="text-foreground">
            {DATA_REQUEST_TYPE_LABEL[request.type] ?? request.type}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-caption font-bold text-muted-foreground">
            Diajukan
          </dt>
          <dd className="tabular-nums text-foreground">
            {formatWIBTime(request.created_at)} ·{" "}
            {formatWIBDate(request.created_at)}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 sm:col-span-2">
          <dt className="text-caption font-bold text-muted-foreground">
            Pemohon
          </dt>
          <dd className="break-all text-foreground">{request.contact}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 sm:col-span-2">
          <dt className="text-caption font-bold text-muted-foreground">
            Keterangan
          </dt>
          <dd className="break-words text-foreground">
            {request.note ?? "—"}
          </dd>
        </div>
      </dl>
      <form className="flex flex-col gap-3" noValidate onSubmit={save}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id={`${fieldId}-status`} label="Status">
            {(aria) => (
              <Select
                value={status}
                onValueChange={(value) =>
                  setStatus(value as DataRequestStatus)
                }
              >
                <SelectTrigger
                  {...aria}
                  aria-label={`Status permintaan ${DATA_REQUEST_TYPE_LABEL[request.type] ?? request.type}`}
                  className="h-11 w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(REQUEST_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          {status === "handled" && (
            // Svara membalas hanya lewat email; kanal bukti balasan dicatat otomatis.
            <p className="text-caption text-muted-foreground sm:col-span-2">
              Saat permintaan ditandai Selesai, balasan dikirim lewat email ke kontak
              pemohon dan kanal email dicatat sebagai bukti balasan.
            </p>
          )}
          {status === "rejected" && (
            <p className="text-caption text-muted-foreground sm:col-span-2">
              Saat permintaan ditolak, email pemberitahuan berisi catatan hasil dikirim
              ke kontak pemohon bila kontaknya alamat email.
            </p>
          )}
          <div className="sm:col-span-2">
            <Field
              id={`${fieldId}-note`}
              label="Catatan hasil"
              hint="Untuk status Selesai atau Ditolak, isi catatan ini menjadi isi email ke pemohon."
            >
              {(aria) => (
                <Input
                  {...aria}
                  aria-label={`Catatan hasil permintaan ${DATA_REQUEST_TYPE_LABEL[request.type] ?? request.type}`}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              )}
            </Field>
          </div>
        </div>
        {saveError && (
          <Alert variant="destructive">
            <AlertTitle>Perubahan belum tersimpan</AlertTitle>
            <AlertDescription>{saveError}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <DashButton type="button" variant="outline" onClick={onCancel}>
            Batal
          </DashButton>
          <BusyButton type="submit" loading={busy} disabled={busy}>
            Simpan
          </BusyButton>
        </div>
      </form>
    </div>
  );
}

/** Dialog tindak lanjut: ringkasan pemohon di atas, form status/kanal/catatan di bawahnya. */
function RequestDialog({
  request,
  onClose,
  onSaved,
}: {
  request: DataRequest | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const typeLabel = request
    ? (DATA_REQUEST_TYPE_LABEL[request.type] ?? request.type)
    : "";
  return (
    <FormDialog
      open={request !== null}
      title="Tindak lanjuti permintaan"
      description={typeLabel}
      onClose={onClose}
    >
      {request ? (
        <RequestForm request={request} onSaved={onSaved} onCancel={onClose} />
      ) : null}
    </FormDialog>
  );
}

export function AdminRequestsPage() {
  const { state } = useScreenState("admin-requests");
  const {
    dataRequests: rows,
    dataRequestsError: error,
    admin,
  } = useStore();
  const [active, setActive] = useState<DataRequest | null>(null);
  const [status, setStatus] = useState<RequestFilter>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    void loadDataRequests();
    return cancelDataRequestsLoad;
  }, []);

  const requests = rows ?? [];
  const organizationNames = new Map(
    (admin?.organizations ?? []).map((organization) => [
      organization.id,
      organization.name,
    ]),
  );
  const statusCounts = requests.reduce<Record<DataRequestStatus, number>>(
    (counts, request) => {
      counts[request.status] += 1;
      return counts;
    },
    { pending: 0, in_progress: 0, handled: 0, rejected: 0 },
  );
  const byStatus =
    status === "all"
      ? requests
      : requests.filter((request) => request.status === status);
  const haystack = (request: DataRequest) => {
    const organization = request.organization_id
      ? (organizationNames.get(request.organization_id) ?? "")
      : "Platform";
    return `${request.id} ${DATA_REQUEST_TYPE_LABEL[request.type] ?? request.type} ${request.contact} ${request.note ?? ""} ${organization} ${REQUEST_LABELS[request.status]} ${formatWIBDate(request.created_at)}`;
  };
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? byStatus.filter((request) =>
        haystack(request).toLowerCase().includes(needle),
      )
    : byStatus;
  const emptyStatus =
    status === "all"
      ? "Belum ada permintaan data."
      : "Tidak ada permintaan dengan status ini.";
  const emptyVisible = needle
    ? "Tidak ada permintaan yang cocok dengan pencarian."
    : emptyStatus;

  return (
    <Shell
      kind="admin"
      title="Permintaan data"
      subtitle="Verifikasi pemohon dan tindak lanjuti akses, koreksi, penarikan, atau penghapusan tanpa membuka jawaban."
    >
      <StateView routeId="admin-requests" state={state}>
        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle>Daftar permintaan</CardTitle>
              <CardDescription>
                Catat keputusan dan hasil tindak lanjut; setiap simpan tercatat di
                log audit.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {error ? (
                <ErrorState
                  title="Daftar permintaan gagal dimuat"
                  detail={`${error} Antrean tidak ditampilkan sampai data berhasil dimuat.`}
                  action={
                    <BusyButton
                      variant="secondary"
                      onClick={() => void loadDataRequests()}
                    >
                      Coba lagi
                    </BusyButton>
                  }
                />
              ) : rows === null ? (
                <p role="status" className="text-body-sm text-muted-foreground">
                  Memuat permintaan…
                </p>
              ) : rows.length === 0 ? (
                <p className="text-body-sm text-muted-foreground">
                  Belum ada permintaan data.
                </p>
              ) : (
                <>
                  <div className="hidden lg:block">
                    <DataTable
                      columns={requestColumns(setActive, organizationNames)}
                      data={byStatus}
                      caption="Permintaan data: jenis, pemohon, keterangan, waktu, status, dan aksi"
                      emptyMessage={emptyStatus}
                      compact
                      filter={query}
                      onFilterChange={setQuery}
                      filterPlaceholder="Cari kontak atau keterangan"
                      filterText={haystack}
                      toolbarExtra={
                        <RequestStatusSelect
                          status={status}
                          counts={statusCounts}
                          total={requests.length}
                          onStatus={setStatus}
                          className="w-44"
                        />
                      }
                    />
                  </div>
                  <div className="mb-3 flex flex-col gap-2 lg:hidden">
                    <Input
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Cari kontak atau keterangan"
                      aria-label="Cari permintaan data"
                      className="w-full"
                    />
                    <RequestStatusSelect
                      status={status}
                      counts={statusCounts}
                      total={requests.length}
                      onStatus={setStatus}
                      className="w-full"
                    />
                  </div>
                  {visible.length === 0 ? (
                    <p className="py-6 text-center text-body-sm text-muted-foreground lg:hidden">
                      {emptyVisible}
                    </p>
                  ) : (
                    <PagedCards items={visible} resetKey={`${status}|${query}`} label="Permintaan data">
                      {(request) => (
                        <li
                          key={request.id}
                          className="flex flex-col gap-3 rounded-lg border border-border p-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 flex-col gap-1">
                              <span className="font-bold text-foreground">
                                {DATA_REQUEST_TYPE_LABEL[request.type] ??
                                  request.type}
                              </span>
                              <span className="text-caption text-muted-foreground">
                                {request.organization_id
                                  ? `Organisasi: ${organizationNames.get(request.organization_id) ?? "tidak dikenal"}`
                                  : "Platform"}
                              </span>
                            </div>
                            <div className="flex flex-col items-end gap-1">
                              <RequestStatusBadge status={request.status} />
                              {request.response_channel ? (
                                <span className="text-caption text-muted-foreground">
                                  {channelLabel(request.response_channel)}
                                </span>
                              ) : null}
                            </div>
                          </div>
                          <div className="flex flex-col gap-1 text-body-sm">
                            <span className="break-all text-foreground">
                              {request.contact}
                            </span>
                            {request.note ? (
                              <span className="line-clamp-2 whitespace-normal text-caption text-muted-foreground">
                                {request.note}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="tabular-nums text-caption text-muted-foreground">
                              {formatWIBTime(request.created_at)} ·{" "}
                              {formatWIBDate(request.created_at)}
                            </span>
                            <DashButton
                              variant="outline"
                              size="sm"
                              onClick={() => setActive(request)}
                            >
                              Tindak lanjuti
                            </DashButton>
                          </div>
                        </li>
                      )}
                    </PagedCards>
                  )}
                </>
              )}
            </CardContent>
          </Card>
          <RequestDialog
            request={active}
            onClose={() => setActive(null)}
            onSaved={() => {
              setActive(null);
              void loadDataRequests();
            }}
          />
        </div>
      </StateView>
    </Shell>
  );
}
