-- Migrasi penuh autentikasi ke Better Auth.
-- Model `user` Better Auth sengaja dipetakan ke tabel `accounts` agar seluruh FK domain Svara
-- (survei, grant, undangan, audit) tetap menunjuk baris akun yang sama. Kredensial berpindah
-- dari accounts.password_hash ke account.password milik Better Auth; sesi lama tidak dipindahkan
-- dan hangus serentak saat tabel legacy sessions dijatuhkan.

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS email_verified boolean;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS image text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS updated_at timestamptz;

-- Akun yang sudah ada sebelum migrasi adalah akun operasional yang sah; mereka ditandai
-- terverifikasi sekali di sini. Akun email+sandi yang dibuat setelah migrasi memakai default false
-- dan wajib menyelesaikan verifikasi email sebelum login.
UPDATE accounts SET email_verified = true WHERE email_verified IS NULL;
ALTER TABLE accounts ALTER COLUMN email_verified SET DEFAULT false;
ALTER TABLE accounts ALTER COLUMN email_verified SET NOT NULL;

-- Better Auth membaca kolom tanggal sebagai timestamptz/Date. Domain Svara lain tetap memakai
-- teks ISO; hanya kolom milik model user Better Auth yang dikonversi.
ALTER TABLE accounts ALTER COLUMN created_at TYPE timestamptz USING created_at::timestamptz;
ALTER TABLE accounts ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
UPDATE accounts SET updated_at = created_at WHERE updated_at IS NULL;
ALTER TABLE accounts ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE accounts ALTER COLUMN updated_at SET NOT NULL;

CREATE TABLE IF NOT EXISTS account (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS account_user_id_idx ON account (user_id);

-- Salin sandi format scrypt Svara apa adanya. Verifikasi kustom di konfigurasi Better Auth
-- memahami format ini, jadi sandi lama tetap berlaku tanpa meminta reset massal.
INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
SELECT 'legacy_' || a.id, a.id, 'credential', a.id, a.password_hash, a.created_at, a.updated_at
  FROM accounts a
 WHERE a.password_hash IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM account existing
      WHERE existing.provider_id = 'credential' AND existing.user_id = a.id
   );

-- Tidak ada hash sandi paralel di model user setelah salinan credential dibuat.
ALTER TABLE accounts DROP COLUMN IF EXISTS password_hash;

-- Keputusan operasional: semua sesi lama hangus sekali saat migrasi. Tabel ini sengaja tidak
-- disalin ke session Better Auth karena format token/cookie berbeda.
DROP TABLE IF EXISTS sessions;

CREATE TABLE IF NOT EXISTS session (
  id text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  token text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ip_address text,
  user_agent text,
  user_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS session_token_uidx ON session (token);
CREATE INDEX IF NOT EXISTS session_user_id_idx ON session (user_id);

CREATE TABLE IF NOT EXISTS verification (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS verification_identifier_idx ON verification (identifier);

-- Penyimpanan rate limit Better Auth di database agar batas tetap konsisten setelah restart.
CREATE TABLE IF NOT EXISTS rate_limit (
  id text PRIMARY KEY,
  key text NOT NULL,
  count integer NOT NULL,
  last_request bigint NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS rate_limit_key_uidx ON rate_limit (key);

-- Indeks yang dideklarasikan skema Better Auth untuk email akun. Constraint UNIQUE lama
-- accounts_email_key tetap ada; indeks bernama ini membuat introspeksi Better Auth cocok.
CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_uidx ON accounts (email);
