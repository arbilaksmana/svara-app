"use client";

import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "../../components/ui/badge";
import { Avatar, AvatarFallback } from "../../components/ui/avatar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { DataTable } from "../../components/data-table";
import { Check } from "runeicons-react/icons/Check";
import { UserPlus } from "runeicons-react/icons/UserPlus";
import { LogOut } from "runeicons-react/icons/LogOut";
import { withIconClass } from "../../components/rune-icon";
import type { AdminData } from "../../lib/store";
import { ACCOUNT_STATUS_LABEL, ROLE_LABEL } from "../../lib/labels";
import type { Account, OrganizationSummary } from "../../lib/types";
import { SuspendedAccountsIcon, BusyButton, initials, PagedCards } from "./admin-ui";

const ActivatedAccountsIcon = withIconClass(UserPlus);
const RemoveOrganizationIcon = withIconClass(LogOut);
const ActiveStatusIcon = withIconClass(Check);

const ROLE_VALUES = ["creator", "org_admin", "admin"] as const;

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

export function AccountList({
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
