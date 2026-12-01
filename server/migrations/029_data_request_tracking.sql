-- Kode pelacakan publik untuk permintaan data. Hanya hash SHA-256 dari kode ternormalisasi
-- yang disimpan: plaintext dikembalikan sekali kepada pemohon saat submit, sehingga daftar
-- admin/kebocoran database tidak membuka status permintaan orang lain. Baris lama dibiarkan
-- NULL karena pemohonnya tidak pernah menerima kode.
ALTER TABLE data_requests ADD COLUMN IF NOT EXISTS tracking_code_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_data_requests_tracking_hash
  ON data_requests (tracking_code_hash) WHERE tracking_code_hash IS NOT NULL;
