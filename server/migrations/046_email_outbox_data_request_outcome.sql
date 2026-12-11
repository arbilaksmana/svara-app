-- Permintaan data mengantrekan email balasan ke pemohon: `data_request_outcome` untuk status
-- selesai dan `data_request_rejected` untuk status ditolak. Jenis tersendiri dipakai agar
-- perlakuan body (redaksi autentikasi) tidak ikut berlaku.
-- Constraint memuat gabungan lengkap semua jenis email, termasuk export_artifact/account_deletion
-- dari 044: Postgres memvalidasi baris existing saat ADD CONSTRAINT, sehingga daftar yang lebih
-- sempit gagal dipasang pada basis data yang sudah memiliki baris jenis tersebut.
-- Idempoten: basis data yang sudah memasang constraint yang sama lewat berkas migrasi bernama lain
-- tetap menjalankan berkas ini tanpa galat dan tanpa mengubah baris.
ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_kind_known;
ALTER TABLE email_outbox
  ADD CONSTRAINT email_outbox_kind_known CHECK (kind IN ('generic', 'response_notification', 'invitation', 'auth', 'export_artifact', 'account_deletion', 'data_request_outcome', 'data_request_rejected'));
