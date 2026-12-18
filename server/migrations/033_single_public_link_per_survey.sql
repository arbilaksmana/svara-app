-- Satu tautan umum aktif per survei (keputusan owner 2026-12-07).
--
-- Model lama membuat satu baris public_links per versi. Token lama yang sudah beredar tetap harus
-- membuka versi terbit terbaru, tetapi hanya satu token kanonik yang aktif dan dipertahankan lintas
-- publish. Baris aktif berlebih dari data lama dimatikan sebagai 'superseded' (bukan 'rotated') agar
-- tetap menjadi alias terarah, sesuai kompatibilitas tautan yang pernah dibagikan.
WITH ranked AS (
  SELECT pl.id,
         ROW_NUMBER() OVER (
           PARTITION BY pl.survey_id
           ORDER BY COALESCE(sv.number, 0) DESC, pl.created_at DESC, pl.id DESC
         ) AS rank
    FROM public_links pl
    LEFT JOIN survey_versions sv ON sv.id = pl.version_id
   WHERE pl.status = 'active'
)
UPDATE public_links pl
   SET status = 'closed', closed_reason = 'superseded'
  FROM ranked
 WHERE pl.id = ranked.id AND ranked.rank > 1;

CREATE UNIQUE INDEX IF NOT EXISTS ux_public_links_one_active_survey
  ON public_links (survey_id) WHERE status = 'active';
