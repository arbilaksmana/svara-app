"use client";

import { cn } from "../../lib/utils";
import { Badge } from "../../components/ui/badge";
import type { EventStatus, IntegrationEvent } from "../../lib/types";

/** Nama manusiawi tipe event; tipe di luar peta tampil apa adanya (mis. tipe baru dari server). */
const EVENT_TYPE_LABEL: Record<string, string> = {
  "survey.submitted": "Pengiriman respons survei",
  "survey-data.read": "Pembacaan data survei",
};

const EVENT_TYPE_DESCRIPTION: Record<string, string> = {
  "survey.submitted": "Satu respons tersimpan — dikirim ke layanan tujuan.",
  "survey-data.read": "Layanan membaca data survei lewat API.",
};

export function eventTypeLabel(type: string): string {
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

export function integrationTargetLabel(target: string): string {
  return INTEGRATION_TARGET_LABEL[target] ?? target;
}

/**
 * Penanda sumber catatan per tipe event. Pembacaan data adalah jalur nyata (konsumen memanggil API),
 * sedangkan event outbound hanya jejak tercatat: belum ada pengiriman keluar, jadi tidak boleh
 * diberi label "Production" seolah sudah dikirim.
 */
export function eventDeliveryLabel(event: IntegrationEvent): string {
  if (event.type === "survey-data.read") return "Pembacaan API";
  return event.simulated ? "Arsip" : "Tercatat";
}

/** Penjelasan satu baris untuk tabel kejadian; baris awam tidak perlu membaca nama teknis tipe. */
export function eventDescription(event: IntegrationEvent): string {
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

export const EVENT_STATUS_LABEL: Record<EventStatus, string> = {
  delivered: "Terkirim",
  pending: "Menunggu",
  failed: "Gagal",
};

const EVENT_STATUS_DOT: Record<EventStatus, string> = {
  delivered: "bg-emerald-600",
  pending: "bg-amber-600",
  failed: "bg-white/80",
};

export function EventStatusBadge({ status }: { status: EventStatus }) {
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
