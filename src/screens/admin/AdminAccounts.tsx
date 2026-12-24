"use client";

import { useState, type FormEvent } from "react";
import { Shell } from "../../components/Shell";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { StateView, SuccessBanner, ValidationSummary } from "../../components/StateView";
import { useScreenState } from "../../lib/state";
import { useToast } from "../../components/Toast";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Avatar, AvatarFallback } from "../../components/ui/avatar";
import { Field } from "../../components/ui/field";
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
import { Group } from "runeicons-react/icons/Group";
import { ShieldCheck } from "runeicons-react/icons/ShieldCheck";
import { Eye } from "runeicons-react/icons/Eye";
import { EyeClosed } from "runeicons-react/icons/EyeClosed";
import { withIconClass } from "../../components/rune-icon";
import { refreshAfterWrite, useStore, type AdminData } from "../../lib/store";
import { isCrossOrgGrant } from "../../lib/access-insights";
import { adminCreateOrganization, adminSaveAccount } from "../../lib/api";
import { ORGANIZATION_TYPE_LABEL, ORGANIZATION_TYPES, ROLE_LABEL } from "../../lib/labels";
import type { Account, OrganizationType } from "../../lib/types";
import {
  PlusIcon,
  AccountsIcon,
  SuspendedAccountsIcon,
  FormDialog,
  BusyButton,
  StatCard,
  AdminDataGate,
  PaginationControls,
} from "./admin-ui";
import { AccountList } from "./account-list";
import { GrantsEditor } from "./grants-editor";
import { ORGANIZATION_TYPE_TEXT, OrgDetailDrawer } from "./organization-drawer";
import { CrossOrgGrantsDrawer } from "./cross-org-grants";

const ActiveAccountsIcon = withIconClass(ShieldCheck);
const EyeIcon = withIconClass(Eye);
const EyeClosedIcon = withIconClass(EyeClosed);
const OrganizationsIcon = withIconClass(Group);

/** Jumlah kartu organisasi per halaman; kartu grid tetap ringkas saat organisasi bertambah. */
const ORGANIZATIONS_PER_PAGE = 6;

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
