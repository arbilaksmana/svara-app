"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Shell } from "../components/Shell";
import {
  Code,
  Spinner,
} from "../components/ui";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Checkbox, CheckboxField } from "../components/ui/checkbox";
import { Label } from "../components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Skeleton } from "../components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../components/ui/tooltip";
import {
  StateView,
  SuccessBanner,
  ValidationSummary,
} from "../components/StateView";
import {
  RANGE_OPTIONS,
  ResponsesAreaChart,
  ResponsesPerSurveyChart,
} from "../components/stats-charts";
import { StateLink, useScreenState } from "../lib/state";
import { cn } from "../lib/utils";
import { ROUTES, privacyRouteForOrganization } from "../lib/routes";
import { deadlineIsEndOfDay, formatCount, formatDeadline, formatWIBDate, formatWIBTime } from "../lib/summary";
import { useToast } from "../components/Toast";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "../components/ui/card";
import { Badge } from "../components/ui/badge";
import { Avatar, AvatarFallback } from "../components/ui/avatar";
import { Button as DashButton } from "../components/ui/button";
import { Field } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { Separator } from "../components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../components/ui/tabs";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../components/ui/sheet";
import { DataTable } from "../components/data-table";
import { StaleDataWarning } from "../components/StaleDataWarning";
import { AuditActor, AuditDetailSheet, AuditOutcomeBadge } from "./AuditDetail";
import { Plus } from "runeicons-react/icons/Plus";
import { ChartBar } from "runeicons-react/icons/ChartBar";
import { ChartLine } from "runeicons-react/icons/ChartLine";
import { Clock } from "runeicons-react/icons/Clock";
import { Users } from "runeicons-react/icons/Users";
import { Group } from "runeicons-react/icons/Group";
import { ShieldCheck } from "runeicons-react/icons/ShieldCheck";
import { Check } from "runeicons-react/icons/Check";
import { UserMinus } from "runeicons-react/icons/UserMinus";
import { UserPlus } from "runeicons-react/icons/UserPlus";
import { LogOut } from "runeicons-react/icons/LogOut";
import { Eye } from "runeicons-react/icons/Eye";
import { EyeClosed } from "runeicons-react/icons/EyeClosed";
import { Trash2 } from "runeicons-react/icons/Trash2";
import { Copy } from "runeicons-react/icons/Copy";
import { withIconClass } from "../components/rune-icon";
import {
  cancelAdminStatsLoad,
  cancelDataRequestsLoad,
  currentAdminData,
  loadAdminStats,
  loadBootstrap,
  loadDataRequests,
  replayEvent,
  refreshAfterWrite,
  refreshBootstrap,
  saveGrants,
  useStore,
  type AdminData,
} from "../lib/store";
import {
  countDirtyGrantDrafts,
  mergeGrantDrafts,
  newGrantScopeProblem,
  type GrantPermissions,
} from "../lib/grant-drafts";
import { crossBorderTransferText, effectiveGrantAccess, isCrossOrgGrant } from "../lib/access-insights";
import {
  adminCreateOrganization,
  adminSaveAccount,
  adminSaveGrants,
  getPlatformProfile,
  savePlatformProfile,
  fetchIntegrationEvents,
  fetchIntegrationTokens,
  integrationEventFromApiError,
  issueIntegrationToken,
  revokeIntegrationToken,
  deleteIntegrationToken,
  updateDataRequest,
  type AdminStats,
  type ChartRange,
  type DataRequest,
  type DataRequestStatus,
} from "../lib/api";
import { parseRetentionDays } from "../lib/retention";
import { channelLabel } from "../lib/request-channels";
import {
  ACCOUNT_STATUS_LABEL,
  DATA_REQUEST_TYPE_LABEL,
  ORGANIZATION_TYPE_LABEL,
  ORGANIZATION_TYPES,
  ROLE_LABEL,
} from "../lib/labels";
import type {
  AccessGrant,
  Account,
  AuditLog,
  AuditOutcome,
  EventStatus,
  IntegrationEvent,
  IntegrationTokenCredential,
  IntegrationTokenStatus,
  OrganizationSummary,
  OrganizationType,
} from "../lib/types";

/* ---------------- Dialog form ---------------- */

const PlusIcon = withIconClass(Plus);
const SurveysIcon = withIconClass(ChartBar);
const ResponsesIcon = withIconClass(ChartLine);
const AccountsIcon = withIconClass(Users);
const ActiveAccountsIcon = withIconClass(ShieldCheck);
const SuspendedAccountsIcon = withIconClass(UserMinus);
const ActivatedAccountsIcon = withIconClass(UserPlus);
const RemoveOrganizationIcon = withIconClass(LogOut);
const ActiveStatusIcon = withIconClass(Check);
const EyeIcon = withIconClass(Eye);
const EyeClosedIcon = withIconClass(EyeClosed);
const OrganizationsIcon = withIconClass(Group);
const PendingIcon = withIconClass(Clock);
const TrashIcon = withIconClass(Trash2);
const CopyIcon = withIconClass(Copy);

/**
 * Dialog modal bawaan browser: fokus terperangkap, Esc menutup, dan latar
 * `backdrop:` dari `showModal` — tanpa dependensi baru.
 */
function FormDialog({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- Primitif halaman ---------------- */

/** Tombol aksi admin: varian lama dipetakan ke varian Button shadcn; `loading` = spinner + aria-busy. */
function BusyButton({
  variant = "primary",
  loading = false,
  block = false,
  disabled,
  className,
  children,
  ...rest
}: Omit<React.ComponentProps<typeof DashButton>, "variant" | "children"> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  loading?: boolean;
  block?: boolean;
  children?: ReactNode;
}) {
  const mapped = variant === "primary" ? "default" : variant === "danger" ? "destructive" : variant;
  return (
    <DashButton
      {...rest}
      variant={mapped}
      disabled={disabled ?? loading}
      aria-busy={loading || undefined}
      className={cn(block && "w-full", className)}
    >
      {loading && <Spinner />}
      {children}
    </DashButton>
  );
}

/** Placeholder muat: Skeleton shadcn, tetap aria-busy + aria-live untuk pembaca layar. */
function LoadingState({ label = "Memuat data contoh…", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div aria-busy="true" aria-live="polite" className="flex flex-col gap-3">
      <p className="text-body-sm text-ink-muted">{label}</p>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full rounded-md" />
      ))}
    </div>
  );
}

/** Galat layar: Alert shadcn varian danger. */
function ErrorState({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return (
    <Alert variant="destructive" className="flex flex-col items-start gap-3">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="text-body-sm">
        <p>{detail}</p>
        {action}
      </AlertDescription>
    </Alert>
  );
}

/* ---------------- Ringkasan ---------------- */

const ROLE_VALUES = ["creator", "org_admin", "admin"] as const;

/** Inisial dua huruf untuk avatar daftar akun. */
function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join("") || "?"
  );
}

