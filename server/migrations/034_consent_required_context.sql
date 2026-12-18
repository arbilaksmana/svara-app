-- Persetujuan lintas versi hanya sah bila kebutuhan persetujuan saat consent dicatat sama dengan
-- kebutuhan survei terbaru. Nilai historis diisi dari survei pemilik consent.
ALTER TABLE consent_records ADD COLUMN IF NOT EXISTS consent_required TEXT;

UPDATE consent_records cr
   SET consent_required = s.consent_required
  FROM surveys s
 WHERE s.id = cr.survey_id
   AND cr.consent_required IS NULL;

ALTER TABLE consent_records ALTER COLUMN consent_required SET DEFAULT 'tidak';
ALTER TABLE consent_records ALTER COLUMN consent_required SET NOT NULL;
ALTER TABLE consent_records ADD CONSTRAINT consent_records_required_check
  CHECK (consent_required IN ('tidak', 'wajib_upload'));
