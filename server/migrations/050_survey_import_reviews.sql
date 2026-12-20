CREATE TABLE survey_import_reviews (
  version_id TEXT PRIMARY KEY REFERENCES survey_versions(id) ON DELETE CASCADE,
  review JSONB NOT NULL CHECK (jsonb_typeof(review) = 'object' AND octet_length(review::text) <= 192000)
);
