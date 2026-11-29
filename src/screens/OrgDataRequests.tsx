'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Shell } from '../components/Shell';
import { Code, ErrorState } from '../components/ui';
import { BusyButton } from '../components/BusyButton';
import { Badge } from '../components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { DataTable } from '../components/data-table';
import { Field } from '../components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import { Banner } from '../components/ui';
import { StateView } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { useToast } from '../components/Toast';
import {
  ApiError,
  getOrgDataRequests,
  updateOrgDataRequest,
  type DataRequest,
  type DataRequestStatus,
} from '../lib/api';
import {
  DATA_REQUEST_TYPE_LABEL,
  REQUEST_STATUS_LABELS,
  RESPONSE_CHANNEL_LABELS,
  SYSTEM_CHANNEL_LABELS,
} from '../lib/labels';
import { formatWIBDate, formatWIBTime } from '../lib/summary';
import { cn } from '../lib/utils';
import type { ColumnDef } from '@tanstack/react-table';

type RequestFilter = 'all' | DataRequestStatus;

const REQUEST_FILTERS: Array<{ value: RequestFilter; label: string }> = [
  { value: 'all', label: 'Semua status' },
  { value: 'pending', label: 'Menunggu' },
  { value: 'in_progress', label: 'Diproses' },
  { value: 'handled', label: 'Selesai' },
  { value: 'rejected', label: 'Ditolak' },
];

const STATUS_VARIANT: Record<DataRequestStatus, 'success' | 'warning' | 'info' | 'danger'> = {
  pending: 'warning',
  in_progress: 'info',
  handled: 'success',
  rejected: 'danger',
};

const STATUS_DOT: Record<DataRequestStatus, string> = {
  pending: 'bg-amber-600',
  in_progress: 'bg-sky-600',
  handled: 'bg-emerald-600',
  rejected: 'bg-white/80',
};

const CHANNEL_REQUIRED =
  'Pilih kanal yang dipakai untuk membalas pemohon. Kanal ini dicatat sebagai bukti bahwa permintaan sudah dibalas.';

function StatusBadge({ status }: { status: DataRequestStatus }) {
  return (
    <Badge variant={STATUS_VARIANT[status]} className="gap-1.5">
      <span aria-hidden="true" className={cn('size-1.5 rounded-full', STATUS_DOT[status])} />
      {REQUEST_STATUS_LABELS[status] ?? status}
    </Badge>
  );
}

function requestColumns(onOpen: (request: DataRequest) => void): ColumnDef<DataRequest>[] {
  return [
    {
      accessorKey: 'id',
      header: 'Permintaan',
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col gap-1">
          <Code>{row.original.id}</Code>
          <span className="text-caption text-muted-foreground">
            {DATA_REQUEST_TYPE_LABEL[row.original.type] ?? row.original.type}
          </span>
        </div>
      ),
    },
    {
      accessorKey: 'contact',
      header: 'Pemohon',
      cell: ({ row }) => <span className="break-all text-body-sm">{row.original.contact}</span>,
    },
    {
      accessorKey: 'created_at',
      header: 'Diajukan',
      cell: ({ row }) => (
        <span className="tabular-nums text-body-sm text-muted-foreground">
          {formatWIBTime(row.original.created_at)} · {formatWIBDate(row.original.created_at)}
        </span>
      ),
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex justify-end">
          <BusyButton variant="ghost" onClick={() => onOpen(row.original)}>
            Tindak lanjuti
          </BusyButton>
        </div>
      ),
    },
  ];
}

