'use client';

import type { ReactNode } from 'react';
import { Code } from '../components/ui';
import { Badge } from '../components/ui/badge';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../components/ui/sheet';
import { formatWIBDate, formatWIBTime } from '../lib/summary';
import { cn } from '../lib/utils';

export interface AuditDetailRow {
  id: string;
  at: string;
  actor: string;
  action: string;
  object: string;
  outcome: string;
  metadata?: string | null;
  integration_actor?: boolean;
}

/**
 * Aktor sistem tanpa akun: bukan ID akun, jadi tidak pernah dirender sebagai kode mentah.
 * `publik` berasal dari pengiriman respons anonim, `sistem` dari job internal seperti retensi.
 */
const SYSTEM_ACTOR_LABELS: Record<string, string> = {
  publik: 'publik',
  sistem: 'sistem',
};

/**
 * Aktor audit: nama akun bila dikenal, dengan surel di bawahnya. Consumer integrasi dan aktor
 * sistem diberi label eksplisit; aktor tanpa akun yang dikenal selain itu tampil sebagai ID apa adanya.
 */
export function AuditActor({
  actor,
  names,
  emails,
  integration = false,
}: {
  actor: string;
  names: ReadonlyMap<string, string>;
  emails?: ReadonlyMap<string, string | null | undefined>;
  integration?: boolean;
}) {
  if (integration) {
    return (
      <Badge variant="info" className="max-w-full whitespace-normal break-all">
        Integrasi · {actor}
      </Badge>
    );
  }
  const systemLabel = SYSTEM_ACTOR_LABELS[actor];
  if (systemLabel) return <>{systemLabel}</>;
  const name = names.get(actor);
  if (!name) return <Code>{actor}</Code>;
  const email = emails?.get(actor)?.trim();
  return (
    <>
      <span className="whitespace-normal wrap-anywhere">{name}</span>
      {email ? (
        <span className="mt-1 block break-all text-annotation font-normal text-muted-foreground">
          {email}
        </span>
      ) : null}
    </>
  );
}

const AUDIT_OUTCOME_VARIANT: Record<string, 'success' | 'danger' | 'warning' | 'default'> = {
  berhasil: 'success',
  ditolak: 'danger',
  gagal: 'warning',
  dimulai: 'default',
};

const AUDIT_OUTCOME_LABEL: Record<string, string> = {
  berhasil: 'Berhasil',
  ditolak: 'Ditolak',
  gagal: 'Gagal',
  dimulai: 'Dimulai',
};

const AUDIT_OUTCOME_DOT: Record<string, string> = {
  berhasil: 'bg-emerald-600',
  ditolak: 'bg-destructive',
  gagal: 'bg-amber-600',
  dimulai: 'bg-muted-foreground',
};

/** Badge hasil audit dengan titik status; hasil tak dikenal tetap tampil apa adanya. */
export function AuditOutcomeBadge({ outcome }: { outcome: string }) {
  return (
    <Badge variant={AUDIT_OUTCOME_VARIANT[outcome] ?? 'default'} className="gap-1.5">
      <span
        aria-hidden="true"
        className={cn('size-1.5 rounded-full', AUDIT_OUTCOME_DOT[outcome] ?? 'bg-muted-foreground')}
      />
      {AUDIT_OUTCOME_LABEL[outcome] ?? outcome}
    </Badge>
  );
}

/**
 * Metadata audit disimpan sebagai string JSON, tetapi baris lama dapat kosong atau memuat nilai
 * non-JSON. Nilai valid dipretty-print; nilai non-JSON tetap terlihat apa adanya agar tidak hilang.
 */
export function auditMetadataDisplay(raw: string | null | undefined): { text: string | null; invalidJson: boolean } {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || trimmed === 'null') return { text: null, invalidJson: false };
  try {
    return { text: JSON.stringify(JSON.parse(trimmed), null, 2), invalidJson: false };
  } catch {
    return { text: raw ?? trimmed, invalidJson: true };
  }
}

function DetailField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-body-sm text-foreground">{children}</dd>
    </div>
  );
}

/** Isi detail satu peristiwa audit; dipisah dari Sheet agar dapat dirender dan diuji langsung. */
export function AuditDetailContent({
  log,
  names,
  emails,
}: {
  log: AuditDetailRow;
  names: ReadonlyMap<string, string>;
  emails?: ReadonlyMap<string, string | null | undefined>;
}) {
  const metadata = auditMetadataDisplay(log.metadata);
  return (
    <div className="flex flex-col gap-4 px-4 pb-4">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <DetailField label="Waktu">
          {formatWIBTime(log.at)} · {formatWIBDate(log.at)}
        </DetailField>
        <DetailField label="Aktor">
          <AuditActor actor={log.actor} names={names} emails={emails} integration={log.integration_actor} />
        </DetailField>
        <DetailField label="Tindakan">{log.action}</DetailField>
        <DetailField label="Hasil">
          <AuditOutcomeBadge outcome={log.outcome} />
        </DetailField>
        <DetailField label="Objek" className="sm:col-span-2">
          <Code>{log.object}</Code>
        </DetailField>
      </dl>
      <div className="flex flex-col gap-1">
        <p className="text-caption font-bold text-muted-foreground">Metadata</p>
        {metadata.text === null ? (
          <p className="text-body-sm text-muted-foreground">Tidak ada metadata tambahan untuk peristiwa ini.</p>
        ) : (
          <>
            {metadata.invalidJson && (
              <p className="text-caption text-muted-foreground">
                Metadata tidak berupa JSON valid; ditampilkan apa adanya.
              </p>
            )}
            <pre className="overflow-x-auto rounded-lg border border-border bg-muted p-3 text-caption whitespace-pre-wrap">
              {metadata.text}
            </pre>
          </>
        )}
      </div>
    </div>
  );
}

/** Drawer detail audit mengikuti pola drawer detail event integrasi. */
export function AuditDetailSheet({
  log,
  names,
  emails,
  onClose,
}: {
  log: AuditDetailRow | null;
  names: ReadonlyMap<string, string>;
  emails?: ReadonlyMap<string, string | null | undefined>;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={log !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="right" className="w-full overflow-y-auto [scrollbar-gutter:stable] sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Detail audit</SheetTitle>
          <SheetDescription>
            Salinan lengkap satu catatan audit, termasuk metadata teknis yang sudah diredaksi.
          </SheetDescription>
        </SheetHeader>
        {log && <AuditDetailContent log={log} names={names} emails={emails} />}
      </SheetContent>
    </Sheet>
  );
}
