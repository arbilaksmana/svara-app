'use client';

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

/**
 * Bagian grafik respons yang memakai recharts. Dipisah dari `stats-charts` agar pustakanya (sekitar
 * 140 KB gzip) diunduh setelah halaman tampil, bukan bersama setiap halaman admin.
 */
export function ResponsesAreaPlot({ data }: { data: Array<{ label: string; responses: number }> }) {
  return (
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
  );
}
