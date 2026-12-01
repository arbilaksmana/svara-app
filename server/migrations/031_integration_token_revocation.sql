-- SEC-12 lanjutan: kredensial integrasi harus dapat dikelola dan dicabut dari layar super admin.
--
-- `integration_token_scopes` semula hanya memakai `token_hash` sebagai kunci utama. Hash itu bukan
-- identitas yang layak dipakai pada API admin: daftar kredensial tidak boleh mengirim material yang
-- berhubungan langsung dengan token, sedangkan operasi pencabutan tetap membutuhkan identitas baris
-- yang stabil. Tanpa kolom pencabutan, satu-satunya cara mematikan token bocor adalah menghapus baris
-- secara manual di basis data — jejak administratif hilang dan operator harus membuka terminal.
--
-- Perubahan:
-- - `id` publik per baris, dibuat otomatis sebagai `itok_` + 32 heksadesimal acak. Baris lama diisi
--   ulang sekali; baris baru memakai DEFAULT sehingga CLI lama yang tidak menyebut kolom ini tetap
--   berjalan tanpa perubahan pemanggil.
-- - `revoked_at` ISO-8601 berzona waktu; NULL = belum dicabut. Jalur autentikasi integrasi menolak
--   baris non-NULL sebagai kredensial tidak dikenal, sama seperti token yang memang tidak terdaftar.
--
-- Data lama aman: seluruh token yang sudah ada tetap aktif (`revoked_at` NULL) dan tidak perlu
-- diterbitkan ulang. Token mentah tidak pernah disimpan, jadi backfill hanya menambah identitas baris.
--
-- Idempoten: kolom memakai ADD COLUMN IF NOT EXISTS, backfill hanya untuk NULL, dan constraint dipasang
-- sekali lewat DO blok. File ini sendiri tercatat sekali oleh schema_migrations seperti migrasi lain.
ALTER TABLE integration_token_scopes ADD COLUMN IF NOT EXISTS id TEXT;
ALTER TABLE integration_token_scopes ADD COLUMN IF NOT EXISTS revoked_at TEXT;

UPDATE integration_token_scopes
   SET id = 'itok_' || replace(gen_random_uuid()::text, '-', '')
 WHERE id IS NULL;

ALTER TABLE integration_token_scopes ALTER COLUMN id SET NOT NULL;
ALTER TABLE integration_token_scopes
  ALTER COLUMN id SET DEFAULT ('itok_' || replace(gen_random_uuid()::text, '-', ''));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'integration_token_scopes_id_key'
  ) THEN
    ALTER TABLE integration_token_scopes
      ADD CONSTRAINT integration_token_scopes_id_key UNIQUE (id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'integration_token_scopes_id_format'
  ) THEN
    ALTER TABLE integration_token_scopes
      ADD CONSTRAINT integration_token_scopes_id_format
      CHECK (id ~ '^itok_[a-f0-9]{32}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'integration_token_scopes_revoked_at_iso'
  ) THEN
    ALTER TABLE integration_token_scopes
      ADD CONSTRAINT integration_token_scopes_revoked_at_iso
      CHECK (revoked_at IS NULL OR pg_input_is_valid(revoked_at, 'timestamptz'));
  END IF;
END
$$;
