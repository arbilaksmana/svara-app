"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Code } from "../../components/ui";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { CheckboxField } from "../../components/ui/checkbox";
import {
  deadlineIsEndOfDay,
  formatDeadline,
  formatWIBDate,
  formatWIBTime,
} from "../../lib/summary";
import type { ColumnDef } from "@tanstack/react-table";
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
import { Copy } from "runeicons-react/icons/Copy";
import { withIconClass } from "../../components/rune-icon";
import type { AdminData } from "../../lib/store";
import { issueIntegrationToken } from "../../lib/api";
import type {
  IntegrationTokenCredential,
  IntegrationTokenStatus,
  OrganizationSummary,
} from "../../lib/types";
import { FormDialog, BusyButton } from "./admin-ui";

const CopyIcon = withIconClass(Copy);

export const INTEGRATION_TOKEN_STATUS_LABEL: Record<IntegrationTokenStatus, string> = {
  active: "Aktif",
  revoked: "Dicabut",
  expired: "Kedaluwarsa",
};

const INTEGRATION_TOKEN_STATUS_VARIANT: Record<IntegrationTokenStatus, "success" | "danger" | "warning"> = {
  active: "success",
  revoked: "danger",
  expired: "warning",
};

export type IssuedIntegrationToken = {
  credential: IntegrationTokenCredential;
  token: string;
};

type IntegrationTokenScopeType = "organization" | "survey";

export function IntegrationTokenStatusBadge({ status }: { status: IntegrationTokenStatus }) {
  return (
    <Badge variant={INTEGRATION_TOKEN_STATUS_VARIANT[status]}>
      {INTEGRATION_TOKEN_STATUS_LABEL[status]}
    </Badge>
  );
}

export function integrationTokenExpiryText(credential: IntegrationTokenCredential): string {
  if (!credential.expires_at) return "Tanpa batas (sampai dicabut)";
  if (deadlineIsEndOfDay(credential.expires_at)) return formatDeadline(credential.expires_at);
  return `${formatWIBDate(credential.expires_at)} · ${formatWIBTime(credential.expires_at)}`;
}

export function integrationTokenColumns({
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

export function IssueIntegrationTokenDialog({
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

export function IssuedIntegrationTokenDialog({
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

export function RevokeIntegrationTokenDialog({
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
export function DeleteIntegrationTokenDialog({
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
