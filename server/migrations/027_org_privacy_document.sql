-- Dokumen kebijakan privasi per organisasi (PR29 tahap B). Dokumen adalah versi append-only:
-- setiap teks/PDF baru mendapat nomor versi, hash isi, waktu, dan aktor; versi lama tidak ditimpa
-- karena persetujuan/responden bisa telah membaca dokumen sebelumnya. Berkas PDF disimpan di disk
-- pada path ber-ID dokumen (bukan nama kiriman); metadata aktif menunjuk versi terbaru lewat
-- organizations.privacy_document_id, sedangkan menghapus dokumen hanya melepas pointer aktif.
CREATE TABLE organization_privacy_documents (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  kind TEXT NOT NULL,
  content_text TEXT,
  file_name TEXT,
  file_mime TEXT,
  file_sha256 TEXT NOT NULL,
  file_size INTEGER,
  created_by TEXT REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  CONSTRAINT organization_privacy_documents_org_version_uq UNIQUE (organization_id, version),
  CONSTRAINT organization_privacy_documents_kind_known CHECK (kind IN ('text', 'file')),
  CONSTRAINT organization_privacy_documents_shape CHECK (
    (
      kind = 'text'
      AND content_text IS NOT NULL
      AND file_name IS NULL
      AND file_mime IS NULL
      AND file_size IS NULL
    ) OR (
      kind = 'file'
      AND content_text IS NULL
      AND file_mime = 'application/pdf'
      AND file_size IS NOT NULL
      AND file_size > 0
    )
  )
);

CREATE INDEX ix_org_privacy_documents_org_version
  ON organization_privacy_documents (organization_id, version DESC);

ALTER TABLE organizations
  ADD COLUMN privacy_document_id TEXT REFERENCES organization_privacy_documents(id);
