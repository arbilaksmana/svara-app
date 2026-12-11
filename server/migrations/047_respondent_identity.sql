ALTER TABLE respondents
  ADD COLUMN IF NOT EXISTS name TEXT,
  ADD COLUMN IF NOT EXISTS gender TEXT CHECK (gender IN ('laki-laki', 'perempuan', 'tidak-menyebutkan')),
  ADD COLUMN IF NOT EXISTS age INTEGER CHECK (age BETWEEN 1 AND 120);

ALTER TABLE survey_versions
  ADD COLUMN IF NOT EXISTS identity_gender_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS identity_age_enabled BOOLEAN NOT NULL DEFAULT FALSE;
