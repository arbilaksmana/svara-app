-- Antrean email produksi: notifikasi respons dan undangan khusus.
--
-- Email dikirim dari proses API secara asynchronous. Isi pesan disimpan agar percobaan ulang
-- tetap mungkin setelah restart; token undangan mentah tidak disimpan di antrean — template undangan
-- memakai tautan ber-ID undangan yang memang menjadi bentuk akses publik setelah kode ditukar.
-- `email_daily_usage` menghitung setiap percobaan SMTP per hari UTC secara atomik, sehingga kuota
-- Resend gratis (default 100/hari) tidak dilampaui saat worker berjalan ulang atau proses restart.
CREATE TABLE email_daily_usage (
  day TEXT PRIMARY KEY,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT email_daily_usage_day_shape CHECK (day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT email_daily_usage_count_nonnegative CHECK (attempt_count >= 0)
);

CREATE TABLE email_outbox (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  text_body TEXT NOT NULL,
  html_body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_attempt_at TEXT,
  last_attempt_at TEXT,
  claim_expires_at TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_error TEXT,
  survey_id TEXT REFERENCES surveys(id) ON DELETE SET NULL,
  invitation_id TEXT REFERENCES invitations(id) ON DELETE SET NULL,
  response_id TEXT REFERENCES responses(id) ON DELETE SET NULL,
  CONSTRAINT email_outbox_kind_known CHECK (kind IN ('generic', 'response_notification', 'invitation')),
  CONSTRAINT email_outbox_status_known CHECK (status IN ('queued', 'sending', 'sent', 'logged', 'failed')),
  CONSTRAINT email_outbox_attempts_nonnegative CHECK (attempts >= 0),
  CONSTRAINT email_outbox_max_attempts_positive CHECK (max_attempts >= 1),
  CONSTRAINT email_outbox_recipient_len CHECK (char_length(recipient_email) BETWEEN 3 AND 254),
  CONSTRAINT email_outbox_subject_len CHECK (char_length(subject) BETWEEN 1 AND 200)
);

CREATE INDEX ix_email_outbox_claim
  ON email_outbox (status, next_attempt_at, created_at);
CREATE INDEX ix_email_outbox_invitation
  ON email_outbox (invitation_id, created_at DESC) WHERE invitation_id IS NOT NULL;
CREATE INDEX ix_email_outbox_response
  ON email_outbox (response_id) WHERE response_id IS NOT NULL;
CREATE INDEX ix_email_outbox_survey
  ON email_outbox (survey_id, created_at DESC) WHERE survey_id IS NOT NULL;

-- Preferensi per survei. Bawaan aktif sesuai keputusan produk; pengelola dapat mematikannya
-- dari Pengaturan tanpa memengaruhi undangan yang memang diminta responden/pengelola.
ALTER TABLE survey_settings
  ADD COLUMN IF NOT EXISTS response_notifications INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'survey_settings_response_notifications_binary'
  ) THEN
    ALTER TABLE survey_settings
      ADD CONSTRAINT survey_settings_response_notifications_binary
      CHECK (response_notifications IN (0, 1));
  END IF;
END
$$;

-- Alamat penerima bersifat opsional dan hanya diisi untuk undangan khusus yang diminta dikirim.
ALTER TABLE invitations
  ADD COLUMN IF NOT EXISTS recipient_email TEXT;
