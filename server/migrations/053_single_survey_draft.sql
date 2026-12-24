-- Satu survei hanya boleh punya satu draf. Dua unggahan serentak pada rilis sebelumnya dapat membuat dua:
-- server menyimpan suntingan ke draf bernomor terkecil, sedangkan editor menampilkan yang terbesar.
-- Draf bernomor terkecil (yang memuat suntingan) dipertahankan. Draf lain ditutup, bukan dihapus, lalu bertukar
-- nomor dengannya sehingga draf yang dipertahankan tetap menjadi versi terakhir.
CREATE TEMP TABLE duplicate_drafts ON COMMIT DROP AS
SELECT id, survey_id, number,
       ROW_NUMBER() OVER (PARTITION BY survey_id ORDER BY number) AS position,
       FIRST_VALUE(id) OVER (PARTITION BY survey_id ORDER BY number) AS kept_id,
       LAG(number) OVER (PARTITION BY survey_id ORDER BY number) AS previous_number,
       MAX(number) OVER (PARTITION BY survey_id) AS last_number
  FROM survey_versions
 WHERE status = 'draft';
DELETE FROM duplicate_drafts d WHERE NOT EXISTS (SELECT 1 FROM duplicate_drafts o WHERE o.survey_id = d.survey_id AND o.id <> d.id);

-- Gambar yang hanya ada di draf lain ikut tampil di draf yang dipertahankan bila pertanyaannya ada di sana.
INSERT INTO survey_images (id, survey_id, version_id, owner_type, owner_key, storage_key, mime_type, size_bytes, width, height, alt_text, sha256, created_at, updated_at)
SELECT 'img_' || md5(i.id || ':' || d.kept_id), i.survey_id, d.kept_id, i.owner_type, i.owner_key, i.storage_key, i.mime_type, i.size_bytes, i.width, i.height, i.alt_text, i.sha256, i.created_at, i.updated_at
  FROM duplicate_drafts d JOIN survey_images i ON i.version_id = d.id
 WHERE d.position > 1
   AND (i.owner_type = 'survey' OR EXISTS (
     SELECT 1 FROM questions q WHERE q.version_id = d.kept_id
        AND i.owner_key = CASE i.owner_type WHEN 'question' THEN q.code ELSE q.section_key END))
 ORDER BY d.number DESC
ON CONFLICT (version_id, owner_type, owner_key) DO NOTHING;

UPDATE survey_versions v SET number = -v.number FROM duplicate_drafts d WHERE v.id = d.id;
UPDATE survey_versions v
   SET number = CASE d.position WHEN 1 THEN d.last_number ELSE d.previous_number END,
       status = CASE d.position WHEN 1 THEN v.status ELSE 'closed' END,
       closed_at = CASE d.position WHEN 1 THEN v.closed_at ELSE to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
  FROM duplicate_drafts d WHERE v.id = d.id;
UPDATE surveys s SET current_version_id = d.kept_id FROM duplicate_drafts d
 WHERE d.survey_id = s.id AND d.position = 1 AND s.current_version_id IN (SELECT id FROM duplicate_drafts);

CREATE UNIQUE INDEX ux_survey_versions_one_draft ON survey_versions(survey_id) WHERE status = 'draft';