function FollowUpForm({
  request,
  onSaved,
  onCancel,
}: {
  request: DataRequest;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [status, setStatus] = useState<DataRequestStatus>(request.status);
  const [note, setNote] = useState(request.outcome_note ?? '');
  const [channel, setChannel] = useState(request.response_channel ?? '');
  const [channelError, setChannelError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const notify = useToast();
  const fieldId = `org-request-${request.id}`;
  const channelId = `${fieldId}-channel`;
  // Kanal tersimpan di luar daftar (mis. teks bebas lewat API atau penanda retensi)
  // tetap dapat dipilih agar simpan ulang tidak menggantinya.
  const storedChannel = request.response_channel;
  const channelOptions =
    storedChannel && !Object.hasOwn(RESPONSE_CHANNEL_LABELS, storedChannel)
      ? [[storedChannel, SYSTEM_CHANNEL_LABELS[storedChannel] ?? storedChannel], ...Object.entries(RESPONSE_CHANNEL_LABELS)]
      : Object.entries(RESPONSE_CHANNEL_LABELS);

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaveError(null);
    setChannelError(null);
    if (status === 'handled' && !channel) {
      setChannelError(CHANNEL_REQUIRED);
      document.getElementById(channelId)?.focus();
      return;
    }
    const outcomeNote = note.trim();
    setBusy(true);
    void updateOrgDataRequest(
      request.id,
      status === 'handled'
        ? { status, outcome_note: outcomeNote, response_channel: channel }
        : { status, outcome_note: outcomeNote },
    )
      .then(() => {
        notify('Permintaan data diperbarui. Log audit mencatat tindakan ini.');
        onSaved();
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.code === 'response_evidence_required') {
          setChannelError(CHANNEL_REQUIRED);
          document.getElementById(channelId)?.focus();
          return;
        }
        setSaveError(error instanceof Error ? error.message : 'Permintaan data gagal diperbarui.');
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid gap-3 rounded-md border border-border bg-muted p-3 text-body-sm sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-caption font-bold text-muted-foreground">Jenis</dt>
          <dd className="text-foreground">{DATA_REQUEST_TYPE_LABEL[request.type] ?? request.type}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-caption font-bold text-muted-foreground">Diajukan</dt>
          <dd className="tabular-nums text-foreground">
            {formatWIBTime(request.created_at)} · {formatWIBDate(request.created_at)}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 sm:col-span-2">
          <dt className="text-caption font-bold text-muted-foreground">Pemohon</dt>
          <dd className="break-all text-foreground">{request.contact}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 sm:col-span-2">
          <dt className="text-caption font-bold text-muted-foreground">Keterangan</dt>
          <dd className="break-words text-foreground">{request.note ?? '—'}</dd>
        </div>
      </dl>
      <form className="flex flex-col gap-3" noValidate onSubmit={save}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id={`${fieldId}-status`} label="Status">
            {(aria) => (
              <Select
                value={status}
                onValueChange={(value) => {
                  setStatus(value as DataRequestStatus);
                  setChannelError(null);
                }}
              >
                <SelectTrigger {...aria} aria-label={`Status permintaan ${request.id}`} className="h-11 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(REQUEST_STATUS_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <Field
            id={channelId}
            label="Kanal balasan"
            hint={status === 'handled' ? 'Wajib untuk status Selesai sebagai bukti balasan.' : undefined}
            error={channelError ?? undefined}
          >
            {(aria) => (
              <Select
                value={channel}
                onValueChange={(value) => {
                  setChannel(value);
                  setChannelError(null);
                }}
              >
                <SelectTrigger {...aria} id={channelId} aria-label={`Kanal balasan permintaan ${request.id}`} className="h-11 w-full">
                  <SelectValue placeholder="Pilih kanal balasan" />
                </SelectTrigger>
                <SelectContent>
                  {channelOptions.map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        <Field id={`${fieldId}-note`} label="Catatan hasil" hint="Ringkas tindakan yang diambil; jangan salin jawaban responden ke sini.">
          {(aria) => (
            <Textarea
              {...aria}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              aria-label={`Catatan hasil permintaan ${request.id}`}
            />
          )}
        </Field>
        {saveError ? <Banner tone="danger" title="Gagal menyimpan">{saveError}</Banner> : null}
        <DialogFooter>
          <BusyButton type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Batal
          </BusyButton>
          <BusyButton type="submit" loading={busy}>
            Simpan tindak lanjut
          </BusyButton>
        </DialogFooter>
      </form>
    </div>
  );
}

export function OrgDataRequestsPage() {
  const { state } = useScreenState('admin-org-data-requests');
  const [rows, setRows] = useState<DataRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RequestFilter>('pending');
  const [active, setActive] = useState<DataRequest | null>(null);

  const load = useCallback(() => {
    setError(null);
    return getOrgDataRequests()
      .then((data) => setRows(data))
      .catch((err: unknown) => {
        setRows([]);
        setError(err instanceof Error ? err.message : 'Daftar permintaan gagal dimuat.');
      });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const requests = useMemo(() => rows ?? [], [rows]);
  const counts = useMemo(() => {
    const result: Record<DataRequestStatus, number> = { pending: 0, in_progress: 0, handled: 0, rejected: 0 };
    for (const request of requests) result[request.status] += 1;
    return result;
  }, [requests]);
  const visible = useMemo(
    () => (filter === 'all' ? requests : requests.filter((request) => request.status === filter)),
    [filter, requests],
  );

  const columns = useMemo(() => requestColumns((request) => setActive(request)), []);

  return (
    <Shell
      kind="admin"
      title="Permintaan data"
      subtitle="Permintaan akses, koreksi, penarikan persetujuan, dan penghapusan yang diajukan responden survei organisasi Anda."
    >
      <StateView routeId="admin-org-data-requests" state={state}>
        <Card>
          <CardHeader>
            <CardTitle>Daftar permintaan</CardTitle>
            <CardDescription>
              Organisasi Anda adalah pengendali data — verifikasi pemohon, balas lewat kanal resmi, lalu catat hasilnya di sini. Setiap simpan tercatat di log audit.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {error ? (
              <ErrorState
                title="Daftar permintaan gagal dimuat"
                detail={`${error} Antrean tidak ditampilkan sampai data berhasil dimuat.`}
                action={
                  <BusyButton variant="secondary" onClick={() => void load()}>
                    Coba lagi
                  </BusyButton>
                }
              />
            ) : rows === null ? (
              <p role="status" className="text-body-sm text-muted-foreground">Memuat permintaan…</p>
            ) : rows.length === 0 ? (
              <p className="text-body-sm text-muted-foreground">
                Belum ada permintaan data dari responden organisasi Anda. Permintaan yang diajukan lewat halaman kebijakan privasi organisasi akan tampil di sini.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <Select value={filter} onValueChange={(value) => setFilter(value as RequestFilter)}>
                    <SelectTrigger aria-label="Saring permintaan menurut status" className="h-11 w-56">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {REQUEST_FILTERS.map((option) => {
                        const count = option.value === 'all' ? requests.length : counts[option.value as DataRequestStatus];
                        return (
                          <SelectItem key={option.value} value={option.value}>
                            {`${option.label} (${count})`}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>
                {visible.length === 0 ? (
                  <p className="text-body-sm text-muted-foreground">
                    {filter === 'all' ? 'Belum ada permintaan data.' : 'Tidak ada permintaan dengan status ini.'}
                  </p>
                ) : (
                  <DataTable
                    columns={columns}
                    data={visible}
                    caption="Daftar permintaan data responden organisasi"
                    emptyMessage="Tidak ada permintaan dengan status ini."
                  />
                )}
              </>
            )}
          </CardContent>
        </Card>
        <Dialog open={active !== null} onOpenChange={(open) => { if (!open) setActive(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Tindak lanjuti permintaan</DialogTitle>
              <DialogDescription>
                {active ? `${active.id} · ${DATA_REQUEST_TYPE_LABEL[active.type] ?? active.type}` : ''}
              </DialogDescription>
            </DialogHeader>
            {active ? (
              <FollowUpForm
                request={active}
                onCancel={() => setActive(null)}
                onSaved={() => {
                  setActive(null);
                  void load();
                }}
              />
            ) : null}
          </DialogContent>
        </Dialog>
      </StateView>
    </Shell>
  );
}
