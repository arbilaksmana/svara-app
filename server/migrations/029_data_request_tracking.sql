-- Kode pelacakan publik untuk permintaan data: pemohon menerima kode acak saat
-- mengirim permintaan dan dapat mengecek statusnya tanpa akun. Kode panjang dan
-- acak agar tidak dapat ditebak berurutan; baris lama dibiarkan NULL karena
-- pemohonnya tidak pernah menerima kode.
ALTER TABLE data_requests ADD COLUMN IF NOT EXISTS tracking_code TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_data_requests_tracking
  ON data_requests (tracking_code) WHERE tracking_code IS NOT NULL;
