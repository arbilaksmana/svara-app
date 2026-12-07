-- Token undangan khusus dapat ditampilkan ulang kepada pengelola survei atas keputusan owner.
--
-- `token_hash` tetap satu-satunya pembanding untuk `/s/:token`. Kolom ini menyimpan token yang
-- dienkripsi AES-256-GCM memakai kunci `PUBLIC_LINK_TOKEN_KEY` di luar basis data, mengikuti pola
-- tautan umum pada migrasi 032. Undangan lama tanpa ciphertext tidak diisi tebakan token; pengelola
-- dapat menerbitkan ulang tautan untuk assignment itu.
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS token_ciphertext TEXT;
