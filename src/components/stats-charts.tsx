'use client';

import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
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
import type { ChartRange } from '../lib/api';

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
  const summary = `Respons ${windowLabel} (total ${total}): ${data.map((row) => `${row.label} ${row.responses}`).join(", ")}.`;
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

function ResponsesPerSurveyChart({ rows }: { rows: Array<{ name: string; responses: number }> }) {
  const ready = useChartsReady();
  const data = rows.map((row) => ({ name: row.name, responses: row.responses }));
  /** Nama survei utuh selalu tersedia di tooltip dan daftar pembaca layar; sumbu hanya ringkasannya. */
  function shortCategory(value: string) {
    const clipped = value.length > 16 ? `${value.slice(0, 15)}…` : value;
    return clipped.replace(/ /gu, "\u00a0");
  }
  const summary = `Respons per survei: ${data.map((row) => `${row.name} ${row.responses}`).join(", ")}.`;
  return (
    <>
      <div role="img" aria-label={summary} className="flex flex-1 flex-col">
        {ready && (
          <ChartContainer
            config={{
              responses: { label: "Respons", color: "var(--color-chart-2)" },
            }}
            className="aspect-auto min-h-64 min-w-[20rem] flex-1"
          >
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 0, right: 16, left: 8, bottom: 0 }}
              accessibilityLayer
            >
              <CartesianGrid horizontal={false} />
              <XAxis
                type="number"
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={112}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }}
                tickFormatter={shortCategory}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar
                dataKey="responses"
                fill="var(--color-responses)"
                radius={[0, 4, 4, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ChartContainer>
        )}
      </div>
      {/* Sumbu memakai nama terpotong; nama utuh hanya ada di sini dan di tooltip. */}
      <ul className="sr-only">
        {data.map((row) => (
          <li key={row.name}>{row.name}</li>
        ))}
      </ul>
    </>
  );
}

/** Expandable: satu modul grafik bersama, tetapi hanya utilitas yang benar-benar dipakai lintas layar yang diekspor. */
export { ResponsesAreaChart, ResponsesPerSurveyChart };
