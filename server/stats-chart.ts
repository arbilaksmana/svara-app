import { fail } from './http.ts';

/** Rentang agregat grafik respons, dipakai bersama oleh /admin/stats dan /org/stats. */
export type StatsRange = 'today' | '7d' | '30d' | '6m';

const STATS_RANGES: readonly StatsRange[] = ['today', '7d', '30d', '6m'];

/** Rentang grafik: nilai hilang memakai 30d, nilai lain adalah galat klien. */
export function statsRange(raw: unknown): StatsRange {
  if (raw === undefined) return '30d';
  if (typeof raw !== 'string' || !STATS_RANGES.includes(raw as StatsRange)) {
    fail(400, 'validation_error', 'range harus salah satu dari today, 7d, 30d, atau 6m.');
  }
  return raw as StatsRange;
}

/**
 * Satu query agregat per rentang: bucket penuh dari generate_series LEFT JOIN hitungan respons,
 * sehingga periode kosong tetap hadir bernilai 0. Semua batas dan bucket memakai waktu WIB;
 * `submitted_at` disimpan sebagai teks ISO UTC dan baru dikonversi di sini.
 * extraCondition adalah fragmen SQL konstan (bukan masukan pengguna) untuk membatasi lingkup,
 * misalnya filter organisasi; parameternya menyusul sebagai parameter query pertama.
 */
export function statsChartSql(range: StatsRange, extraCondition = ''): string {
  const endExpr = range === 'today' ? "(start_wib + interval '1 day')" : 'end_wib';
  // Dua lapis saringan. Lapis teks memakai indeks ix_responses_submitted_at (migrasi 056) dan sengaja dilebihkan
  // satu hari di kedua sisi supaya benar untuk offset zona waktu apa pun; lapis timestamptz menentukan batas WIB persis.
  const countsWhere = `submitted_at COLLATE "C" >= to_char(start_wib - interval '1 day', 'YYYY-MM-DD')
         AND submitted_at COLLATE "C" < to_char(${endExpr} + interval '1 day', 'YYYY-MM-DD')
         AND submitted_at::timestamptz >= start_wib AT TIME ZONE 'Asia/Jakarta'
         AND submitted_at::timestamptz < ${endExpr} AT TIME ZONE 'Asia/Jakarta'${extraCondition}`;
  switch (range) {
    case 'today':
      return `
    WITH bounds AS (
      SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AS start_wib
    ),
    buckets AS (
      SELECT generate_series(start_wib, start_wib + interval '23 hours', interval '1 hour') AS bucket
        FROM bounds
    ),
    counts AS (
      SELECT date_trunc('hour', submitted_at::timestamptz AT TIME ZONE 'Asia/Jakarta') AS bucket,
             COUNT(*)::int AS responses
        FROM responses, bounds
       WHERE ${countsWhere}
       GROUP BY 1
    )
    SELECT to_char(b.bucket, 'YYYY-MM-DD"T"HH24') AS point, COALESCE(c.responses, 0) AS responses
      FROM buckets b
      LEFT JOIN counts c USING (bucket)
     ORDER BY b.bucket`;
    case '7d':
      return `
    WITH bounds AS (
      SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') - interval '6 days' AS start_wib,
             date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') + interval '1 day' AS end_wib
    ),
    buckets AS (
      SELECT generate_series(start_wib, end_wib - interval '1 day', interval '1 day') AS bucket
        FROM bounds
    ),
    counts AS (
      SELECT date_trunc('day', submitted_at::timestamptz AT TIME ZONE 'Asia/Jakarta') AS bucket,
             COUNT(*)::int AS responses
        FROM responses, bounds
       WHERE ${countsWhere}
       GROUP BY 1
    )
    SELECT to_char(b.bucket, 'YYYY-MM-DD') AS point, COALESCE(c.responses, 0) AS responses
      FROM buckets b
      LEFT JOIN counts c USING (bucket)
     ORDER BY b.bucket`;
    case '30d':
      return `
    WITH bounds AS (
      SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') - interval '29 days' AS start_wib,
             date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') + interval '1 day' AS end_wib
    ),
    buckets AS (
      SELECT generate_series(start_wib, end_wib - interval '1 day', interval '1 day') AS bucket
        FROM bounds
    ),
    counts AS (
      SELECT date_trunc('day', submitted_at::timestamptz AT TIME ZONE 'Asia/Jakarta') AS bucket,
             COUNT(*)::int AS responses
        FROM responses, bounds
       WHERE ${countsWhere}
       GROUP BY 1
    )
    SELECT to_char(b.bucket, 'YYYY-MM-DD') AS point, COALESCE(c.responses, 0) AS responses
      FROM buckets b
      LEFT JOIN counts c USING (bucket)
     ORDER BY b.bucket`;
    case '6m':
      return `
    WITH bounds AS (
      SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta') - interval '5 months' AS start_wib,
             date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta') + interval '1 month' AS end_wib
    ),
    buckets AS (
      SELECT generate_series(start_wib, end_wib - interval '1 month', interval '1 month') AS bucket
        FROM bounds
    ),
    counts AS (
      SELECT date_trunc('month', submitted_at::timestamptz AT TIME ZONE 'Asia/Jakarta') AS bucket,
             COUNT(*)::int AS responses
        FROM responses, bounds
       WHERE ${countsWhere}
       GROUP BY 1
    )
    SELECT to_char(b.bucket, 'YYYY-MM') AS point, COALESCE(c.responses, 0) AS responses
      FROM buckets b
      LEFT JOIN counts c USING (bucket)
     ORDER BY b.bucket`;
  }
}
