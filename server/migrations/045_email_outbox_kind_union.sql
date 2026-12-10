-- Branch item 57 dan product-revisions-2 sama-sama menulis ulang constraint kind email_outbox
-- menurut cabangnya masing-masing; yang terpasang terakhir menang dan menolak jenis fitur lain.
-- Migrasi ini berlaku setelah keduanya (urut nama berkas) dan menetapkan gabungan semua jenis.
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_known;
ALTER TABLE email_outbox
  ADD CONSTRAINT email_outbox_kind_known CHECK (kind IN ('generic', 'response_notification', 'invitation', 'auth', 'export_artifact', 'account_deletion', 'data_request_outcome', 'data_request_rejected'));
