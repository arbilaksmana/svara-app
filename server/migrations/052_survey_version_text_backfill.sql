-- Berkas terpisah dari 051 agar kunci ALTER TABLE sudah dilepas sebelum baris diisi. Versi yang pernah terbit
-- menerima teks yang saat ini tampil ke responden, sehingga tampilan tidak berubah saat deploy.
UPDATE survey_versions v
   SET title = s.title, purpose = s.purpose, object_label = s.object_label, instructions = s.instructions
  FROM surveys s
 WHERE s.id = v.survey_id AND v.published_at IS NOT NULL;
