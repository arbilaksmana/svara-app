-- SEC-12: identitas konsumen untuk kredensial integrasi. Satu konsumen dapat memiliki beberapa
-- token dan satu token tetap dibatasi tepat satu organisasi atau satu survei oleh constraint lama.
-- Baris yang sudah ada sebelum migrasi ini tidak dapat disimpulkan konsumennya sehingga consumer
-- dibiarkan NULL; penerbitan baru lewat `pnpm integration:issue` selalu mengisi nama konsumen.
--
-- Idempoten: ADD COLUMN IF NOT EXISTS dan CHECK dipasang sekali lewat DO blok.
ALTER TABLE integration_token_scopes ADD COLUMN IF NOT EXISTS consumer TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'integration_token_scopes_consumer_len'
  ) THEN
    ALTER TABLE integration_token_scopes
      ADD CONSTRAINT integration_token_scopes_consumer_len
      CHECK (consumer IS NULL OR (char_length(trim(consumer)) > 0 AND char_length(consumer) <= 120));
  END IF;
END
$$;
