-- Teks yang dilihat responden dibekukan per versi saat terbit. `surveys` tetap menyimpan teks yang sedang
-- disunting pembuat. NULL berarti teks versi belum dibekukan, yaitu draf atau versi yang diterbitkan aplikasi
-- rilis sebelumnya; pembaca memakai teks `surveys` untuk baris itu.
ALTER TABLE survey_versions
  ADD COLUMN title TEXT,
  ADD COLUMN purpose TEXT,
  ADD COLUMN object_label TEXT,
  ADD COLUMN instructions TEXT;
