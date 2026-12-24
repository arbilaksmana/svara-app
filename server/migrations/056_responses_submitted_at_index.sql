-- R-04 (audit 2026-12-24): grafik statistik memindai seluruh `responses` karena filternya hanya
-- `submitted_at::timestamptz`. Kolom itu teks ISO dan cast-nya STABLE (tergantung TimeZone sesi), sehingga
-- tidak bisa dijadikan indeks ekspresi. Teks ISO berurutan sama dengan waktunya bila dibandingkan per byte,
-- jadi indeks memakai COLLATE "C" dan kueri di server/stats-chart.ts menyaring rentang tanggal lewat teks lebih
-- dulu, lalu memeriksa batas WIB yang persis dengan timestamptz.
-- survey_id ikut agar grafik per organisasi tetap cukup membaca indeks.
CREATE INDEX IF NOT EXISTS ix_responses_submitted_at ON responses (submitted_at COLLATE "C", survey_id);
