-- Dokumen kebijakan privasi per organisasi (menggantikan tautan URL yang selama ini menunjuk
-- halaman platform). Isi dapat berupa teks yang ditulis admin organisasi atau berkas PDF yang
-- diunggah; berkas disimpan di disk (var/org-privacy) dan kolom ini hanya memuat metadatanya.
-- Satu bentuk aktif: mengunggah berkas mengosongkan teks, menulis teks menghapus berkas.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS privacy_text TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS privacy_file_name TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS privacy_file_mime TEXT;
