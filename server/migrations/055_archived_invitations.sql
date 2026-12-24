-- Undangan yang terbit sebelum survei diarsipkan tetap mati setelah survei diterbitkan lagi, sama seperti
-- tautan umum. `revoked_reason` membedakannya dari undangan yang dicabut pengelola (NULL).
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS revoked_reason TEXT;
ALTER TABLE invitations DROP CONSTRAINT IF EXISTS invitations_revoked_reason_check;
ALTER TABLE invitations ADD CONSTRAINT invitations_revoked_reason_check
  CHECK (revoked_reason IS NULL OR revoked_reason = 'survey_archived');

-- Survei yang sudah berstatus arsip sebelum versi ini. Waktu arsip tidak dicatat tersendiri,
-- jadi `updated_at` survei dipakai sebagai perkiraan terdekat.
-- Undangan yang sudah dipakai atau sudah memiliki jawaban tidak disentuh.
UPDATE invitations i
   SET status = 'revoked', revoked_at = s.updated_at, revoked_reason = 'survey_archived', token_ciphertext = NULL
  FROM surveys s
 WHERE s.id = i.survey_id
   AND s.status = 'archived'
   AND i.status = 'active'
   AND i.used_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM responses r WHERE r.assignment_id = i.assignment_id);
