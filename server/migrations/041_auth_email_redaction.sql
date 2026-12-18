ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_known;
ALTER TABLE email_outbox
  ADD CONSTRAINT email_outbox_kind_known CHECK (kind IN ('generic', 'response_notification', 'invitation', 'auth'));

UPDATE email_outbox
SET kind = 'auth'
WHERE kind = 'generic'
  AND subject IN ('Verifikasi email akun Svara', 'Atur ulang kata sandi Svara');

UPDATE email_outbox
SET text_body = '[Isi email autentikasi dihapus setelah pemrosesan.]',
    html_body = '[Isi email autentikasi dihapus setelah pemrosesan.]'
WHERE kind = 'auth'
  AND status IN ('sent', 'logged', 'failed');
