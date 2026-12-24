"use client";

import { useMemo } from "react";
import { Code } from "../../components/ui";
import { ROUTES, privacyRouteForOrganization } from "../../lib/routes";
import { formatWIBDate } from "../../lib/summary";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "../../components/ui/badge";
import { Avatar, AvatarFallback } from "../../components/ui/avatar";
import { Button as DashButton } from "../../components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../components/ui/sheet";
import { DataTable } from "../../components/data-table";
import { useStore, type AdminData } from "../../lib/store";
import { crossBorderTransferText, effectiveGrantAccess } from "../../lib/access-insights";
import { ACCOUNT_STATUS_LABEL, ORGANIZATION_TYPE_LABEL, ROLE_LABEL } from "../../lib/labels";
import type { Account } from "../../lib/types";
import { initials, ProfileField } from "./admin-ui";
import { accountColumns } from "./account-list";
import { GrantsEditor } from "./grants-editor";

/** Label tipe organisasi dengan kunci bebas; nilai di luar enum tampil apa adanya. */
export const ORGANIZATION_TYPE_TEXT: Record<string, string> = ORGANIZATION_TYPE_LABEL;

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

export function OrgDetailDrawer({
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
