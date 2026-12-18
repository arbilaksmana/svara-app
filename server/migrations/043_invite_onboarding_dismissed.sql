-- Penanda bahwa akun creator pernah memilih "Lewati untuk sekarang" pada layar onboarding
-- kode undangan organisasi (ISO-8601 UTC). NULL berarti belum pernah dilewati.
ALTER TABLE accounts ADD COLUMN invite_onboarding_dismissed_at TEXT;
