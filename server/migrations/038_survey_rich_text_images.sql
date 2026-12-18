-- Metadata bagian dan gambar instrumen per versi. owner_key stabil: kode pertanyaan atau section_key.

CREATE TABLE survey_sections (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES survey_versions(id) ON DELETE CASCADE,
  section_key TEXT NOT NULL,
  ord INTEGER NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (version_id, section_key)
);

ALTER TABLE questions ADD COLUMN section_key TEXT;

WITH first_sections AS (
  SELECT version_id, section, MIN(ord) AS first_ord
    FROM questions
   GROUP BY version_id, section
), numbered AS (
  SELECT version_id, section, first_ord,
         ROW_NUMBER() OVER (PARTITION BY version_id ORDER BY first_ord, section) AS section_ord
    FROM first_sections
)
INSERT INTO survey_sections (id, version_id, section_key, ord, name)
SELECT 'sec_' || md5(version_id || ':' || section), version_id,
       'sec_' || md5(version_id || ':' || section), section_ord, section
  FROM numbered;

UPDATE questions q
   SET section_key = 'sec_' || md5(q.version_id || ':' || q.section);

ALTER TABLE questions ALTER COLUMN section_key SET NOT NULL;

CREATE TABLE survey_images (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES survey_versions(id) ON DELETE CASCADE,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('question', 'section')),
  owner_key TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  alt_text TEXT,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (version_id, owner_type, owner_key)
);

CREATE INDEX ix_survey_images_survey ON survey_images(survey_id);
CREATE INDEX ix_survey_images_storage_key ON survey_images(storage_key);
CREATE INDEX ix_survey_sections_version ON survey_sections(version_id);
