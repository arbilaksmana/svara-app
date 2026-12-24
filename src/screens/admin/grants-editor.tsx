"use client";

import { useEffect, useState } from "react";
import { Checkbox, CheckboxField } from "../../components/ui/checkbox";
import { Label } from "../../components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { SuccessBanner } from "../../components/StateView";
import { formatWIBDate } from "../../lib/summary";
import { useToast } from "../../components/Toast";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "../../components/ui/badge";
import { Avatar, AvatarFallback } from "../../components/ui/avatar";
import { Field } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { Separator } from "../../components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { DataTable } from "../../components/data-table";
import { Trash2 } from "runeicons-react/icons/Trash2";
import { withIconClass } from "../../components/rune-icon";
import {
  currentAdminData,
  refreshAfterWrite,
  saveGrants,
  useStore,
  type AdminData,
} from "../../lib/store";
import {
  countDirtyGrantDrafts,
  mergeGrantDrafts,
  newGrantScopeProblem,
  type GrantPermissions,
} from "../../lib/grant-drafts";
import { adminSaveGrants } from "../../lib/api";
import { ROLE_LABEL } from "../../lib/labels";
import type { AccessGrant } from "../../lib/types";
import { PlusIcon, FormDialog, BusyButton, initials } from "./admin-ui";

const TrashIcon = withIconClass(Trash2);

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

export function GrantsEditor({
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
