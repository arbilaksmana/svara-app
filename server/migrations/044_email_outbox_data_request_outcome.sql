-- Permintaan data mengantrekan email balasan ke pemohon: `data_request_outcome` untuk status
-- selesai dan `data_request_rejected` untuk status ditolak. Jenis tersendiri dipakai agar
-- perlakuan body (redaksi autentikasi) tidak ikut berlaku.
-- Constraint ini memuat gabungan semua jenis email: versi asli di branch product-revisions-2
-- hanya mengenal jenis permintaan data, sehingga gagal dipasang pada basis data yang sudah
-- memiliki baris export_artifact/account_deletion (Postgres memvalidasi baris existing) dan
-- akan menghapus izin jenis lain saat diterapkan. Otoritas akhir tetap 045_email_outbox_kind_union.
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_known;
ALTER TABLE email_outbox
  ADD CONSTRAINT email_outbox_kind_known CHECK (kind IN ('generic', 'response_notification', 'invitation', 'auth', 'export_artifact', 'account_deletion', 'data_request_outcome', 'data_request_rejected'));
