-- Permintaan data mengantrekan email balasan ke pemohon: `data_request_outcome` untuk status
-- selesai dan `data_request_rejected` untuk status ditolak. Jenis tersendiri dipakai agar
-- perlakuan body (redaksi autentikasi) tidak ikut berlaku.
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_known;
ALTER TABLE email_outbox
  ADD CONSTRAINT email_outbox_kind_known CHECK (kind IN ('generic', 'response_notification', 'invitation', 'auth', 'data_request_outcome', 'data_request_rejected'));
