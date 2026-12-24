'use client';

import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from './ui/chart';
import { Button } from './ui/button';
import type { ChartRange } from '../lib/api';
import { formatCount } from "../lib/summary";

/**
 * Grafik statistik bersama untuk ringkasan super admin dan ringkasan organisasi.
 * Satu implementasi agar kedua peran melihat visual, label, dan perilaku yang sama;
 * lingkup data sepenuhnya ditentukan endpoint server masing-masing.
 */

/** `short` dipakai tab pemilih rentang; `label` tetap dipakai kalimat aksesibel grafik. */
export const RANGE_OPTIONS: Array<{ value: ChartRange; label: string; short: string }> = [
  { value: "today", label: "Hari ini", short: "Hari ini" },
  { value: "7d", label: "7 hari terakhir", short: "7 hari" },
  { value: "30d", label: "30 hari terakhir", short: "30 hari" },
  { value: "6m", label: "6 bulan terakhir", short: "6 bulan" },
];

const RANGE_LABEL: Record<ChartRange, string> = {
  today: "hari ini",
  "7d": "7 hari terakhir",
  "30d": "30 hari terakhir",
  "6m": "6 bulan terakhir",
};

/**
 * Label sumbu dari kunci titik server: 'YYYY-MM-DDTHH' (per jam), 'YYYY-MM-DD' (per hari),
 * atau 'YYYY-MM' (per bulan). Format dibaca dari panjang kunci, bukan state rentang, karena
 * satu render transisi bisa membawa deret rentang lama saat pemilih baru diganti.
 * Titik harian ditulis 'dd/MM' karena jendela 30 hari melewati dua bulan.
 */
function pointLabel(point: string): string {
  if (point.length === 7) return monthLabel(point);
  if (point.length === 13) return `${point.slice(11, 13)}:00`;
  return `${point.slice(8, 10)}/${point.slice(5, 7)}`;
}

/** Nama bulan singkat Indonesia untuk titik bulanan 'YYYY-MM'. */
const MONTH_SHORT = new Intl.DateTimeFormat("id-ID", { month: "short" });

function monthLabel(point: string): string {
  return MONTH_SHORT.format(new Date(`${point}-01T00:00:00`));
}

/** Recharts butuh pengukuran DOM; grafik dirender setelah mount agar SSR tetap ringan. */
function useChartsReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready;
}

/** Satu titik deret respons sesuai kontrak endpoint statistik. */
export type ChartPoint = { point: string; responses: number };

function ResponsesAreaChart({
  chart,
  range,
}: {
  chart: ChartPoint[];
  range: ChartRange;
}) {
  const ready = useChartsReady();
  const data = chart.map((row) => ({
    label: pointLabel(row.point),
    responses: row.responses,
  }));
  if (data.length === 0) {
    return (
      <p className="text-caption text-muted-foreground">
        Belum ada data respons untuk rentang ini.
      </p>
    );
  }
  const total = data.reduce((sum, row) => sum + row.responses, 0);
  const windowLabel = RANGE_LABEL[range];
  const summary = `Respons ${windowLabel} (total ${formatCount(total)}): ${data.map((row) => `${row.label} ${formatCount(row.responses)}`).join(", ")}.`;
  return (
    <>
      <div role="img" aria-label={summary} className="flex flex-1 flex-col">
        {ready && (
          <ChartContainer
            config={{
              responses: { label: "Respons", color: "var(--color-chart-1)" },
            }}
            className="aspect-auto min-h-[250px] w-full flex-1"
          >
            <AreaChart
              data={data}
              margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              accessibilityLayer
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                minTickGap={24}
                tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }}
              />
              <YAxis
                allowDecimals={false}
                width={36}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Area
                type="monotone"
                dataKey="responses"
                stroke="var(--color-responses)"
                strokeWidth={2}
                fill="var(--color-responses)"
                fillOpacity={0.15}
                isAnimationActive={false}
              />
            </AreaChart>
          </ChartContainer>
        )}
      </div>
    </>
  );
}

/*
 * Daftar peringkat, bukan grafik batang: satu kartu Ringkasan juga dipakai data preview dengan belasan
 * survei, dan grafik sumbu-kategori mengecilkan label serta bar sampai tak terbaca. Tinggi baris tetap,
 * angka ditulis sebagai teks, dan satu survei selalu satu baris. Daftar dipaginasi agar kartu tidak
 * memanjang saat jumlah survei bertambah.
 */
const SURVEYS_PER_PAGE = 6;

function ResponsesPerSurveyChart({ rows }: { rows: Array<{ name: string; responses: number }> }) {
  const sorted = [...rows].sort((a, b) => b.responses - a.responses);
  const [page, setPage] = useState(0);
  const total = sorted.reduce((sum, row) => sum + row.responses, 0);
  const max = sorted[0]?.responses ?? 0;
  const summary = `Respons per survei: ${sorted.map((row) => `${row.name} ${formatCount(row.responses)}`).join(", ")}.`;
  const pageCount = Math.max(1, Math.ceil(sorted.length / SURVEYS_PER_PAGE));
  const safePage = Math.min(page, pageCount - 1);
  const start = safePage * SURVEYS_PER_PAGE;
  const visible = sorted.slice(start, start + SURVEYS_PER_PAGE);
  const end = start + visible.length;

  // Jumlah survei berubah (mis. setelah muat ulang): kembali ke halaman pertama agar tidak kosong.
  useEffect(() => setPage(0), [sorted.length]);

  if (sorted.length === 0) {
    return <p className="text-body-sm text-muted-foreground">Belum ada survei yang menerima respons.</p>;
  }
  return (
    <>
      <div role="img" aria-label={summary} className="grid gap-x-8 sm:grid-cols-2">
        {visible.map((row, index) => {
          const share = total > 0 ? Math.round((row.responses / total) * 100) : 0;
          // Baris tanpa respons tidak boleh tampak punya porsi; sisanya relatif terhadap nilai terbesar.
          const width =
            row.responses > 0 && max > 0
              ? Math.max(2, Math.round((row.responses / max) * 100))
              : 0;
          return (
            <div key={`${row.name}-${start + index}`} className="grid grid-cols-[1fr_auto] content-start gap-x-4 gap-y-1.5 border-b border-border py-3">
              <span className="min-w-0 break-words text-body-sm font-bold text-foreground">{row.name}</span>
              <span className="whitespace-nowrap text-right text-body-sm tabular-nums text-foreground">
                {formatCount(row.responses)}
                <span className="ms-1 text-caption font-normal text-muted-foreground">· {share}%</span>
              </span>
              <div className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className="h-full rounded-full bg-[var(--color-chart-2)]" style={{ width: `${width}%` }} />
              </div>
            </div>
          );
        })}
      </div>
      {pageCount > 1 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <p className="text-caption tabular-nums text-muted-foreground" aria-live="polite">
            Menampilkan {formatCount(start + 1)}–{formatCount(end)} dari {formatCount(sorted.length)} survei
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPage(safePage - 1)}
              disabled={safePage === 0}
            >
              Sebelumnya
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPage(safePage + 1)}
              disabled={safePage >= pageCount - 1}
            >
              Berikutnya
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

/** Expandable: satu modul grafik bersama, tetapi hanya utilitas yang benar-benar dipakai lintas layar yang diekspor. */
export { ResponsesAreaChart, ResponsesPerSurveyChart };
