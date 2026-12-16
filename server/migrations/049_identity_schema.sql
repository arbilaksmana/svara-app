-- NULL keeps existing versions on their original identity rules and leaves old responses untouched.
ALTER TABLE survey_versions ADD COLUMN identity_schema JSONB
  CHECK (jsonb_typeof(identity_schema) = 'object');

-- Stored with the respondent so retention and survey deletion remove these values too.
ALTER TABLE respondents ADD COLUMN custom_identity JSONB NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(custom_identity) = 'object');
