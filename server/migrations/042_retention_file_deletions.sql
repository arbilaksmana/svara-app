-- Antrean penghapusan objek milik retensi. Baris `consent_records`/`responses` dapat hilang sebelum
-- object storage berhasil dikosongkan; key deterministik disimpan di sini agar kegagalan dicoba lagi
-- pada run berikutnya. `last_error` hanya kode galat teknis (mis. EACCES/AccessDenied), bukan pesan
-- mentah yang dapat memuat path, endpoint, atau material kredensial.
CREATE TABLE retention_file_deletions (
  storage_key TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('organization', 'platform')),
  source_id TEXT NOT NULL,
  queued_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_attempt_at TEXT,
  last_error TEXT
);

CREATE INDEX ix_retention_file_deletions_scope
  ON retention_file_deletions (source, source_id, queued_at);
