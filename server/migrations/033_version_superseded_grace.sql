-- Masa tenggang kiriman versi yang digantikan (keputusan owner 2026-12-07).
--
-- Sebelumnya publish versi baru menutup versi lama dan seluruh kiriman ke versi itu langsung ditolak,
-- termasuk responden yang sudah membaca notice dan memberi persetujuan sebelum versi baru terbit.
-- `accept_until` adalah batas terakhir kiriman yang masih dapat diterima untuk versi berstatus closed:
-- - superseded: closed_at + 24 jam (diisi kode publish);
-- - close/archive manual: waktu penutupan itu sendiri, sehingga tidak ada sisa masa tenggang.
-- Kolom memakai TEXT ISO-8601 UTC seperti seluruh timestamp aplikasi agar nilai yang dibaca server
-- byte-identik dengan kontrak HTTP dan tidak bergantung pada parsing timestamptz driver.
--
-- Backfill: pada transaksi publish, closed_at versi lama sama persis dengan published_at versi
-- penggantinya. Baris historis dengan pola itu dianggap superseded dan mendapat closed_at + 24 jam;
-- penutupan lain dianggap manual/arsip dan accept_until = closed_at (sudah tertutup seketika).
ALTER TABLE survey_versions ADD COLUMN IF NOT EXISTS accept_until TEXT;

UPDATE survey_versions old
   SET accept_until = CASE
     WHEN EXISTS (
       SELECT 1 FROM survey_versions newer
        WHERE newer.survey_id = old.survey_id
          AND newer.number > old.number
          AND newer.published_at = old.closed_at
     ) THEN to_char((old.closed_at::timestamptz + interval '24 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
     ELSE old.closed_at
   END
 WHERE old.closed_at IS NOT NULL
   AND old.accept_until IS NULL
   AND pg_input_is_valid(old.closed_at, 'timestamptz');
