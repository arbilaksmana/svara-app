-- Tautan umum bisa dilihat ulang oleh pengelola survei tanpa menerbitkan ulang token.
--
-- `token_hash` tetap satu-satunya pembanding untuk `/s/:token`. Kolom ini menyimpan token yang
-- dienkripsi AES-256-GCM dengan kunci `PUBLIC_LINK_TOKEN_KEY` di luar basis data, sehingga dump
-- basis data saja tidak membuka tautan. Berbeda dari kolom plaintext yang dihapus 022, ciphertext
-- hanya dibuka untuk payload pengelola survei. Undangan individual tetap hanya menyimpan hash.
--
-- Baris lama tidak punya ciphertext; tautannya tampil kembali setelah token diterbitkan ulang.
ALTER TABLE public_links ADD COLUMN IF NOT EXISTS token_ciphertext TEXT;