/** Kolom daftar akun: identitas ber-avatar, select peran/organisasi, status, jumlah cakupan, dan aksi status. */
export function accountColumns({
  organizations,
  grantCounts,
  sessionId,
  accountBusy,
  mutationsBlocked,
  onChangeRole,
  onChangeOrganization,
  onToggleStatus,
  includeOrganization = true,
  onRemoveOrganization,
}: {
  organizations: OrganizationSummary[];
  /** Jumlah grant baca/ekspor per ID akun, dihitung sekali oleh pemanggil. */
  grantCounts: Record<string, number>;
  sessionId: string | null;
  accountBusy: string | null;
  mutationsBlocked: boolean;
  onChangeRole: (accountId: string, displayName: string, chosen: string) => void;
  onChangeOrganization: (accountId: string, displayName: string, chosen: string) => void;
  onToggleStatus: (accountId: string, displayName: string, current: string) => void;
  /** False: tanpa kolom Organisasi, untuk tabel anggota di dalam drawer satu organisasi. */
  includeOrganization?: boolean;
  onRemoveOrganization?: (account: Account) => void;
}): ColumnDef<Account>[] {
  return [
    {
      accessorKey: "display_name",
      header: "Akun",
      meta: { card: "bare" },
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-9 bg-muted">
            <AvatarFallback className="text-annotation font-bold text-muted-foreground">
              {initials(row.original.display_name)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-bold text-foreground">
              <span className="min-w-32 whitespace-normal wrap-anywhere">{row.original.display_name}</span>
              {sessionId === row.original.id && (
                <Badge variant="outline" className="px-1.5 text-annotation">
                  Anda
                </Badge>
              )}
            </p>
            {row.original.email ? (
              <span className="mt-0.5 block break-all text-annotation font-normal text-muted-foreground">
                {row.original.email}
              </span>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      accessorKey: "role",
      header: "Peran",
      cell: ({ row }) => {
        const account = row.original;
        return (
          <Select
            value={account.role === "super_admin" ? "admin" : account.role}
            onValueChange={(value) =>
              onChangeRole(account.id, account.display_name, value)
            }
            disabled={
              accountBusy === account.id ||
              sessionId === account.id ||
              mutationsBlocked
            }
          >
<SelectTrigger
                aria-label={`Peran ${account.display_name}`}
                className="h-11 w-44"
              >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLE_VALUES.map((value) => (
                <SelectItem key={value} value={value}>
                  {ROLE_LABEL[value === "admin" ? "super_admin" : value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      },
    },
    ...(includeOrganization
      ? [
          {
            accessorKey: "organization_id",
            header: "Organisasi",
            cell: ({ row }) => {
              const account = row.original;
              return (
                <Select
                  value={account.organization_id ?? "__none"}
                  onValueChange={(value) =>
                    onChangeOrganization(
                      account.id,
                      account.display_name,
                      value === "__none" ? "" : value,
                    )
                  }
                  disabled={
                    accountBusy === account.id ||
                    sessionId === account.id ||
                    mutationsBlocked ||
                    account.role === "super_admin"
                  }
                >
                  <SelectTrigger
                    aria-label={`Organisasi ${account.display_name}`}
                    className="h-11 w-56"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Tanpa organisasi</SelectItem>
                    {organizations.map((organization) => (
                      <SelectItem key={organization.id} value={organization.id}>
                        {organization.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              );
            },
          } satisfies ColumnDef<Account>,
        ]
      : []),
    {
      accessorKey: "status",
      header: "Status",
      meta: { card: "bare" },
      cell: ({ row }) => (
        <Badge
          variant={row.original.status === "active" ? "success" : "secondary"}
          className="gap-1.5"
          title={ACCOUNT_STATUS_LABEL[row.original.status]}
        >
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 rounded-full",
              row.original.status === "active" ? "bg-emerald-600" : "bg-muted-foreground",
            )}
          />
          {row.original.status === "active" ? (
            <ActiveStatusIcon className="size-3" />
          ) : (
            <SuspendedAccountsIcon className="size-3" />
          )}
          <span className="sr-only @max-2xl/data-table:not-sr-only">{ACCOUNT_STATUS_LABEL[row.original.status]}</span>
        </Badge>
      ),
    },
    {
      id: "grants",
      header: "Cakupan",
      cell: ({ row }) => (
        <span className="tabular-nums">{grantCounts[row.original.id] ?? 0} cakupan</span>
      ),
    },
    {
      id: "action",
      header: "Aksi",
      meta: { card: "actions" },
      cell: ({ row }) => {
        const account = row.original;
        return (
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <BusyButton
                  variant="ghost"
                  size="icon"
                  className={
                    account.status === "active"
                      ? "text-destructive hover:bg-destructive/10 hover:text-destructive"
                      : "text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
                  }
                  aria-label={`${account.status === "active" ? "Nonaktifkan" : "Aktifkan"} ${account.display_name}`}
                  loading={accountBusy === account.id}
                  disabled={
                    accountBusy === account.id ||
                    sessionId === account.id ||
                    mutationsBlocked
                  }
                  onClick={() =>
                    onToggleStatus(account.id, account.display_name, account.status)
                  }
                >
                  {account.status === "active" ? (
                    <SuspendedAccountsIcon className="size-4" />
                  ) : (
                    <ActivatedAccountsIcon className="size-4" />
                  )}
                </BusyButton>
              </TooltipTrigger>
              <TooltipContent side="left">
                {account.status === "active" ? "Nonaktifkan akun" : "Aktifkan akun"}
              </TooltipContent>
            </Tooltip>
            {onRemoveOrganization &&
            account.role === "creator" &&
            account.organization_id !== null ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <BusyButton
                    variant="ghost"
                    size="icon"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Keluarkan ${account.display_name} dari organisasi`}
                    loading={accountBusy === account.id}
                    disabled={
                      accountBusy === account.id ||
                      sessionId === account.id ||
                      mutationsBlocked
                    }
                    onClick={() => onRemoveOrganization(account)}
                  >
                    <RemoveOrganizationIcon className="size-4" />
                  </BusyButton>
                </TooltipTrigger>
                <TooltipContent side="left">
                  Keluarkan dari organisasi
                </TooltipContent>
              </Tooltip>
            ) : null}
          </div>
        );
      },
    },
  ];
}

/** Label tipe organisasi dengan kunci bebas; nilai di luar enum tampil apa adanya. */
const ORGANIZATION_TYPE_TEXT: Record<string, string> = ORGANIZATION_TYPE_LABEL;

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

/* ---------------- Ringkasan: kartu tren, grafik, dan tabel data ---------------- */

/**
 * Kartu KPI: label, angka besar, dan ikon penanda (pola SectionCards block dashboard-01).
 * `to` membuat seluruh kartu menjadi tautan; tanpa `to` kartu tetap statis seperti sebelumnya.
 */
export function StatCard({
  label,
  value,
  icon,
  to,
  action,
}: {
  label: string;
  value: number;
  icon: ReactNode;
  to?: string;
  /** Kendali tambahan di bagian bawah kartu, mis. tombol "Lihat daftar" untuk kartu statistik. */
  action?: ReactNode;
}) {
  const card = (
    <Card className={`@container/card h-full ${to ? "transition-shadow hover:shadow-md" : ""}`}>
      <CardHeader className="@max-[220px]/card:gap-x-0 @max-[220px]/card:px-4">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
          {formatCount(value)}
        </CardTitle>
        <CardAction stack={false} className="@max-[220px]/card:hidden">
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground"
          >
            {icon}
          </span>
        </CardAction>
      </CardHeader>
      {action ? <CardFooter className="mt-auto pt-0 @max-[220px]/card:px-4">{action}</CardFooter> : null}
    </Card>
  );
  if (!to) return card;
  return (
    <StateLink
      to={to}
      className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      {card}
    </StateLink>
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

/* ---------------- Data admin dari bootstrap ---------------- */

/**
 * Akun, grant, organisasi, log audit, dan event integrasi hanya berasal dari bootstrap server. Sebelum
 * bootstrap berhasil layar menampilkan keadaan memuat; bila gagal, galat dengan "Coba lagi". Fixture klien
 * tidak pernah dirender, dan kontrol aksi baru ada setelah data server tersedia.
 */
function AdminDataGate({
  subject,
  children,
}: {
  subject: string;
  children: (data: AdminData) => ReactNode;
}) {
  const { admin, error } = useStore();
  if (admin) return <><StaleDataWarning />{children(admin)}</>;
  if (error) {
    return (
      <ErrorState
        title={`${subject} gagal dimuat`}
        detail={`${error} Tidak ada data yang ditampilkan sampai data berhasil dimuat.`}
        action={
          <BusyButton variant="secondary" onClick={() => void loadBootstrap()}>
            Coba lagi
          </BusyButton>
        }
      />
    );
  }
  return <LoadingState label={`Memuat ${subject.toLowerCase()}…`} rows={4} />;
}

/* ---------------- Akun dan izin ---------------- */

/** Jumlah kartu organisasi per halaman; kartu grid tetap ringkas saat organisasi bertambah. */
const ORGANIZATIONS_PER_PAGE = 6;

/** Kendali halaman ringkas untuk daftar kartu (sejajar dengan pagination DataTable). */
function PaginationControls({
  pageIndex,
  pageCount,
  onPageIndexChange,
  label,
}: {
  pageIndex: number;
  pageCount: number;
  onPageIndexChange: (index: number) => void;
  label: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      <p className="text-caption tabular-nums text-muted-foreground" aria-live="polite">
        {label}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <DashButton
          variant="outline"
          size="sm"
          onClick={() => onPageIndexChange(pageIndex - 1)}
          disabled={pageIndex === 0}
        >
          Sebelumnya
        </DashButton>
        <DashButton
          variant="outline"
          size="sm"
          onClick={() => onPageIndexChange(pageIndex + 1)}
          disabled={pageIndex >= pageCount - 1}
        >
          Berikutnya
        </DashButton>
      </div>
    </div>
  );
}

const CARD_PAGE_SIZE = 10;

/**
 * Daftar kartu ponsel berhalaman, pasangan tabel desktop. `resetKey` berisi pencarian dan filter:
 * mengubahnya mengembalikan daftar ke halaman pertama.
 */
function PagedCards<T>({
  items,
  resetKey = "",
  label,
  empty,
  children,
}: {
  items: T[];
  resetKey?: string;
  label: string;
  empty?: ReactNode;
  children: (item: T) => ReactNode;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const [position, setPosition] = useState({ key: resetKey, index: 0 });
  const pageCount = Math.max(1, Math.ceil(items.length / CARD_PAGE_SIZE));
  // Data dapat menyusut setelah aksi, jadi halaman tidak boleh melewati halaman terakhir.
  const page = position.key === resetKey ? Math.min(position.index, pageCount - 1) : 0;
  const start = page * CARD_PAGE_SIZE;
  const rows = items.slice(start, start + CARD_PAGE_SIZE);

  function goTo(index: number) {
    setPosition({ key: resetKey, index });
    listRef.current?.focus({ preventScroll: true });
    listRef.current?.scrollIntoView({ block: "start" });
  }

  return (
    <div className="flex flex-col gap-3 lg:hidden">
      <ul ref={listRef} tabIndex={-1} aria-label={label} className="flex scroll-mt-4 flex-col gap-3 outline-none">
        {rows.map(children)}
        {items.length === 0 ? empty : null}
      </ul>
      {pageCount > 1 && (
        <PaginationControls
          pageIndex={page}
          pageCount={pageCount}
          onPageIndexChange={goTo}
          label={`${formatCount(start + 1)}–${formatCount(start + rows.length)} dari ${formatCount(items.length)}`}
        />
      )}
    </div>
  );
}

/* ---------- Daftar akun bersama (dipakai pengelola, personal, dan anggota organisasi) ---------- */

type AccountListProps = {
  /** Membedakan dua daftar akun di halaman yang sama bagi pembaca layar. */
  name: string;
  accounts: AdminData["accounts"];
  organizations: OrganizationSummary[];
  grantCounts: Record<string, number>;
  session: { id: string } | null;
  accountBusy: string | null;
  mutationsBlocked: boolean;
  changeRole: (accountId: string, displayName: string, chosen: string) => void;
  changeOrganization: (
    accountId: string,
    displayName: string,
    chosen: string,
  ) => void;
  toggleStatus: (
    accountId: string,
    displayName: string,
    current: string,
  ) => void;
};

function AccountList({
  name,
  accounts,
  organizations,
  grantCounts,
  session,
  accountBusy,
  mutationsBlocked,
  changeRole,
  changeOrganization,
  toggleStatus,
}: AccountListProps) {
  return (
    <>
              <div className="hidden lg:block">
                <DataTable
                  columns={accountColumns({
                    organizations,
                    grantCounts,
                    sessionId: session?.id ?? null,
                    accountBusy,
                    mutationsBlocked,
                    onChangeRole: changeRole,
                    onChangeOrganization: changeOrganization,
                    onToggleStatus: toggleStatus,
                  })}
                  data={accounts}
                  compact
                  filterPlaceholder="Cari nama, peran, atau organisasi"
                  filterText={(account) => {
                    const organization =
                      organizations.find(
                        (item) => item.id === account.organization_id,
                      )?.name ?? "";
                    return `${account.display_name} ${account.email ?? ""} ${ROLE_LABEL[account.role]} ${organization} ${ACCOUNT_STATUS_LABEL[account.status]}`;
                  }}
                  caption={`${name}: peran, organisasi, status, cakupan, dan aksi`}
                  emptyMessage="Belum ada akun."
                  cellClassName="px-3"
                />
              </div>

              <PagedCards items={accounts} label={name}>
              {(a) => (
                <li
                  key={a.id}
                  className="flex flex-col gap-3 rounded-lg border border-border p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar className="size-9 bg-muted">
                        <AvatarFallback className="text-annotation font-bold text-muted-foreground">
                          {initials(a.display_name)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-body font-bold text-foreground">
                          <span className="truncate">{a.display_name}</span>
                          {session?.id === a.id && (
                            <Badge variant="outline" className="px-1.5 text-annotation">
                              Anda
                            </Badge>
                          )}
                        </p>
                        {a.email ? (
                          <p className="break-all text-annotation text-muted-foreground">
                            {a.email}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <Badge
                      variant={a.status === "active" ? "success" : "secondary"}
                      className="gap-1.5"
                      title={ACCOUNT_STATUS_LABEL[a.status]}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 rounded-full",
                          a.status === "active" ? "bg-emerald-600" : "bg-muted-foreground",
                        )}
                      />
                      {a.status === "active" ? (
                        <ActiveStatusIcon className="size-3" />
                      ) : (
                        <SuspendedAccountsIcon className="size-3" />
                      )}
                      <span className="sr-only">{ACCOUNT_STATUS_LABEL[a.status]}</span>
                    </Badge>
                  </div>
                  <label className="flex flex-col gap-1 text-caption font-bold text-muted-foreground">
                    Peran
                    <Select
                      value={a.role === "super_admin" ? "admin" : a.role}
                      disabled={
                        accountBusy === a.id ||
                        session?.id === a.id ||
                        mutationsBlocked
                      }
                      onValueChange={(value) =>
                        changeRole(a.id, a.display_name, value)
                      }
                    >
                      <SelectTrigger
                        aria-label={`Peran ${a.display_name}`}
                        className="h-11 w-full font-normal"
                      >
                        <SelectValue>{ROLE_LABEL[a.role]}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="creator">{ROLE_LABEL.creator}</SelectItem>
                        <SelectItem value="org_admin">{ROLE_LABEL.org_admin}</SelectItem>
                        <SelectItem value="admin">{ROLE_LABEL.super_admin}</SelectItem>
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="flex flex-col gap-1 text-caption font-bold text-muted-foreground">
                    Organisasi
                    <Select
                      value={a.organization_id ?? "__none"}
                      disabled={
                        accountBusy === a.id ||
                        session?.id === a.id ||
                        mutationsBlocked ||
                        a.role === "super_admin"
                      }
                      onValueChange={(value) =>
                        changeOrganization(
                          a.id,
                          a.display_name,
                          value === "__none" ? "" : value,
                        )
                      }
                    >
                      <SelectTrigger
                        aria-label={`Organisasi ${a.display_name}`}
                        className="h-11 w-full font-normal"
                      >
                        <SelectValue>{organizations.find((organization) => organization.id === a.organization_id)?.name ?? "Tanpa organisasi"}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">Tanpa organisasi</SelectItem>
                        {organizations.map((organization) => (
                          <SelectItem key={organization.id} value={organization.id}>
                            {organization.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                  <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                    <span className="text-caption text-muted-foreground">
                      {grantCounts[a.id] ?? 0} cakupan
                    </span>
                    <BusyButton
                      variant="secondary"
                      loading={accountBusy === a.id}
                      disabled={
                        accountBusy === a.id ||
                        session?.id === a.id ||
                        mutationsBlocked
                      }
                      onClick={() => toggleStatus(a.id, a.display_name, a.status)}
                    >
                      {a.status === "active" ? "Nonaktifkan" : "Aktifkan"}
                    </BusyButton>
                  </div>
                </li>
              )}
            </PagedCards>
    </>
  );
}

/* ---------- Editor cakupan izin per organisasi ---------- */

/** Kolom tabel cakupan izin: akun, survei, tiga izin, tujuan, dan masa berlaku. */
export function grantColumns({
  accounts,
  surveys,
  grants,
  onToggle,
  onRevoke,
  revokeBusyId,
  revokeDisabled,
}: {
  accounts: AdminData["accounts"];
  surveys: AdminData["surveys"];
  grants: Record<string, GrantPermissions>;
  onToggle: (grant: AccessGrant, key: keyof GrantPermissions, value: boolean) => void;
  onRevoke: (grant: AccessGrant) => void;
  revokeBusyId: string | null;
  revokeDisabled: boolean;
}): ColumnDef<AccessGrant>[] {
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const surveyById = new Map(surveys.map((s) => [s.id, s]));
  const toggle = (g: AccessGrant, key: keyof GrantPermissions, value: boolean) => {
    onToggle(g, key, value);
  };
  return [
    {
      id: "account",
      accessorFn: (g) =>
        accountById.get(g.account_id)?.display_name ?? g.account_id,
      header: "Akun",
      meta: { card: "bare" },
      cell: ({ row }) => {
        const g = row.original;
        const acc = accountById.get(g.account_id);
        return (
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar className="size-8 bg-muted">
              <AvatarFallback className="text-annotation font-bold text-muted-foreground">
                {initials(acc?.display_name ?? g.account_id)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="whitespace-normal wrap-anywhere font-bold text-foreground">
                {acc?.display_name ?? g.account_id}
              </p>
              <p className="text-caption text-muted-foreground">
                {acc ? ROLE_LABEL[acc.role] : "Akun tidak ditemukan"}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      id: "survey",
      accessorFn: (g) =>
        g.survey_id
          ? (surveyById.get(g.survey_id)?.title ?? g.survey_id)
          : "Tanpa survei",
      header: "Survei",
      cell: ({ row }) => {
        const g = row.original;
        const title = g.survey_id
          ? (surveyById.get(g.survey_id)?.title ?? g.survey_id)
          : "Tanpa survei";
        return (
          <span
            className="block whitespace-normal wrap-anywhere text-body-sm @2xl/data-table:max-w-52"
            title={title}
          >
            {title}
          </span>
        );
      },
    },
    {
      id: "permissions",
      header: "Izin",
      cell: ({ row }) => {
        const g = row.original;
        const current = grants[g.id] ?? {
          read: g.can_read_individual,
          export: g.can_export,
          text: g.can_read_free_text,
        };
        // Target sentuh tetap memadai tanpa memakai satu CheckboxField penuh per izin:
        // kotak 24px dan label setinggi 44px, tetapi ketiga izin tetap dapat wrap dalam satu sel.
        return (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {(
              [
                ["read", "Baca"],
                ["export", "Ekspor"],
                ["text", "Teks bebas"],
              ] as Array<[keyof GrantPermissions, string]>
            ).map(([key, label]) => (
              <span key={key} className="flex items-center gap-1">
                <Checkbox
                  id={`${g.id}-${key}`}
                  className="size-6"
                  checked={current[key]}
                  onCheckedChange={(value) => toggle(g, key, value === true)}
                />
                <Label
                  htmlFor={`${g.id}-${key}`}
                  className="inline-flex min-h-11 cursor-pointer items-center px-1.5 text-body-sm font-normal"
                >
                  {label}
                </Label>
              </span>
            ))}
          </div>
        );
      },
    },
    {
      accessorKey: "purpose",
      header: "Tujuan & berlaku",
      cell: ({ row }) => {
        const g = row.original;
        const expired =
          g.expires_at !== null && Date.parse(g.expires_at) <= Date.now();
        return (
          <div className="flex min-w-0 flex-col gap-0.5">
            <span
              className="block whitespace-normal wrap-anywhere text-body-sm text-muted-foreground @2xl/data-table:max-w-52"
              title={g.purpose ?? undefined}
            >
              {g.purpose ?? "—"}
            </span>
            <span className="flex items-center gap-1.5 text-caption text-muted-foreground">
              {g.expires_at
                ? formatWIBDate(g.expires_at)
                : "Tanpa batas waktu"}
              {expired && <Badge variant="danger">Kedaluwarsa</Badge>}
            </span>
          </div>
        );
      },
    },
    {
      id: "actions",
      header: "Aksi",
      enableSorting: false,
      enableHiding: false,
      meta: { card: "actions" },
      cell: ({ row }) => {
        const g = row.original;
        const acc = accountById.get(g.account_id);
        const surveyTitle = g.survey_id
          ? (surveyById.get(g.survey_id)?.title ?? g.survey_id)
          : "tanpa survei";
        return (
          <div className="flex @2xl/data-table:justify-end">
            <Tooltip>
              <TooltipTrigger asChild>
                <BusyButton
                  variant="ghost"
                  size="icon"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  aria-label={`Cabut cakupan ${acc?.display_name ?? g.account_id} untuk ${surveyTitle}`}
                  loading={revokeBusyId === g.id}
                  disabled={revokeDisabled || revokeBusyId !== null}
                  onClick={() => onRevoke(g)}
                >
                  <TrashIcon aria-hidden="true" className="size-4" />
                </BusyButton>
              </TooltipTrigger>
              <TooltipContent side="left">Cabut cakupan</TooltipContent>
            </Tooltip>
          </div>
        );
      },
    },
  ];
}

function GrantsEditor({
  accessGrants,
  accounts,
  allAccounts,
  surveys,
  mutationsBlocked,
  state,
  scopeKind = "org",
}: {
  accessGrants: AdminData["accessGrants"];
  accounts: AdminData["accounts"];
  allAccounts: AdminData["accounts"];
  surveys: AdminData["surveys"];
  mutationsBlocked: boolean;
  state: string;
  scopeKind?: "org" | "personal";
}) {
  const ownerById = new Map(allAccounts.map((a) => [a.id, a.display_name]));
  const notify = useToast();
  const { grants: storedGrants } = useStore();
  const [grants, setGrants] = useState(() =>
    Object.fromEntries(
      accessGrants.map((g) => [
        g.id,
        {
      read: storedGrants[g.id]?.read ?? g.can_read_individual,
      export: storedGrants[g.id]?.export ?? g.can_export,
      text: storedGrants[g.id]?.text ?? g.can_read_free_text,
        },
      ]),
    ),
  );
  const [dirtyGrantIds, setDirtyGrantIds] = useState<ReadonlySet<string>>(new Set());
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scopeAccount, setScopeAccount] = useState<string | null>(null);
  const memberIds = new Set(accounts.map((a) => a.id));
  const scopedSurveys = surveys.filter((s) => memberIds.has(s.owner_id));
  const [scopeSurvey, setScopeSurvey] = useState(scopedSurveys[0]?.id ?? "");
  const scopeSurveyRow = scopedSurveys.find((s) => s.id === scopeSurvey);
  const scopeOwnerId = scopeSurveyRow?.owner_id ?? null;
  const scopeSurveyOrgId = scopeSurveyRow?.organization_id ?? null;
  const [scopeRead, setScopeRead] = useState(false);
  const [scopeExport, setScopeExport] = useState(false);
  const [scopeText, setScopeText] = useState(false);
  const [scopeBusy, setScopeBusy] = useState(false);
  const [scopePurpose, setScopePurpose] = useState("");
  const [scopeExpiry, setScopeExpiry] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<AccessGrant | null>(null);
  const [revokeBusyId, setRevokeBusyId] = useState<string | null>(null);

  useEffect(() => {
    // Refresh bootstrap tidak boleh menghapus draft yang masih dirty; baris bersih mengikuti server.
    setGrants((current) => mergeGrantDrafts(accessGrants, current, dirtyGrantIds));
  }, [accessGrants, storedGrants, dirtyGrantIds]);

  const toggleGrantPermission = (grant: AccessGrant, key: keyof GrantPermissions, value: boolean) => {
    const server = {
      read: grant.can_read_individual,
      export: grant.can_export,
      text: grant.can_read_free_text,
    };
    const current = grants[grant.id] ?? server;
    const next = { ...current, [key]: value };
    setGrants((previous) => ({ ...previous, [grant.id]: next }));
    setDirtyGrantIds((previous) => {
      const updated = new Set(previous);
      if (next.read === server.read && next.export === server.export && next.text === server.text) {
        updated.delete(grant.id);
      } else {
        updated.add(grant.id);
      }
      return updated;
    });
    setSaved(false);
  };

  const revokeAccount = revokeTarget
    ? accounts.find((a) => a.id === revokeTarget.account_id)
    : undefined;
  const revokeSurvey = revokeTarget?.survey_id
    ? surveys.find((s) => s.id === revokeTarget.survey_id)
    : undefined;
  const dirtyGrantCount = countDirtyGrantDrafts(accessGrants, grants);

  /**
   * Pencabutan = PUT replace tanpa baris grant tersebut (BR-06: expires_at lampau ditolak,
   * jadi cabut = hapus baris). Baris lain akun yang sama dikirim dengan nilai server sehingga
   * draft checkbox yang belum disimpan tidak ikut tertulis diam-diam.
   */
  const confirmRevoke = () => {
    const target = revokeTarget;
    if (!target || revokeBusyId !== null) return;
    if (dirtyGrantCount > 0) {
      notify("Simpan atau batalkan perubahan izin yang belum disimpan sebelum mencabut cakupan.", "danger");
      return;
    }
    setRevokeBusyId(target.id);
    const rows = accessGrants
      .filter((g) => g.account_id === target.account_id && g.id !== target.id)
      .map((g) => {
        return {
          survey_id: g.survey_id,
          can_read_individual: g.can_read_individual,
          can_export: g.can_export,
          can_read_free_text: g.can_read_free_text,
          purpose: g.purpose,
          expires_at: g.expires_at,
        };
      });
    void adminSaveGrants(target.account_id, rows)
      .then(async () => {
        await refreshAfterWrite();
        setRevokeTarget(null);
        notify("Cakupan izin dicabut.");
      })
      .catch((error: unknown) =>
        notify(
          error instanceof Error ? error.message : "Pencabutan gagal.",
          "danger",
        ),
      )
      .finally(() => setRevokeBusyId(null));
  };

  return (
    <div className="flex flex-col gap-4">
      {scopedSurveys.length === 0 && accounts.length > 0 && (
        <p className="rounded-lg border border-dashed border-border p-4 text-center text-body-sm text-muted-foreground">
          Anggota belum memiliki survei. Cakupan baru hanya bisa dibuat untuk
          survei milik{" "}
          {scopeKind === "personal"
            ? "akun personal lain"
            : "anggota organisasi ini"}
          .
        </p>
      )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-caption text-muted-foreground">
                {Array.from(new Set(accessGrants.map((g) => g.account_id)))
                  .map((id) => {
                    const acc = accounts.find((a) => a.id === id);
                    const count = accessGrants.filter(
                      (g) => g.account_id === id,
                    ).length;
                    return `${acc?.display_name ?? id} — ${count} izin`;
                  })
                  .join(" · ") || "Belum ada cakupan"}
              </p>
              <BusyButton
                disabled={dirtyGrantCount > 0}
                onClick={() =>
                  setScopeAccount(
                    accounts.find(
                      (a) => a.role !== "super_admin" && a.id !== scopeOwnerId,
                    )?.id ?? null,
                  )
                }
              >
                <PlusIcon aria-hidden="true" className="size-4" />
                Tambah cakupan
              </BusyButton>
            </div>
            {accessGrants.length === 0 && (
              <p className="rounded-lg border border-dashed border-border p-6 text-center text-body-sm text-muted-foreground">
                Belum ada cakupan. Tambahkan cakupan untuk memberi satu akun akses
                ke satu survei.
              </p>
            )}
            {accessGrants.length > 0 && (
              <DataTable
                cards
                columns={grantColumns({
                  accounts,
                  surveys,
                  grants,
                  onToggle: toggleGrantPermission,
                  onRevoke: setRevokeTarget,
                  revokeBusyId,
                  revokeDisabled:
                    mutationsBlocked ||
                    dirtyGrantCount > 0 ||
                    state === "loading" ||
                    state === "validation" ||
                    state === "closed",
                })}
                data={accessGrants}
                compact
                filterPlaceholder="Cari akun atau survei"
                filterText={(g) => {
                  const acc = accounts.find((a) => a.id === g.account_id);
                  const survey = surveys.find((s) => s.id === g.survey_id);
                  return `${acc?.display_name ?? g.account_id} ${acc ? ROLE_LABEL[acc.role] : ""} ${survey?.title ?? "tanpa survei"} ${g.purpose ?? ""} ${g.can_read_individual ? "baca" : ""} ${g.can_export ? "ekspor" : ""} ${g.can_read_free_text ? "teks bebas" : ""}`;
                }}
                caption="Cakupan izin: akun, survei, izin, tujuan, dan masa berlaku"
                emptyMessage="Tidak ada cakupan yang cocok dengan pencarian."
              />
            )}
            {dirtyGrantCount > 0 && (
              <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-body-sm text-amber-900" role="status">
                {dirtyGrantCount} perubahan izin belum disimpan. Simpan atau batalkan perubahan ini sebelum menambah atau mencabut cakupan.
              </p>
            )}

            <FormDialog
              open={scopeAccount !== null}
              title="Tambah cakupan izin"
              description="Pilih akun dan survei, lalu tentukan akses baca, ekspor, dan teks bebasnya."
              onClose={() => setScopeAccount(null)}
            >
              <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
                <label className="flex min-w-0 flex-col gap-1 text-caption font-bold text-muted-foreground">
                  Akun
                  <Select
                    value={scopeAccount ?? ""}
                    onValueChange={(value) => {
                      setScopeAccount(value);
                      // Survei milik akun terpilih tidak ditawarkan; bila sedang terpilih,
                      // pindahkan ke survei pertama yang bukan miliknya.
                      if (
                        scopedSurveys.find((s) => s.id === scopeSurvey)
                          ?.owner_id === value
                      ) {
                        setScopeSurvey(
                          scopedSurveys.find((s) => s.owner_id !== value)?.id ??
                            "",
                        );
                      }
                    }}
                  >
                    <SelectTrigger
                      aria-label="Akun untuk cakupan baru"
                      className="h-11 w-full min-w-0 font-normal"
                    >
                      <SelectValue placeholder="Pilih akun" />
                    </SelectTrigger>
                    <SelectContent>
                      {accounts
                        .filter((a) => {
                          if (a.role === "super_admin" || a.id === scopeOwnerId) {
                            return false;
                          }
                          // org_admin sudah mengelola seluruh survei organisasinya;
                          // grant untuk survei itu tidak menambah akses apa pun.
                          return !(
                            a.role === "org_admin" &&
                            a.organization_id != null &&
                            scopeSurveyOrgId != null &&
                            a.organization_id === scopeSurveyOrgId
                          );
                        })
                        .map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            {a.display_name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </label>
                <label className="flex min-w-0 flex-col gap-1 text-caption font-bold text-muted-foreground">
                  Survei
                  <Select value={scopeSurvey} onValueChange={setScopeSurvey}>
                    <SelectTrigger
                      aria-label="Survei untuk cakupan baru"
                      className="h-11 w-full min-w-0 font-normal"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {scopedSurveys
                        .filter((s) => s.owner_id !== scopeAccount)
                        .map((survey) => (
                          <SelectItem key={survey.id} value={survey.id}>
                            {survey.title} — {ownerById.get(survey.owner_id) ?? "pemilik tidak dikenal"}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </label>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <CheckboxField
                  id="scope-read"
                  label="Baca jawaban individual"
                  checked={scopeRead}
                  onChange={setScopeRead}
                />
                <CheckboxField
                  id="scope-export"
                  label="Ekspor data"
                  checked={scopeExport}
                  onChange={setScopeExport}
                />
                <CheckboxField
                  id="scope-text"
                  label="Baca teks bebas"
                  checked={scopeText}
                  onChange={setScopeText}
                />
              </div>
              <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
                <Field
                  id="scope-purpose"
                  label="Tujuan akses"
                  required
                  hint="3-300 karakter; tercatat di audit dan wajib menurut kontrak server."
                >
                  {(aria) => (
                    <Input
                      {...aria}
                      value={scopePurpose}
                      maxLength={300}
                      onChange={(event) => setScopePurpose(event.target.value)}
                      placeholder="Mis. pendampingan pengisian kelas uji"
                    />
                  )}
                </Field>
                <Field
                  id="scope-expiry"
                  label="Berlaku hingga"
                  hint="Opsional. Kosongkan untuk cakupan tanpa batas waktu."
                >
                  {(aria) => (
                    <Input
                      {...aria}
                      type="date"
                      min={new Date().toISOString().slice(0, 10)}
                      value={scopeExpiry}
                      onChange={(event) => setScopeExpiry(event.target.value)}
                    />
                  )}
                </Field>
              </div>
              <BusyButton
                className="mt-3"
                variant="secondary"
                loading={scopeBusy}
                disabled={
                  scopeBusy ||
                  mutationsBlocked ||
                  !scopeAccount ||
                  !scopeSurvey ||
                  scopePurpose.trim().length < 3
                }
                onClick={() => {
                  if (!scopeAccount) return;
                  const accountId = scopeAccount;
                  const surveyId = scopeSurvey;
                  if (!scopedSurveys.some((survey) => survey.id === surveyId)) {
                    notify("Survei cakupan tidak lagi termasuk lingkup ini. Pilih ulang survei.", "danger");
                    return;
                  }
                  const grantAccount = allAccounts.find((account) => account.id === accountId) ?? accounts.find((account) => account.id === accountId);
                  const scopeProblem = newGrantScopeProblem(grantAccount, scopeSurveyRow, accessGrants);
                  if (scopeProblem === 'duplicate') {
                    notify("Akun ini sudah memiliki cakupan untuk survei tersebut.", "danger");
                    return;
                  }
                  if (scopeProblem === 'owner_redundant') {
                    notify("Pemilik survei sudah mengelola surveinya; cakupan baru tidak diperlukan.", "danger");
                    return;
                  }
                  if (scopeProblem === 'org_admin_redundant') {
                    notify("org_admin organisasi survei sudah mengelola survei ini; cakupan baru tidak diperlukan.", "danger");
                    return;
                  }
                  const rows = accessGrants
                    .filter(
                      (grant) =>
                        grant.account_id === accountId &&
                        grant.survey_id !== surveyId,
                    )
                    .map((grant) => {
                      return {
                        survey_id: grant.survey_id,
                        can_read_individual: grant.can_read_individual,
                        can_export: grant.can_export,
                        can_read_free_text: grant.can_read_free_text,
                        purpose: grant.purpose,
                        expires_at: grant.expires_at,
                      };
                    });
                  const purpose = scopePurpose.trim();
                  if (purpose.length < 3 || purpose.length > 300) {
                    notify(
                      "Tujuan cakupan wajib diisi 3-300 karakter.",
                      "danger",
                    );
                    return;
                  }
                  rows.push({
                    survey_id: surveyId,
                    can_read_individual: scopeRead,
                    can_export: scopeExport,
                    can_read_free_text: scopeText,
                    purpose,
                    expires_at: scopeExpiry
                      ? new Date(scopeExpiry + "T23:59:59+07:00").toISOString()
                      : null,
                  });
                  setScopeBusy(true);
                  void adminSaveGrants(accountId, rows)
                    .then(async () => {
                      await refreshAfterWrite();
                      const created = currentAdminData()?.accessGrants.find(
                        (grant) =>
                          grant.account_id === accountId &&
                          grant.survey_id === surveyId,
                      );
                      if (created) {
                        setGrants((prev) => ({
                          ...prev,
                          [created.id]: {
                            read: scopeRead,
                            export: scopeExport,
                            text: scopeText,
                          },
                        }));
                      }
                      setScopeAccount(null);
                      setScopePurpose("");
                      setScopeExpiry("");
                      notify("Cakupan izin berhasil disimpan.");
                    })
                    .catch((error: unknown) =>
                      notify(
                        error instanceof Error
                          ? error.message
                          : "Cakupan gagal disimpan.",
                        "danger",
                      ),
                    )
                    .finally(() => setScopeBusy(false));
                }}
              >
                Simpan cakupan
              </BusyButton>
            </FormDialog>
            <FormDialog
              open={revokeTarget !== null}
              title="Cabut cakupan izin?"
              description={
                revokeTarget
                  ? `${revokeAccount?.display_name ?? revokeTarget.account_id} — ${revokeSurvey?.title ?? revokeTarget.survey_id ?? "tanpa survei"}. Akses langsung dicabut dan tindakan ini tercatat di log audit.`
                  : ""
              }
              onClose={() => {
                if (revokeBusyId === null) setRevokeTarget(null);
              }}
            >
              <div className="mt-4 flex justify-end gap-2">
                <BusyButton
                  variant="secondary"
                  disabled={revokeBusyId !== null}
                  onClick={() => setRevokeTarget(null)}
                >
                  Batal
                </BusyButton>
                <BusyButton
                  variant="danger"
                  loading={revokeBusyId !== null}
                  onClick={confirmRevoke}
                >
                  Cabut cakupan
                </BusyButton>
              </div>
            </FormDialog>
            <Separator />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-caption text-muted-foreground">
                Perubahan berlaku setelah disimpan.
                {dirtyGrantCount > 0 ? ` ${dirtyGrantCount} perubahan belum disimpan.` : " Tidak ada perubahan belum disimpan."}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <BusyButton
                  variant="secondary"
                  disabled={dirtyGrantCount === 0 || busy}
                  onClick={() => {
                    setGrants(mergeGrantDrafts(accessGrants, {}, new Set()));
                    setDirtyGrantIds(new Set());
                    setSaved(false);
                    notify("Perubahan izin yang belum disimpan dibatalkan.");
                  }}
                >
                  Batalkan perubahan
                </BusyButton>
              <BusyButton
                onClick={() => {
                  setBusy(true);
                  void saveGrants(grants)
                    .then(() => {
                      setDirtyGrantIds(new Set());
                      setSaved(true);
                      notify("Izin akun berhasil disimpan.");
                    })
                    .catch((error: unknown) =>
                      notify(
                        error instanceof Error
                          ? error.message
                          : "Izin gagal disimpan.",
                        "danger",
                      ),
                    )
                    .finally(() => setBusy(false));
                }}
                disabled={
                  state === "loading" ||
                  state === "validation" ||
                  state === "closed" ||
                  busy ||
                  accessGrants.length === 0 ||
                  dirtyGrantCount === 0
                }
                loading={busy}
              >
                Simpan izin
              </BusyButton>
              </div>
            </div>
            {saved && dirtyGrantCount === 0 && (
              <SuccessBanner title="Izin tersimpan">
                Perubahan izin sudah berlaku.
              </SuccessBanner>
            )}
    </div>
  );
}

/* ---------- Drawer detail organisasi ---------- */

/** Satu sel profil organisasi: label kecil di atas nilai. */
function ProfileField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-body-sm text-foreground">{children}</dd>
    </div>
  );
}

/** Tautan kebijakan organisasi; kosong ditampilkan sebagai garis. */
function ProfileUrl({
  value,
  href,
  label,
}: {
  value?: string;
  /** Tujuan klik bila berbeda dari nilai yang ditampilkan (mis. dokumen privasi ber-konteks organisasi). */
  href?: string;
  label?: string;
}) {
  const target = href ?? value;
  if (!target) return <span className="text-muted-foreground">—</span>;
  return (
    <a
      href={target}
      target="_blank"
      rel="noreferrer"
      className="break-all text-primary underline-offset-4 hover:underline"
    >
      {label ?? value}
    </a>
  );
}

/* ---------------- Tab Survei: akses efektif anggota ---------------- */

type MemberSurveyAccess = {
  id: string;
  account: AdminData["accounts"][number];
  survey: AdminData["surveys"][number];
  source: "Milik" | "Organisasi" | "Cakupan";
  access: string;
};

const SURVEY_ACCESS_SOURCE_VARIANT: Record<
  MemberSurveyAccess["source"],
  "success" | "info" | "secondary"
> = {
  Milik: "success",
  Organisasi: "info",
  Cakupan: "secondary",
};

/** Kolom akses survei per anggota: identitas, judul survei (dengan pemilik bila berbeda), sumber, dan izin. */
function memberSurveyColumns({
  allAccounts,
}: {
  allAccounts: AdminData["accounts"];
}): ColumnDef<MemberSurveyAccess>[] {
  const ownerById = new Map(allAccounts.map((a) => [a.id, a.display_name]));
  return [
    {
      id: "account",
      accessorFn: (row) => row.account.display_name,
      header: "Anggota",
      meta: { card: "bare" },
      cell: ({ row }) => {
        const { account } = row.original;
        return (
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar className="size-8 bg-muted">
              <AvatarFallback className="text-annotation font-bold text-muted-foreground">
                {initials(account.display_name)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate font-bold text-foreground @max-2xl/data-table:whitespace-normal @max-2xl/data-table:wrap-anywhere">
                {account.display_name}
              </p>
              <p className="text-caption text-muted-foreground">
                {ROLE_LABEL[account.role]}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      id: "survey",
      accessorFn: (row) => row.survey.title,
      header: "Survei",
      cell: ({ row }) => {
        const { account, survey } = row.original;
        const ownerName = ownerById.get(survey.owner_id);
        return (
          <div className="flex min-w-0 flex-col gap-0.5">
            <span
              className="block whitespace-normal wrap-anywhere text-body-sm @2xl/data-table:max-w-64"
              title={survey.title}
            >
              {survey.title}
            </span>
            {survey.owner_id !== account.id && ownerName && (
              <span className="text-caption text-muted-foreground">
                Pemilik: {ownerName}
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: "source",
      header: "Sumber",
      enableSorting: false,
      cell: ({ row }) => (
        <Badge variant={SURVEY_ACCESS_SOURCE_VARIANT[row.original.source]}>
          {row.original.source}
        </Badge>
      ),
    },
    {
      accessorKey: "access",
      header: "Akses",
      cell: ({ row }) => (
        <span className="text-body-sm">{row.original.access}</span>
      ),
    },
  ];
}

function OrgDetailDrawer({
  orgId,
  onClose,
  onOpenOrg,
  organizations,
  accounts,
  accessGrants,
  surveys,
  grantCounts,
  session,
  accountBusy,
  mutationsBlocked,
  changeRole,
  changeOrganization,
  toggleStatus,
  removeOrganization,
  state,
}: {
  orgId: string | null;
  onClose: () => void;
  onOpenOrg: (orgId: string) => void;
  organizations: AdminData["organizations"];
  accounts: AdminData["accounts"];
  accessGrants: AdminData["accessGrants"];
  surveys: AdminData["surveys"];
  grantCounts: Record<string, number>;
  session: { id: string } | null;
  accountBusy: string | null;
  mutationsBlocked: boolean;
  changeRole: (accountId: string, displayName: string, chosen: string) => void;
  changeOrganization: (
    accountId: string,
    displayName: string,
    chosen: string,
  ) => void;
  toggleStatus: (
    accountId: string,
    displayName: string,
    current: string,
  ) => void;
  removeOrganization: (account: Account) => void;
  state: string;
}) {
  const organization = organizations.find((o) => o.id === orgId) ?? null;
  const members = useMemo(
    () =>
      organization
        ? accounts.filter((a) => a.organization_id === organization.id)
        : [],
    [organization, accounts],
  );
  const memberIds = useMemo(() => new Set(members.map((m) => m.id)), [members]);
  const orgGrants = useMemo(
    () => accessGrants.filter((g) => memberIds.has(g.account_id)),
    [accessGrants, memberIds],
  );
  const activeMemberCount = members.filter(
    (m) => m.status === "active",
  ).length;
  const expiredGrantCount = orgGrants.filter(
    (g) => g.expires_at !== null && Date.parse(g.expires_at) <= Date.now(),
  ).length;
  /**
   * Nilai bawaan `/privacy` berarti organisasi memakai dokumen platform; tautan harus membawanya ke
   * dokumen ber-konteks organisasi (`/privacy?org=…`) agar isinya benar. URL kustom (mis. domain
   * organisasi) dibiarkan apa adanya.
   */
  const privacyHref =
    organization && organization.policy_url === ROUTES.privacy
      ? privacyRouteForOrganization(organization.id)
      : (organization?.policy_url ?? "");

  /**
   * Survei yang benar-benar dapat diakses anggota, selaras canManageSurvey + grantFor di
   * server: survei miliknya (selama masih anggota organisasi), seluruh survei organisasi
   * untuk org_admin, dan grant yang masih berlaku. Grant tanpa centang izin tetap memberi
   * akses metadata dan — selama survei mengizinkan hasil — agregat, jadi tetap ditampilkan.
   * Sumber yang lebih kuat menutupi yang lebih lemah untuk survei yang sama; grant
   * kedaluwarsa tidak memberi akses sehingga tidak dihitung.
   */
  const { settings: surveySettings } = useStore();
  const memberSurveyRows = useMemo(() => {
    if (!organization) return [];
    const surveyById = new Map(surveys.map((s) => [s.id, s]));
    const now = Date.now();
    const rows: MemberSurveyAccess[] = [];
    const orderedMembers = [...members].sort((a, b) =>
      a.display_name.localeCompare(b.display_name, "id"),
    );
    for (const member of orderedMembers) {
      const covered = new Set<string>();
      const push = (
        survey: AdminData["surveys"][number],
        source: MemberSurveyAccess["source"],
        access: string,
      ) => {
        if (covered.has(survey.id)) return;
        covered.add(survey.id);
        rows.push({
          id: `${member.id}|${survey.id}|${source}`,
          account: member,
          survey,
          source,
          access,
        });
      };
      for (const survey of surveys) {
        if (
          survey.owner_id === member.id &&
          (survey.organization_id === null ||
            survey.organization_id === organization.id)
        ) {
          push(survey, "Milik", "Akses penuh");
        }
      }
      if (member.role === "org_admin") {
        for (const survey of surveys) {
          if (survey.organization_id === organization.id) {
            push(survey, "Organisasi", "Akses penuh");
          }
        }
      }
      for (const grant of orgGrants) {
        if (
          grant.account_id !== member.id ||
          !grant.survey_id ||
          covered.has(grant.survey_id)
        ) {
          continue;
        }
        if (grant.expires_at !== null && Date.parse(grant.expires_at) <= now) {
          continue;
        }
        const survey = surveyById.get(grant.survey_id);
        if (!survey) continue;
        push(survey, "Cakupan", effectiveGrantAccess(grant, surveySettings[survey.id]));
      }
    }
    return rows.sort(
      (a, b) =>
        a.account.display_name.localeCompare(b.account.display_name, "id") ||
        a.survey.title.localeCompare(b.survey.title, "id"),
    );
  }, [organization, members, surveys, orgGrants, surveySettings]);

  /**
   * Grant yang dipegang akun di luar anggota organisasi ke survei organisasi ini. Tabel
   * Cakupan hanya memuat grant milik anggota, jadi cakupan masuk perlu ditampilkan terpisah
   * agar akses ke survei organisasi dapat ditinjau penuh dari satu tempat.
   */
  const incomingGrants = useMemo(() => {
    if (!organization) return [];
    const orgBySurvey = new Map(
      surveys.map((s) => [s.id, s.organization_id ?? null] as const),
    );
    return accessGrants
      .filter((g) => {
        if (memberIds.has(g.account_id) || !g.survey_id) return false;
        return orgBySurvey.get(g.survey_id) === organization.id;
      })
      .sort(
        (a, b) =>
          (accounts.find((x) => x.id === a.account_id)?.display_name ?? "")
            .localeCompare(
              accounts.find((x) => x.id === b.account_id)?.display_name ?? "",
              "id",
            ) ||
          (a.survey_id ?? "").localeCompare(b.survey_id ?? "", "id"),
      );
  }, [organization, accessGrants, memberIds, surveys, accounts]);

  return (
    <Sheet
      open={orgId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="w-full overflow-y-auto [scrollbar-gutter:stable] sm:max-w-3xl"
      >
        <SheetHeader>
          <SheetTitle>{organization?.name ?? "Organisasi"}</SheetTitle>
          <SheetDescription>
            {organization
              ? `${ORGANIZATION_TYPE_TEXT[organization.organization_type] ?? organization.organization_type} · ${members.length} akun`
              : ""}
          </SheetDescription>
        </SheetHeader>
        {organization && (
          <Tabs defaultValue="anggota" className="mt-4 flex flex-col gap-4 px-4 pb-4">
            <TabsList className="w-full">
              <TabsTrigger value="anggota" className="flex-1">
                Anggota
              </TabsTrigger>
              <TabsTrigger value="survei" className="flex-1">
                Survei
              </TabsTrigger>
              <TabsTrigger value="cakupan" className="flex-1">
                Cakupan izin
              </TabsTrigger>
              <TabsTrigger value="profil" className="flex-1">
                Profil
              </TabsTrigger>
            </TabsList>
            <TabsContent value="anggota">
              <DataTable
                columns={accountColumns({
                  organizations,
                  grantCounts,
                  sessionId: session?.id ?? null,
                  accountBusy,
                  mutationsBlocked,
                  onChangeRole: changeRole,
                  onChangeOrganization: changeOrganization,
                  onToggleStatus: toggleStatus,
                  includeOrganization: false,
                  onRemoveOrganization: removeOrganization,
                })}
                data={members}
                compact
                cards
                filterPlaceholder="Cari nama atau peran"
                filterText={(account) =>
                  `${account.display_name} ${account.id} ${ROLE_LABEL[account.role]} ${ACCOUNT_STATUS_LABEL[account.status]}`
                }
                caption="Anggota organisasi: peran, status, cakupan, dan aksi"
                emptyMessage="Belum ada akun dalam organisasi ini."
                cellClassName="px-3"
              />
            </TabsContent>
            <TabsContent value="survei">
              {members.length === 0 && (
                <p className="mb-3 rounded-lg border border-dashed border-border p-4 text-center text-body-sm text-muted-foreground">
                  Organisasi ini belum memiliki anggota. Survei yang dapat diakses
                  baru berarti setelah ada anggota.
                </p>
              )}
              <DataTable
                columns={memberSurveyColumns({ allAccounts: accounts })}
                data={memberSurveyRows}
                compact
                cards
                filterPlaceholder="Cari anggota atau survei"
                filterText={(row) => {
                  const owner = accounts.find(
                    (a) => a.id === row.survey.owner_id,
                  );
                  return `${row.account.display_name} ${ROLE_LABEL[row.account.role]} ${row.survey.title} ${owner?.display_name ?? ""} ${row.source} ${row.access}`;
                }}
                caption="Survei yang dapat diakses anggota organisasi beserta sumber aksesnya"
                emptyMessage="Belum ada survei yang dapat diakses anggota organisasi ini."
              />
            </TabsContent>
            <TabsContent value="cakupan">
              {members.length === 0 && (
                <p className="mb-3 rounded-lg border border-dashed border-border p-4 text-center text-body-sm text-muted-foreground">
                  Organisasi ini belum memiliki anggota. Tambahkan anggota
                  terlebih dahulu melalui tab Anggota atau tabel akun.
                </p>
              )}
              <GrantsEditor
                key={`org-grants-${organization.id}`}
                accessGrants={orgGrants}
                accounts={members}
                allAccounts={accounts}
                surveys={surveys}
                mutationsBlocked={mutationsBlocked}
                state={state}
              />
              {incomingGrants.length > 0 && (
                <div className="mt-5 flex flex-col gap-3">
                  <div className="flex flex-col gap-1">
                    <p className="text-body-sm font-bold text-foreground">
                      Cakupan masuk dari luar organisasi
                    </p>
                    <p className="text-caption text-muted-foreground">
                      Akun di luar anggota organisasi ini memegang grant ke
                      survei organisasi. Perubahannya dilakukan dari drawer
                      organisasi pemegang akun.
                    </p>
                  </div>
                  <ul className="flex flex-col gap-2">
                    {incomingGrants.map((g) => {
                      const account = accounts.find((a) => a.id === g.account_id);
                      const accountOrg = account?.organization_id
                        ? organizations.find(
                            (o) => o.id === account.organization_id,
                          )
                        : null;
                      const survey = surveys.find((s) => s.id === g.survey_id);
                      const expired =
                        g.expires_at !== null &&
                        Date.parse(g.expires_at) <= Date.now();
                      return (
                        <li
                          key={g.id}
                          className="flex flex-col gap-2 rounded-lg border border-border p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-bold text-foreground">
                              {account?.display_name ?? g.account_id}
                            </p>
                            <span className="text-body-sm text-foreground">
                              {survey?.title ?? g.survey_id}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-caption text-muted-foreground">
                              {accountOrg?.name ?? "Tanpa organisasi"}
                            </p>
                            {accountOrg && (
                              <DashButton
                                type="button"
                                variant="link"
                                className="h-auto p-0 text-caption"
                                onClick={() => onOpenOrg(accountOrg.id)}
                              >
                                Buka drawer {accountOrg.name}
                              </DashButton>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {g.can_read_individual && (
                              <Badge variant="outline">Baca jawaban individual</Badge>
                            )}
                            {g.can_export && (
                              <Badge variant="outline">Ekspor</Badge>
                            )}
                            {g.can_read_free_text && (
                              <Badge variant="outline">Teks bebas</Badge>
                            )}
                          </div>
                          <p className="text-body-sm text-muted-foreground">
                            {g.purpose ?? "—"}
                          </p>
                          <p className="text-caption text-muted-foreground">
                            {g.expires_at
                              ? `Berlaku hingga ${formatWIBDate(g.expires_at)}`
                              : "Tanpa batas waktu"}
                            {expired && (
                              <Badge variant="danger" className="ml-2">
                                Kedaluwarsa
                              </Badge>
                            )}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </TabsContent>
            <TabsContent value="profil" className="flex flex-col gap-4">
              <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
                <ProfileField label="Nama" className="sm:col-span-2">
                  <span className="wrap-anywhere font-bold">{organization.name}</span>
                </ProfileField>
                <ProfileField label="ID organisasi">
                  <Code>{organization.id}</Code>
                </ProfileField>
                <ProfileField label="Tipe">
                  {ORGANIZATION_TYPE_TEXT[organization.organization_type] ??
                    organization.organization_type}
                </ProfileField>
                <ProfileField label="Jumlah akun">
                  {members.length} akun
                  {activeMemberCount === members.length
                    ? ""
                    : ` · ${activeMemberCount} aktif`}
                </ProfileField>
                <ProfileField label="Cakupan izin anggota">
                  {orgGrants.length} cakupan
                  {expiredGrantCount > 0 ? " · ada yang kedaluwarsa" : ""}
                </ProfileField>
                <ProfileField label="Kebijakan privasi">
                  <ProfileUrl
                    value={organization.policy_url}
                    href={privacyHref}
                    label={privacyHref}
                  />
                </ProfileField>
                <ProfileField label="Ketentuan layanan platform">
                  <ProfileUrl value={organization.terms_url} />
                </ProfileField>
                <ProfileField label="Retensi data">
                  {organization.retention_days != null
                    ? `${organization.retention_days} hari`
                    : "Tidak diatur"}
                </ProfileField>
                <ProfileField label="Kontak permintaan data">
                  {organization.data_request_contact ?? "—"}
                </ProfileField>
                <ProfileField label="Transfer data lintas batas">
                  {crossBorderTransferText(organization.cross_border_transfer)}
                </ProfileField>
                <ProfileField label="Versi notice">
                  {organization.notice_version ? (
                    <Code>{organization.notice_version}</Code>
                  ) : (
                    "—"
                  )}
                </ProfileField>
                <ProfileField label="Tanggal dibuat">
                  {organization.created_at
                    ? formatWIBDate(organization.created_at)
                    : "—"}
                </ProfileField>
              </dl>
            </TabsContent>
          </Tabs>
        )}
      </SheetContent>
    </Sheet>
  );
}

/* ---------- Drawer audit cakupan lintas organisasi (baca-saja) ---------- */

function CrossOrgGrantsDrawer({
  filter,
  onClose,
  accessGrants,
  accounts,
  surveys,
  organizations,
}: {
  filter: "active" | "expired" | null;
  onClose: () => void;
  accessGrants: AdminData["accessGrants"];
  accounts: AdminData["accounts"];
  surveys: AdminData["surveys"];
  organizations: AdminData["organizations"];
}) {
  const nowTs = Date.now();
  const isExpired = (g: AdminData["accessGrants"][number]) =>
    g.expires_at !== null && Date.parse(g.expires_at) <= nowTs;
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const orgById = new Map(organizations.map((o) => [o.id, o]));
  const surveyById = new Map(surveys.map((s) => [s.id, s]));
  const rows = accessGrants.filter((g) => {
    if (!isCrossOrgGrant(g, accountById.get(g.account_id), g.survey_id ? surveyById.get(g.survey_id) : undefined)) {
      return false;
    }
    return filter === "expired" ? isExpired(g) : !isExpired(g);
  });

  return (
    <Sheet
      open={filter !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="w-full overflow-y-auto [scrollbar-gutter:stable] sm:max-w-3xl"
      >
        <SheetHeader>
          <SheetTitle>
            {filter === "expired" ? "Akses antarorganisasi kedaluwarsa" : "Akses antarorganisasi aktif"}
          </SheetTitle>
          <SheetDescription>
            Semua akses ke survei di luar organisasi pemegangnya. Ubah aksesnya dari kartu organisasi
            masing-masing.
          </SheetDescription>
        </SheetHeader>
        {rows.length === 0 ? (
          <p className="px-4 pb-4 pt-6 text-center text-body-sm text-muted-foreground">
            Tidak ada cakupan dalam kategori ini.
          </p>
        ) : (
          <ul className="mt-4 flex flex-col gap-3 px-4 pb-4">
            {rows.map((g) => {
              const account = accountById.get(g.account_id);
              const org = account?.organization_id
                ? orgById.get(account.organization_id)
                : null;
              return (
                <li
                  key={g.id}
                  className="flex flex-col gap-2 rounded-lg border border-border p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-foreground">
                      {account?.display_name ?? g.account_id}
                    </p>
                    <Badge variant="secondary">
                      {g.survey_id
                        ? (surveyById.get(g.survey_id)?.title ?? g.survey_id)
                        : "Tanpa survei"}
                    </Badge>
                  </div>
                  <p className="text-caption text-muted-foreground">
                    {org ? org.name : "Tanpa organisasi"}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {g.can_read_individual && (
                      <Badge variant="outline">Baca jawaban individual</Badge>
                    )}
                    {g.can_export && <Badge variant="outline">Ekspor</Badge>}
                    {g.can_read_free_text && (
                      <Badge variant="outline">Teks bebas</Badge>
                    )}
                  </div>
                  <p className="text-body-sm text-muted-foreground">
                    {g.purpose}
                  </p>
                  <p className="text-caption text-muted-foreground">
                    {g.expires_at
                      ? `Berlaku hingga ${formatWIBDate(g.expires_at)}`
                      : "Tanpa batas waktu"}
                    {isExpired(g) && (
                      <Badge variant="danger" className="ml-2">
                        Kedaluwarsa
                      </Badge>
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  );
}

export function AdminAccountsPage() {
  return (
    <Shell
      kind="admin"
      title="Akun dan izin"
      subtitle="Atur siapa yang boleh membaca jawaban, mengunduh data, dan melihat teks bebas."
    >
      <AdminDataGate subject="Akun dan izin">
        {(data) => <AdminAccountsContent data={data} />}
      </AdminDataGate>
    </Shell>
  );
}

/** Dipasang setelah data server tersedia, sehingga state awal formulir tidak pernah diisi dari fixture. */
function AdminAccountsContent({ data }: { data: AdminData }) {
  const { accounts, accessGrants, organizations, surveys } = data;
  const { state } = useScreenState("admin-accounts");
  const notify = useToast();
  const { session } = useStore();
  const [accountBusy, setAccountBusy] = useState<string | null>(null);
  const [orgTypeFilter, setOrgTypeFilter] = useState<"all" | OrganizationType>(
    "all",
  );
  const [orgDialogOpen, setOrgDialogOpen] = useState(false);
  const [orgForm, setOrgForm] = useState({
    name: "",
    organization_type: "school" as OrganizationType,
    adminName: "",
    adminEmail: "",
    adminPassword: "",
  });
  const [orgBusy, setOrgBusy] = useState(false);
  const [orgPasswordVisible, setOrgPasswordVisible] = useState(false);
  const [orgError, setOrgError] = useState<string | null>(null);
  const [selectedOrg, setSelectedOrg] = useState<string | null>(null);
  const [orgPageIndex, setOrgPageIndex] = useState(0);
  const [crossOrgFilter, setCrossOrgFilter] = useState<
    "active" | "expired" | null
  >(null);
  const [personalGrantsOpen, setPersonalGrantsOpen] = useState(false);
  const [removeOrgTarget, setRemoveOrgTarget] = useState<{
    account: Account;
    organizationName: string;
  } | null>(null);
  const [stepUpTarget, setStepUpTarget] = useState<{
    accountId: string;
    displayName: string;
    patch: { role?: string; status?: string };
    actionText: string;
    successText: string;
  } | null>(null);
  const [stepUpPassword, setStepUpPassword] = useState("");
  const [stepUpError, setStepUpError] = useState<string | null>(null);
  const [stepUpBusy, setStepUpBusy] = useState(false);
  const organizationsShown = organizations.filter(
    (organization) =>
      orgTypeFilter === "all" ||
      organization.organization_type === orgTypeFilter,
  );
  /** Daftar organisasi dipaginasi di klien: kartu organisasi tumbuh tanpa batas seiring jumlah organisasi. */
  const orgPageCount = Math.max(
    1,
    Math.ceil(organizationsShown.length / ORGANIZATIONS_PER_PAGE),
  );
  const orgPage = Math.min(orgPageIndex, orgPageCount - 1);
  const organizationsOnPage = organizationsShown.slice(
    orgPage * ORGANIZATIONS_PER_PAGE,
    (orgPage + 1) * ORGANIZATIONS_PER_PAGE,
  );
  const accountsByOrganization = accounts.reduce<Record<string, number>>(
    (counts, account) => {
      if (!account.organization_id) return counts;
      counts[account.organization_id] =
        (counts[account.organization_id] ?? 0) + 1;
      return counts;
    },
    {},
  );
  const grantCounts = accessGrants.reduce<Record<string, number>>(
    (counts, grant) => ({
      ...counts,
      [grant.account_id]: (counts[grant.account_id] ?? 0) + 1,
    }),
    {},
  );
  const pengelolaAccounts = accounts.filter((a) => a.role !== "creator");
  const personalAccounts = accounts.filter(
    (a) => a.role === "creator" && a.organization_id === null,
  );
  const nowTs = Date.now();
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const surveyById = new Map(surveys.map((survey) => [survey.id, survey]));
  const crossOrgGrants = accessGrants.filter((grant) =>
    isCrossOrgGrant(
      grant,
      accountById.get(grant.account_id),
      grant.survey_id ? surveyById.get(grant.survey_id) : undefined,
    ),
  );
  const activeGrantCount = crossOrgGrants.filter(
    (g) => !g.expires_at || Date.parse(g.expires_at) > nowTs,
  ).length;
  const expiredGrantCount = crossOrgGrants.length - activeGrantCount;
  const personalIds = new Set(personalAccounts.map((a) => a.id));
  const personalGrants = accessGrants.filter((g) => personalIds.has(g.account_id));

  const mutationsBlocked = [
    "loading",
    "validation",
    "closed",
    "permission-denied",
  ].includes(state);

  const openStepUp = (target: NonNullable<typeof stepUpTarget>) => {
    setStepUpTarget(target);
    setStepUpPassword("");
    setStepUpError(null);
  };

  const closeStepUp = () => {
    if (stepUpBusy) return;
    setStepUpTarget(null);
    setStepUpPassword("");
    setStepUpError(null);
  };

  const submitStepUp = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = stepUpTarget;
    if (!target || stepUpBusy) return;
    if (!stepUpPassword) {
      setStepUpError("Sandi Anda wajib diisi untuk mengubah peran atau status akun.");
      return;
    }
    setStepUpBusy(true);
    setStepUpError(null);
    setAccountBusy(target.accountId);
    void adminSaveAccount(target.accountId, {
      ...target.patch,
      step_up_password: stepUpPassword,
    })
      .then(() => {
        notify(target.successText);
        setStepUpTarget(null);
        setStepUpPassword("");
        return refreshAfterWrite();
      })
      .catch((error: unknown) => {
        setStepUpError(
          error instanceof Error ? error.message : "Perubahan akun gagal disimpan.",
        );
        // Sandi tidak pernah dipertahankan setelah dikirim; target dan pilihan peran/status tetap terisi.
        setStepUpPassword("");
      })
      .finally(() => {
        setStepUpBusy(false);
        setAccountBusy(null);
      });
  };

  const changeRole = (
    accountId: string,
    displayName: string,
    chosen: string,
  ) => {
    const role = chosen === "admin" ? "super_admin" : chosen;
    if (
      role === "org_admin" &&
      !accounts.find((a) => a.id === accountId)?.organization_id
    ) {
      notify(
        `${displayName} belum terikat organisasi. Tetapkan organisasi terlebih dahulu, baru ubah perannya menjadi admin organisasi.`,
        "danger",
      );
      return;
    }
    const roleText = ROLE_LABEL[role as Account["role"]] ?? chosen;
    openStepUp({
      accountId,
      displayName,
      patch: { role },
      actionText: `mengubah peran ${displayName} menjadi ${roleText}`,
      successText: `Peran ${displayName} diperbarui.`,
    });
  };

  const changeOrganization = (
    accountId: string,
    displayName: string,
    chosen: string,
  ) => {
    setAccountBusy(accountId);
    return adminSaveAccount(accountId, {
      organization_id: chosen === "" ? null : chosen,
    })
      .then(() => {
        notify(`Organisasi ${displayName} diperbarui.`);
        return refreshAfterWrite().then(() => true);
      })
      .catch((error: unknown) => {
        notify(
          error instanceof Error ? error.message : "Organisasi gagal diubah.",
          "danger",
        );
        return false;
      })
      .finally(() => setAccountBusy(null));
  };

  const requestRemoveOrganization = (account: Account) => {
    const organizationName =
      organizations.find(
        (organization) => organization.id === account.organization_id,
      )?.name ??
      account.organization_id ??
      "organisasi ini";
    setRemoveOrgTarget({ account, organizationName });
  };

  const confirmRemoveOrganization = () => {
    const target = removeOrgTarget;
    if (!target || accountBusy === target.account.id) return;
    void changeOrganization(
      target.account.id,
      target.account.display_name,
      "",
    ).then((changed) => {
      if (changed) setRemoveOrgTarget(null);
    });
  };

  const toggleStatus = (
    accountId: string,
    displayName: string,
    current: string,
  ) => {
    const status = current === "active" ? "suspended" : "active";
    const statusText = status === "suspended" ? "menonaktifkan" : "mengaktifkan";
    openStepUp({
      accountId,
      displayName,
      patch: { status },
      actionText: `${statusText} akun ${displayName}`,
      successText: `Status ${displayName} diperbarui.`,
    });
  };

  const submitOrganization = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setOrgError(null);
    const name = orgForm.name.trim();
    const displayName = orgForm.adminName.trim().replace(/\s+/g, " ");
    const email = orgForm.adminEmail.trim().toLowerCase();
    if (!name || !displayName || !email || !orgForm.adminPassword) {
      setOrgError(
        "Nama organisasi, nama admin, email, dan kata sandi awal wajib diisi.",
      );
      return;
    }
    setOrgBusy(true);
    void adminCreateOrganization({
      name,
      organization_type: orgForm.organization_type,
      admin: {
        display_name: displayName,
        email,
        password: orgForm.adminPassword,
      },
    })
      .then((created) => {
        notify(
          `Organisasi ${created.organization.name} dibuat dengan admin ${created.account.display_name}.`,
        );
        setOrgDialogOpen(false);
        setOrgForm({
          name: "",
          organization_type: "school",
          adminName: "",
          adminEmail: "",
          adminPassword: "",
        });
        // Data sudah tersimpan di server; kegagalan menyegarkan snapshot tidak boleh tampil sebagai kegagalan pembuatan.
        void refreshAfterWrite();
      })
      .catch((error: unknown) =>
        setOrgError(
          error instanceof Error ? error.message : "Organisasi gagal dibuat.",
        ),
      )
      .finally(() => setOrgBusy(false));
  };

  return (
    <>
      <StateView
        routeId="admin-accounts"
        state={state}
        emptyTitle="Belum ada akun"
        emptyDetail="Tambahkan akun pengelola untuk mulai mengatur izin."
        permissionDetail="Hanya super admin yang dapat mengubah peran dan izin."
      >
        <div className="flex flex-col gap-5">
          {state === "success" && (
            <SuccessBanner title="Izin diperbarui">
              Perubahan dicatat pada log audit tanpa memuat jawaban atau token.
            </SuccessBanner>
          )}
          {state === "validation" && (
            <ValidationSummary
              items={[
                "Setiap izin harus ditetapkan secara eksplisit.",
                "Cakupan survei harus dipilih untuk petugas berizin.",
              ]}
            />
          )}

          <section
            aria-label="Ringkasan akun dan izin"
            className="grid grid-cols-2 gap-3 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs sm:gap-4 xl:grid-cols-4"
          >
            <StatCard
              label="Total akun"
              value={accounts.length}
              icon={<AccountsIcon aria-hidden="true" className="size-4" />}
            />
            <StatCard
              label="Organisasi"
              value={organizations.length}
              icon={<OrganizationsIcon aria-hidden="true" className="size-4" />}
            />
            <StatCard
              label="Akses antarorganisasi aktif"
              value={activeGrantCount}
              icon={<ActiveAccountsIcon aria-hidden="true" className="size-4" />}
              action={
                <button
                  type="button"
                  onClick={() => setCrossOrgFilter("active")}
                  className="min-h-8 cursor-pointer rounded-md text-caption font-bold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Lihat daftar &rarr;
                </button>
              }
            />
            <StatCard
              label="Akses antarorganisasi kedaluwarsa"
              value={expiredGrantCount}
              icon={<SuspendedAccountsIcon aria-hidden="true" className="size-4" />}
              action={
                <button
                  type="button"
                  onClick={() => setCrossOrgFilter("expired")}
                  className="min-h-8 cursor-pointer rounded-md text-caption font-bold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Lihat daftar &rarr;
                </button>
              }
            />
          </section>

          <Card>
            <CardHeader>
              <CardTitle>Akun pengelola</CardTitle>
              <CardDescription>
                Peran, organisasi, dan status menentukan apa yang bisa dibaca tiap
                akun. Akun Anda sendiri tidak dapat diubah.
              </CardDescription>
            </CardHeader>
            <CardContent>
            <AccountList
              name="Akun pengelola"
              accounts={pengelolaAccounts}
              organizations={organizations}
              grantCounts={grantCounts}
              session={session}
              accountBusy={accountBusy}
              mutationsBlocked={mutationsBlocked}
              changeRole={changeRole}
              changeOrganization={changeOrganization}
              toggleStatus={toggleStatus}
            />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Organisasi</CardTitle>
              <CardDescription>
                Setiap organisasi menaungi akun dan surveinya sendiri; jumlah akun
                dihitung dari daftar di atas.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-caption text-muted-foreground">
                  {organizationsShown.length} dari {organizations.length} organisasi
                  {organizationsShown.length > ORGANIZATIONS_PER_PAGE
                    ? ` · halaman ${orgPage + 1}/${orgPageCount}`
                    : ""}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-40 max-w-full">
                    <Select
                      value={orgTypeFilter}
                      onValueChange={(value) => {
                        setOrgTypeFilter(value as "all" | OrganizationType);
                        // Filter berubah = daftar memendek; kembali ke halaman pertama.
                        setOrgPageIndex(0);
                      }}
                    >
                      <SelectTrigger
                        aria-label="Saring organisasi berdasarkan tipe"
                        className="h-11 w-full"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Semua tipe</SelectItem>
                        {ORGANIZATION_TYPES.map((value) => (
                          <SelectItem key={value} value={value}>
                            {ORGANIZATION_TYPE_TEXT[value]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <BusyButton
                    onClick={() => setOrgDialogOpen(true)}
                    disabled={mutationsBlocked}
                  >
                    <PlusIcon aria-hidden="true" className="size-4" />
                    Tambah organisasi
                  </BusyButton>
                </div>
              </div>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {organizationsOnPage.map((organization) => {
                  const memberCount =
                    accountsByOrganization[organization.id] ?? 0;
                  return (
                    <li
                      key={organization.id}
                      className="flex flex-col rounded-lg border border-border transition-colors hover:border-primary/50"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedOrg(organization.id)}
                        className="flex flex-1 cursor-pointer flex-col gap-3 p-4 text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                      <div className="flex items-start gap-3">
                        <Avatar className="size-10 rounded-md bg-muted">
                          <AvatarFallback className="rounded-md text-muted-foreground">
                            <OrganizationsIcon aria-hidden="true" className="size-5" />
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1">
                          <p className="wrap-anywhere font-bold text-foreground">
                            {organization.name}
                          </p>
                        </div>
                      </div>
                      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                        <Badge variant="secondary">
                          {ORGANIZATION_TYPE_TEXT[organization.organization_type] ??
                            organization.organization_type}
                        </Badge>
                        <span className="text-caption tabular-nums text-muted-foreground">
                          {memberCount} akun
                        </span>
                      </div>
                      </button>
                    </li>
                  );
                })}
                {organizationsShown.length === 0 && (
                  <li className="rounded-lg border border-dashed border-border p-6 text-center text-body-sm text-muted-foreground sm:col-span-2 xl:col-span-3">
                    Tidak ada organisasi yang cocok dengan tipe ini.
                  </li>
                )}
              </ul>
              {orgPageCount > 1 && (
                <PaginationControls
                  pageIndex={orgPage}
                  pageCount={orgPageCount}
                  onPageIndexChange={setOrgPageIndex}
                  label={`Halaman organisasi ${orgPage + 1} dari ${orgPageCount}`}
                />
              )}
            </CardContent>
            <FormDialog
              open={orgDialogOpen}
              title="Organisasi baru"
              description="Admin pertama mengatur profil, anggota, dan undangan. Responden dewasa dengan persetujuan diri dipakai sebagai awal."
              onClose={() => setOrgDialogOpen(false)}
            >
            <form
              className="flex flex-col gap-4"
              noValidate
              onSubmit={submitOrganization}
            >
              <div className="grid gap-4 md:grid-cols-2">
                <Field id="org-new-name" label="Nama organisasi" required>
                  {(aria) => (
                    <Input
                      {...aria}
                      value={orgForm.name}
                      onChange={(event) =>
                        setOrgForm((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                      autoComplete="organization"
                    />
                  )}
                </Field>
                <Field id="org-new-type" label="Tipe organisasi" required>
                  {(aria) => (
                    <Select
                      value={orgForm.organization_type}
                      onValueChange={(value) =>
                        setOrgForm((current) => ({
                          ...current,
                          organization_type: value as OrganizationType,
                        }))
                      }
                    >
                      <SelectTrigger
                        {...aria}
                        aria-label="Tipe organisasi"
                        className="h-11 w-full"
                      >
                        <SelectValue />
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
                <Field
                  id="org-new-admin-name"
                  label="Nama admin pertama"
                  required
                >
                  {(aria) => (
                    <Input
                      {...aria}
                      value={orgForm.adminName}
                      onChange={(event) =>
                        setOrgForm((current) => ({
                          ...current,
                          adminName: event.target.value,
                        }))
                      }
                      autoComplete="off"
                    />
                  )}
                </Field>
                <Field
                  id="org-new-admin-email"
                  label="Email admin"
                  required
                  hint="Dipakai untuk masuk pertama kali."
                >
                  {(aria) => (
                    <Input
                      {...aria}
                      type="email"
                      value={orgForm.adminEmail}
                      onChange={(event) =>
                        setOrgForm((current) => ({
                          ...current,
                          adminEmail: event.target.value,
                        }))
                      }
                      autoComplete="off"
                    />
                  )}
                </Field>
                <Field
                  id="org-new-admin-password"
                  label="Kata sandi awal"
                  required
                  hint="12–256 karakter, minimal tiga dari: huruf kecil, huruf besar, angka, simbol."
                >
                  {(aria) => (
                    <div className="relative">
                      <Input
                        {...aria}
                        type={orgPasswordVisible ? "text" : "password"}
                        className="pr-11"
                        value={orgForm.adminPassword}
                        onChange={(event) =>
                          setOrgForm((current) => ({
                            ...current,
                            adminPassword: event.target.value,
                          }))
                        }
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        aria-label={
                          orgPasswordVisible
                            ? "Sembunyikan kata sandi"
                            : "Tampilkan kata sandi"
                        }
                        aria-pressed={orgPasswordVisible}
                        onClick={() => setOrgPasswordVisible((value) => !value)}
                        className="absolute inset-y-0 end-0 my-auto inline-flex size-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                      >
                        {orgPasswordVisible ? (
                          <EyeClosedIcon className="size-4" />
                        ) : (
                          <EyeIcon className="size-4" />
                        )}
                      </button>
                    </div>
                  )}
                </Field>
              </div>
              {orgError && (
                <Alert variant="destructive">
                  <AlertTitle>Tidak dapat membuat organisasi</AlertTitle>
                  <AlertDescription>{orgError}</AlertDescription>
                </Alert>
              )}
              <BusyButton
                type="submit"
                loading={orgBusy}
                disabled={orgBusy || mutationsBlocked}
              >
                Buat organisasi
              </BusyButton>
            </form>
            </FormDialog>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Akun personal</CardTitle>
              <CardDescription>
                Pembuat survei yang tidak tergabung dalam organisasi mana pun.
              </CardDescription>
              <div>
                <BusyButton
                  variant="secondary"
                  onClick={() => setPersonalGrantsOpen(true)}
                  disabled={mutationsBlocked || personalAccounts.length === 0}
                >
                  Kelola cakupan izin
                </BusyButton>
              </div>
            </CardHeader>
            <CardContent>
              <AccountList
                name="Akun personal"
                accounts={personalAccounts}
                organizations={organizations}
                grantCounts={grantCounts}
                session={session}
                accountBusy={accountBusy}
                mutationsBlocked={mutationsBlocked}
                changeRole={changeRole}
                changeOrganization={changeOrganization}
                toggleStatus={toggleStatus}
              />
              {personalAccounts.length === 0 && (
                <p className="py-6 text-center text-body-sm text-muted-foreground">
                  Tidak ada akun personal.
                </p>
              )}
            </CardContent>
          </Card>

          <Sheet
            open={personalGrantsOpen}
            onOpenChange={(open) => {
              if (!open) setPersonalGrantsOpen(false);
            }}
          >
            <SheetContent
              side="right"
              className="w-full overflow-y-auto [scrollbar-gutter:stable] sm:max-w-3xl"
            >
              <SheetHeader>
                <SheetTitle>Cakupan izin akun personal</SheetTitle>
                <SheetDescription>
                  Cakupan untuk pembuat survei yang tidak tergabung dalam organisasi.
                </SheetDescription>
              </SheetHeader>
              <div className="mt-4 px-4 pb-4">
                <GrantsEditor
                  key="personal-grants-editor"
                  accessGrants={personalGrants}
                  accounts={personalAccounts}
                  allAccounts={accounts}
                  surveys={surveys}
                  mutationsBlocked={mutationsBlocked}
                  state={state}
                  scopeKind="personal"
                />
              </div>
            </SheetContent>
          </Sheet>

          <OrgDetailDrawer
            orgId={selectedOrg}
            onClose={() => setSelectedOrg(null)}
            onOpenOrg={(id) => setSelectedOrg(id)}
            organizations={organizations}
            accounts={accounts}
            accessGrants={accessGrants}
            surveys={surveys}
            grantCounts={grantCounts}
            session={session}
            accountBusy={accountBusy}
            mutationsBlocked={mutationsBlocked}
            changeRole={changeRole}
            changeOrganization={changeOrganization}
            toggleStatus={toggleStatus}
            removeOrganization={requestRemoveOrganization}
            state={state}
          />
          <CrossOrgGrantsDrawer
            filter={crossOrgFilter}
            onClose={() => setCrossOrgFilter(null)}
            accessGrants={accessGrants}
            accounts={accounts}
            surveys={surveys}
            organizations={organizations}
          />
          <FormDialog
            open={stepUpTarget !== null}
            title="Konfirmasi perubahan akun"
            description="Sandi Anda wajib diisi setiap kali mengubah peran atau status akun. Konfirmasi ini melindungi tindakan berdampak tinggi bila sesi Anda sedang dipakai orang lain."
            onClose={closeStepUp}
          >
            <form className="flex flex-col gap-4" noValidate onSubmit={submitStepUp}>
              <p className="text-body-sm text-muted-foreground">
                Anda akan {stepUpTarget?.actionText}. Tindakan ini tercatat di log audit.
              </p>
              <Field
                id="step-up-password"
                label="Sandi Anda"
                required
                hint="Masukkan sandi akun super admin yang sedang Anda pakai."
              >
                {(aria) => (
                  <Input
                    {...aria}
                    type="password"
                    autoComplete="current-password"
                    value={stepUpPassword}
                    disabled={stepUpBusy}
                    onChange={(event) => setStepUpPassword(event.target.value)}
                  />
                )}
              </Field>
              {stepUpError && (
                <Alert variant="destructive">
                  <AlertTitle>Perubahan akun belum disimpan</AlertTitle>
                  <AlertDescription>{stepUpError}</AlertDescription>
                </Alert>
              )}
              <div className="flex justify-end gap-2">
                <BusyButton
                  type="button"
                  variant="secondary"
                  disabled={stepUpBusy}
                  onClick={closeStepUp}
                >
                  Batal
                </BusyButton>
                <BusyButton type="submit" loading={stepUpBusy}>
                  Simpan perubahan
                </BusyButton>
              </div>
            </form>
          </FormDialog>
          <FormDialog
            open={removeOrgTarget !== null}
            title="Keluarkan akun dari organisasi?"
            description={
              removeOrgTarget
                ? `${removeOrgTarget.account.display_name} — ${removeOrgTarget.organizationName}. Tindakan ini tercatat di log audit.`
                : ""
            }
            onClose={() => {
              if (
                !removeOrgTarget ||
                accountBusy !== removeOrgTarget.account.id
              ) {
                setRemoveOrgTarget(null);
              }
            }}
          >
            <div className="flex flex-col gap-4">
              <p className="text-body-sm text-muted-foreground">
                Akun menjadi akun personal. Survei organisasi miliknya tetap
                tercatat pada organisasi, tetapi hak kelola yang berasal dari
                keanggotaan berhenti; cakupan izin eksplisit yang masih berlaku
                tidak dihapus.
              </p>
              <div className="flex justify-end gap-2">
                <BusyButton
                  variant="secondary"
                  disabled={
                    removeOrgTarget !== null &&
                    accountBusy === removeOrgTarget.account.id
                  }
                  onClick={() => setRemoveOrgTarget(null)}
                >
                  Batal
                </BusyButton>
                <BusyButton
                  variant="danger"
                  loading={
                    removeOrgTarget !== null &&
                    accountBusy === removeOrgTarget.account.id
                  }
                  onClick={confirmRemoveOrganization}
                >
                  Keluarkan dari organisasi
                </BusyButton>
              </div>
            </div>
          </FormDialog>
        </div>
      </StateView>
    </>
  );
}

/* ---------------- Log audit ---------------- */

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
                        <div className="min-w-0">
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

/* ---------------- Integrasi ---------------- */

/** Nama manusiawi tipe event; tipe di luar peta tampil apa adanya (mis. tipe baru dari server). */
const EVENT_TYPE_LABEL: Record<string, string> = {
  "survey.submitted": "Pengiriman respons survei",
  "survey-data.read": "Pembacaan data survei",
};

const EVENT_TYPE_DESCRIPTION: Record<string, string> = {
  "survey.submitted": "Satu respons tersimpan — dikirim ke layanan tujuan.",
  "survey-data.read": "Layanan membaca data survei lewat API.",
};

function eventTypeLabel(type: string): string {
  return EVENT_TYPE_LABEL[type] ?? type.replace(/[._]/g, " ");
}

/**
 * Nama manusiawi tujuan integrasi. Kode tujuan berasal dari kontrak mitra, bukan pilihan admin,
 * jadi kode mentahnya hanya ditampilkan sebagai keterangan kecil.
 */
const INTEGRATION_TARGET_LABEL: Record<string, string> = {
  module_13: "Layanan mitra (identitas)",
  module_15: "Layanan mitra (penerima data)",
};

function integrationTargetLabel(target: string): string {
  return INTEGRATION_TARGET_LABEL[target] ?? target;
}

/**
 * Penanda sumber catatan per tipe event. Pembacaan data adalah jalur nyata (konsumen memanggil API),
 * sedangkan event outbound hanya jejak tercatat: belum ada pengiriman keluar, jadi tidak boleh
 * diberi label "Production" seolah sudah dikirim.
 */
function eventDeliveryLabel(event: IntegrationEvent): string {
  if (event.type === "survey-data.read") return "Pembacaan API";
  return event.simulated ? "Arsip" : "Tercatat";
}

/** Penjelasan satu baris untuk tabel kejadian; baris awam tidak perlu membaca nama teknis tipe. */
function eventDescription(event: IntegrationEvent): string {
  const label = EVENT_TYPE_LABEL[event.type];
  const known = EVENT_TYPE_DESCRIPTION[event.type];
  if (known) return known;
  return `${label ?? "Event"} · ${integrationTargetLabel(event.target)}`;
}

const EVENT_STATUS_VARIANT: Record<EventStatus, "success" | "warning" | "danger"> = {
  delivered: "success",
  pending: "warning",
  failed: "danger",
};

const EVENT_STATUS_LABEL: Record<EventStatus, string> = {
  delivered: "Terkirim",
  pending: "Menunggu",
  failed: "Gagal",
};

const EVENT_STATUS_DOT: Record<EventStatus, string> = {
  delivered: "bg-emerald-600",
  pending: "bg-amber-600",
  failed: "bg-white/80",
};

const EVENT_FILTERS = [
  { value: "all", label: "Semua status" },
  { value: "delivered", label: "Terkirim" },
  { value: "pending", label: "Menunggu" },
  { value: "failed", label: "Gagal" },
] as const;

type EventFilter = (typeof EVENT_FILTERS)[number]["value"];

function EventStatusBadge({ status }: { status: EventStatus }) {
  return (
    <Badge variant={EVENT_STATUS_VARIANT[status]} className="gap-1.5">
      <span
        aria-hidden="true"
        className={cn("size-1.5 rounded-full", EVENT_STATUS_DOT[status])}
      />
      {EVENT_STATUS_LABEL[status]}
    </Badge>
  );
}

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

const INTEGRATION_TOKEN_STATUS_LABEL: Record<IntegrationTokenStatus, string> = {
  active: "Aktif",
  revoked: "Dicabut",
  expired: "Kedaluwarsa",
};

const INTEGRATION_TOKEN_STATUS_VARIANT: Record<IntegrationTokenStatus, "success" | "danger" | "warning"> = {
  active: "success",
  revoked: "danger",
  expired: "warning",
};

type IssuedIntegrationToken = {
  credential: IntegrationTokenCredential;
  token: string;
};

type IntegrationTokenScopeType = "organization" | "survey";

function IntegrationTokenStatusBadge({ status }: { status: IntegrationTokenStatus }) {
  return (
    <Badge variant={INTEGRATION_TOKEN_STATUS_VARIANT[status]}>
      {INTEGRATION_TOKEN_STATUS_LABEL[status]}
    </Badge>
  );
}

function integrationTokenExpiryText(credential: IntegrationTokenCredential): string {
  if (!credential.expires_at) return "Tanpa batas (sampai dicabut)";
  if (deadlineIsEndOfDay(credential.expires_at)) return formatDeadline(credential.expires_at);
  return `${formatWIBDate(credential.expires_at)} · ${formatWIBTime(credential.expires_at)}`;
}

function integrationTokenColumns({
  revokeBusyId,
  onRevoke,
  onDelete,
}: {
  revokeBusyId: string | null;
  onRevoke: (credential: IntegrationTokenCredential) => void;
  onDelete: (credential: IntegrationTokenCredential) => void;
}): ColumnDef<IntegrationTokenCredential>[] {
  return [
    {
      accessorKey: "consumer",
      header: "Aplikasi",
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-bold text-foreground">{row.original.consumer}</span>
          <Code>{row.original.id}</Code>
        </div>
      ),
    },
    {
      accessorKey: "scope_name",
      header: "Cakupan",
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-bold text-foreground">{row.original.scope_name}</span>
          <span className="text-caption text-muted-foreground">
            {row.original.scope_type === "organization" ? "Organisasi" : "Survei"} · {row.original.scope_id}
          </span>
        </div>
      ),
    },
    {
      accessorKey: "expires_at",
      header: "Berlaku",
      cell: ({ row }) => (
        <div className="flex flex-col gap-1">
          <span className="tabular-nums font-bold text-foreground">
            {integrationTokenExpiryText(row.original)}
          </span>
          <span className="text-caption text-muted-foreground">
            Dibuat {row.original.created_at ? formatWIBDate(row.original.created_at) : "—"}
          </span>
        </div>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => <IntegrationTokenStatusBadge status={row.original.status} />,
    },
    {
      id: "action",
      header: "Aksi",
      cell: ({ row }) => {
        const credential = row.original;
        if (credential.status === "active") {
          return (
            <DashButton
              variant="outline"
              size="sm"
              onClick={() => onRevoke(credential)}
              disabled={revokeBusyId === credential.id}
              aria-label={`Cabut token ${credential.consumer}`}
            >
              {revokeBusyId === credential.id ? "Mencabut…" : "Cabut"}
            </DashButton>
          );
        }
        return (
          <DashButton
            variant="ghost"
            size="sm"
            onClick={() => onDelete(credential)}
            disabled={revokeBusyId === credential.id}
            aria-label={`Hapus token ${credential.consumer}`}
          >
            {revokeBusyId === credential.id ? "Menghapus…" : "Hapus"}
          </DashButton>
        );
      },
    },
  ];
}

function tomorrowIsoDate(): string {
  return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function IssueIntegrationTokenDialog({
  open,
  organizations,
  surveys,
  onClose,
  onIssued,
}: {
  open: boolean;
  organizations: OrganizationSummary[];
  surveys: AdminData["surveys"];
  onClose: () => void;
  onIssued: (issued: IssuedIntegrationToken) => void;
}) {
  const [consumer, setConsumer] = useState("");
  const [scopeType, setScopeType] = useState<IntegrationTokenScopeType>("organization");
  const [organizationId, setOrganizationId] = useState("");
  const [surveyId, setSurveyId] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  // Server menerima `expires_at: null` (tanpa batas); default tetap satu tanggal agar token baru hidup terbatas.
  const [neverExpires, setNeverExpires] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const defaultScope: IntegrationTokenScopeType = organizations.length > 0 ? "organization" : "survey";
    setConsumer("");
    setScopeType(defaultScope);
    setOrganizationId(organizations[0]?.id ?? "");
    setSurveyId(surveys[0]?.id ?? "");
    setExpiresAt(tomorrowIsoDate());
    setNeverExpires(false);
    setError(null);
    setBusy(false);
  }, [open, organizations, surveys]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problems: string[] = [];
    if (!consumer.trim()) problems.push("Nama aplikasi penerima data wajib diisi.");
    if (scopeType === "organization" && !organizationId) problems.push("Pilih organisasi cakupan.");
    if (scopeType === "survey" && !surveyId) problems.push("Pilih survei cakupan.");
    if (!neverExpires && !expiresAt) problems.push("Tanggal kedaluwarsa wajib diisi.");
    if (problems.length > 0) {
      setError(problems.join(" "));
      return;
    }
    setBusy(true);
    setError(null);
    void issueIntegrationToken({
      consumer: consumer.trim(),
      organization_id: scopeType === "organization" ? organizationId : null,
      survey_id: scopeType === "survey" ? surveyId : null,
      expires_at: neverExpires ? null : expiresAt,
    })
      .then(onIssued)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "Token integrasi gagal diterbitkan.");
      })
      .finally(() => setBusy(false));
  };

  return (
    <FormDialog
      open={open}
      title="Terbitkan token integrasi"
      description="Satu token hanya untuk satu aplikasi dan satu cakupan: satu organisasi atau satu survei."
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form className="mt-4 flex flex-col gap-4" onSubmit={submit}>
        <Field
          id="integration-token-consumer"
          label="Nama aplikasi penerima data"
          required
          hint="Nama ini tampil pada daftar kredensial dan log audit, mis. modul-15-paud."
        >
          {(aria) => (
            <Input
              {...aria}
              value={consumer}
              onChange={(event) => setConsumer(event.target.value)}
              maxLength={120}
              autoComplete="off"
            />
          )}
        </Field>

        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label className="flex min-w-0 flex-col gap-1 text-caption font-bold text-muted-foreground">
            Jenis cakupan
            <Select
              value={scopeType}
              onValueChange={(value) => {
                const next = value as IntegrationTokenScopeType;
                setScopeType(next);
                if (next === "organization" && !organizationId) {
                  setOrganizationId(organizations[0]?.id ?? "");
                }
                if (next === "survey" && !surveyId) {
                  setSurveyId(surveys[0]?.id ?? "");
                }
              }}
            >
              <SelectTrigger aria-label="Jenis cakupan token" className="h-11 w-full min-w-0 font-normal">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="organization">Organisasi</SelectItem>
                <SelectItem value="survey">Survei</SelectItem>
              </SelectContent>
            </Select>
          </label>
          {scopeType === "organization" ? (
            <label className="flex min-w-0 flex-col gap-1 text-caption font-bold text-muted-foreground">
              Organisasi
              <Select value={organizationId} onValueChange={setOrganizationId}>
                <SelectTrigger aria-label="Organisasi cakupan token" className="h-11 w-full min-w-0 font-normal">
                  <SelectValue placeholder="Pilih organisasi" />
                </SelectTrigger>
                <SelectContent>
                  {organizations.map((organization) => (
                    <SelectItem key={organization.id} value={organization.id}>
                      {organization.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          ) : (
            <label className="flex min-w-0 flex-col gap-1 text-caption font-bold text-muted-foreground">
              Survei
              <Select value={surveyId} onValueChange={setSurveyId}>
                <SelectTrigger aria-label="Survei cakupan token" className="h-11 w-full min-w-0 font-normal">
                  <SelectValue placeholder="Pilih survei" />
                </SelectTrigger>
                <SelectContent>
                  {surveys.map((survey) => (
                    <SelectItem key={survey.id} value={survey.id}>
                      {survey.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          )}
        </div>

        <Field
          id="integration-token-expires-at"
          label="Tanggal kedaluwarsa"
          required={!neverExpires}
          hint={
            neverExpires
              ? "Token tanpa batas waktu tetap hidup sampai dicabut. Gunakan hanya bila aplikasi penerima tidak bisa mengganti token secara berkala."
              : "Token berlaku sampai akhir hari itu, pukul 23.59 WIB."
          }
        >
          {(aria) => (
            <Input
              {...aria}
              type="date"
              min={tomorrowIsoDate()}
              value={expiresAt}
              disabled={neverExpires}
              onChange={(event) => setExpiresAt(event.target.value)}
            />
          )}
        </Field>
        <CheckboxField
          id="integration-token-never-expires"
          label="Jangan pernah kedaluwarsa"
          checked={neverExpires}
          onChange={(checked) => {
            setNeverExpires(checked);
            if (!checked && !expiresAt) setExpiresAt(tomorrowIsoDate());
          }}
        />

        {error && (
          <Alert variant="destructive">
            <AlertTitle>Token belum diterbitkan</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <DashButton type="button" variant="outline" onClick={onClose} disabled={busy}>
            Batal
          </DashButton>
          <BusyButton type="submit" loading={busy} disabled={busy}>
            Terbitkan token
          </BusyButton>
        </div>
      </form>
    </FormDialog>
  );
}

function IssuedIntegrationTokenDialog({
  issued,
  onClose,
  notify,
}: {
  issued: IssuedIntegrationToken | null;
  onClose: () => void;
  notify: (message: string, tone?: "success" | "info" | "danger") => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [issued?.token]);

  const copyToken = () => {
    if (!issued) return;
    if (!navigator.clipboard) {
      notify("Token tidak dapat disalin otomatis. Salin manual dari layar ini.", "danger");
      return;
    }
    void navigator.clipboard
      .writeText(issued.token)
      .then(() => {
        setCopied(true);
        notify("Token integrasi disalin ke papan klip.");
      })
      .catch(() => {
        notify("Token tidak dapat disalin otomatis. Salin manual dari layar ini.", "danger");
      });
  };

  return (
    <FormDialog
      open={issued !== null}
      title="Token integrasi diterbitkan"
      description={issued ? `${issued.credential.consumer} · ${issued.credential.scope_name}` : ""}
      onClose={onClose}
    >
      {issued ? (
        <div className="mt-4 flex flex-col gap-4">
          <Alert variant="destructive">
            <AlertTitle>Token ini tidak akan ditampilkan lagi.</AlertTitle>
            <AlertDescription>
              Salin dan simpan sekarang di tempat aman. Token tidak bisa ditampilkan lagi. Bila hilang,
              terbitkan token baru.
            </AlertDescription>
          </Alert>
          <div className="rounded-lg border border-border bg-muted p-3">
            <code className="block break-all font-mono text-body-sm font-bold text-foreground">
              {issued.token}
            </code>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <DashButton type="button" variant="outline" onClick={copyToken}>
              <CopyIcon aria-hidden="true" className="size-4" />
              {copied ? "Tersalin" : "Salin token"}
            </DashButton>
            <BusyButton type="button" onClick={onClose}>
              Selesai — token sudah saya simpan
            </BusyButton>
          </div>
        </div>
      ) : null}
    </FormDialog>
  );
}

function RevokeIntegrationTokenDialog({
  target,
  busy,
  onClose,
  onConfirm,
}: {
  target: IntegrationTokenCredential | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <FormDialog
      open={target !== null}
      title="Cabut token integrasi?"
      description={target ? `${target.consumer} · ${target.scope_name}` : ""}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {target ? (
        <div className="mt-4 flex flex-col gap-4">
          <p className="text-body-sm text-muted-foreground">
            Begitu dicabut, aplikasi ini <strong className="font-bold text-foreground">langsung kehilangan
            akses ke data</strong>. Permintaan berikutnya yang memakai token ini ditolak.
          </p>
          <p className="text-body-sm text-muted-foreground">
            Pencabutan tercatat di log audit dan tidak dapat dipulihkan. Bila akses masih diperlukan, terbitkan
            token baru lalu pasang di aplikasi penerimanya.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <DashButton type="button" variant="outline" onClick={onClose} disabled={busy}>
              Batal
            </DashButton>
            <BusyButton type="button" variant="danger" loading={busy} onClick={onConfirm}>
              Cabut token sekarang
            </BusyButton>
          </div>
        </div>
      ) : null}
    </FormDialog>
  );
}

/** Hapus hanya untuk token yang sudah dicabut; baris aktif dikeluarkan lebih dulu lewat tombol Cabut. */
function DeleteIntegrationTokenDialog({
  target,
  busy,
  onClose,
  onConfirm,
}: {
  target: IntegrationTokenCredential | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <FormDialog
      open={target !== null}
      title="Hapus token integrasi?"
      description={target ? `${target.consumer} · ${target.scope_name}` : ""}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {target ? (
        <div className="mt-4 flex flex-col gap-4">
          <p className="text-body-sm text-muted-foreground">
            Token yang sudah dicabut ini dihapus dari daftar. Aplikasi penerimanya tetap tidak dapat
            memakainya, dan riwayat penerbitan/pencabutannya tetap ada di log audit.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <DashButton type="button" variant="outline" onClick={onClose} disabled={busy}>
              Batal
            </DashButton>
            <BusyButton type="button" variant="danger" loading={busy} onClick={onConfirm}>
              Hapus token
            </BusyButton>
          </div>
        </div>
      ) : null}
    </FormDialog>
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

/* ---------------- Permintaan data ---------------- */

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
