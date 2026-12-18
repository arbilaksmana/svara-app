-- Revisi produk putaran 1: email responden, banner survei, artifact ekspor aman,
-- dan prasyarat penghapusan akun self-service.

-- Email responden baru wajib divalidasi aplikasi sebelum ditulis. Kolom tetap nullable
-- untuk respondent legacy yang dibuat sebelum aturan ini berlaku.
ALTER TABLE respondents ADD COLUMN email TEXT;
ALTER TABLE respondents
  ADD CONSTRAINT respondents_email_format CHECK (
    email IS NULL OR (
      length(email) <= 254
      AND position('@' IN email) > 1
      AND position('.' IN split_part(email, '@', 2)) > 1
      AND email !~ '[[:space:]]'
    )
  );

-- owner_type='survey' dipakai untuk banner survei. owner_type='section' tetap ada
-- pada constraint agar data gambar section legacy tidak rusak; upload baru ditolak aplikasi.
ALTER TABLE survey_images DROP CONSTRAINT survey_images_owner_type_check;
ALTER TABLE survey_images
  ADD CONSTRAINT survey_images_owner_type_check CHECK (owner_type IN ('question', 'section', 'survey'));

-- Metadata artifact CSV privat. Token unduh hanya disimpan sebagai hash; survey_id dan
-- deletion_request_id sengaja bukan FK karena artifact account_deletion harus tetap dapat
-- diunduh setelah akun, request, dan survei sumbernya benar-benar dihapus.
CREATE TABLE export_artifacts (
  id TEXT PRIMARY KEY,
  survey_id TEXT,
  deletion_request_id TEXT,
  purpose TEXT NOT NULL CHECK (purpose IN ('survey_export', 'account_deletion')),
  storage_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_ciphertext TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  downloaded_at TEXT
);

CREATE INDEX ix_export_artifacts_survey ON export_artifacts(survey_id);
CREATE INDEX ix_export_artifacts_expires ON export_artifacts(expires_at);
CREATE INDEX ix_export_artifacts_deletion_request ON export_artifacts(deletion_request_id);

-- Email artifact memakai placeholder di antrean. ID artifact disimpan tanpa FK karena artifact
-- kedaluwarsa memang dibersihkan; worker memperlakukan referensi yang hilang sebagai kegagalan permanen.
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_known;
ALTER TABLE email_outbox
  ADD CONSTRAINT email_outbox_kind_known CHECK (kind IN ('generic', 'response_notification', 'invitation', 'auth', 'export_artifact', 'account_deletion'));
ALTER TABLE email_outbox ADD COLUMN export_artifact_id TEXT;
ALTER TABLE email_outbox ADD COLUMN account_deletion_request_id TEXT;
CREATE INDEX ix_email_outbox_export_artifact
  ON email_outbox(export_artifact_id, created_at DESC) WHERE export_artifact_id IS NOT NULL;
CREATE INDEX ix_email_outbox_account_deletion
  ON email_outbox(account_deletion_request_id, created_at DESC) WHERE account_deletion_request_id IS NOT NULL;

-- Permintaan hapus akun. Row request boleh ikut hilang cascade saat akun final dihapus;
-- artifact export-before-delete tidak bergantung FK padanya. Token konfirmasi hanya disimpan
-- sebagai hash untuk pencocokan dan ciphertext agar email dapat diwujudkan saat worker mengirim.
CREATE TABLE account_deletion_requests (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_ciphertext TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('delete_now', 'export_first')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'consumed', 'cancelled')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  survey_count INTEGER NOT NULL DEFAULT 0 CHECK (survey_count >= 0),
  response_count INTEGER NOT NULL DEFAULT 0 CHECK (response_count >= 0),
  export_artifact_count INTEGER NOT NULL DEFAULT 0 CHECK (export_artifact_count >= 0)
);

CREATE INDEX ix_account_deletion_requests_account ON account_deletion_requests(account_id);
CREATE INDEX ix_account_deletion_requests_expires ON account_deletion_requests(expires_at);
-- Satu permintaan pending per akun: permintaan baru menggantikan tautan lama agar tidak ada
-- beberapa tautan konfirmasi hidup sekaligus.
CREATE UNIQUE INDEX ux_account_deletion_requests_pending
  ON account_deletion_requests(account_id) WHERE status = 'pending';

-- Audit minimum harus bertahan untuk integritas sistem, tetapi identitas akun diputus.
ALTER TABLE audit_logs DROP CONSTRAINT audit_logs_account_id_fkey;
ALTER TABLE audit_logs
  ADD CONSTRAINT audit_logs_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL;

-- Undangan organisasi adalah histori organisasi. Pembuat/pemakai akun yang dihapus
-- dianonimkan menjadi NULL, bukan menghapus histori organisasi.
ALTER TABLE organization_invitations ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE organization_invitations DROP CONSTRAINT organization_invitations_created_by_fkey;
ALTER TABLE organization_invitations
  ADD CONSTRAINT organization_invitations_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE organization_invitations DROP CONSTRAINT organization_invitations_used_by_fkey;
ALTER TABLE organization_invitations
  ADD CONSTRAINT organization_invitations_used_by_fkey FOREIGN KEY (used_by) REFERENCES accounts(id) ON DELETE SET NULL;

ALTER TABLE organization_privacy_documents DROP CONSTRAINT organization_privacy_documents_created_by_fkey;
ALTER TABLE organization_privacy_documents
  ADD CONSTRAINT organization_privacy_documents_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id) ON DELETE SET NULL;
