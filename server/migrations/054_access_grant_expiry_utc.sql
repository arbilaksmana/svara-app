-- Batas izin akses dibandingkan sebagai teks di daftar survei, jadi semua baris memakai bentuk UTC
-- `YYYY-MM-DDTHH:MM:SS.mmmZ`. CHECK migrasi 021 menjamin nilainya terbaca sebagai timestamptz.
UPDATE access_grants
   SET expires_at = to_char(expires_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 WHERE expires_at ~ '\d{2}:\d{2}(:\d{2}(\.\d+)?)?([zZ]|[+-]\d{2}:?\d{2})$'
   AND expires_at !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$';
