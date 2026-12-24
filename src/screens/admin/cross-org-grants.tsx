"use client";

import { formatWIBDate } from "../../lib/summary";
import { Badge } from "../../components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../components/ui/sheet";
import type { AdminData } from "../../lib/store";
import { isCrossOrgGrant } from "../../lib/access-insights";

export function CrossOrgGrantsDrawer({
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
