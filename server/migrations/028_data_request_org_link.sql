-- Permintaan data responden ditautkan ke organisasi pengendali bila diajukan dari
-- halaman privasi organisasi. Permintaan tanpa konteks organisasi tetap platform-level
-- (NULL) dan ditangani super admin; baris lama tidak dapat disimpulkan organisasinya
-- sehingga dibiarkan NULL.
ALTER TABLE data_requests ADD COLUMN IF NOT EXISTS organization_id TEXT REFERENCES organizations(id);

CREATE INDEX IF NOT EXISTS ix_data_requests_org
  ON data_requests (organization_id) WHERE organization_id IS NOT NULL;
