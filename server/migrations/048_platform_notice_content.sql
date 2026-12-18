-- 048: Konten notice platform final menggantikan teks templat awal.
-- Hanya kolom yang masih memuat penanda templat yang diganti; kolom yang sudah
-- ditinjau/disesuaikan pengelola tidak pernah ditimpa. Berlaku untuk notice platform
-- maupun salinannya di organisasi (yang dibuat sebelum peninjauan).

UPDATE platform_notices SET purpose = 'Tanggapan Anda dikumpulkan untuk tujuan yang dijelaskan pembuat survei pada pengantar survei ini. Platform mengolahnya menjadi ringkasan hasil bagi pembuat survei.'
  WHERE purpose LIKE '[Templat awal%';
UPDATE platform_notices SET data_categories = 'Nama, alamat email, jawaban survei, waktu pengiriman, dan catatan persetujuan Anda. Bila pembuat survei mengaktifkannya, juga jenis kelamin dan usia. Bila survei mewajibkannya, juga bukti pendukung persetujuan yang Anda unggah.'
  WHERE data_categories LIKE '[Templat awal%';
UPDATE platform_notices SET module15_usage = 'Bila pemilik survei menghubungkan sistem lain, ringkasan hasil dan jawaban yang diizinkannya dapat dibaca sistem tersebut melalui API dengan token akses terbatas.'
  WHERE module15_usage LIKE '[Templat awal%';
UPDATE platform_notices SET retention_text = 'Tanggapan disimpan selama diperlukan untuk tujuan survei. Bila pengelola menetapkan masa retensi, tanggapan dan berkas bukti persetujuan dihapus otomatis setelah masa itu berakhir.'
  WHERE retention_text LIKE '[Templat awal%';
UPDATE platform_notices SET recipients = 'Pembuat survei dan petugas berizin pada survei ini. Pengelola platform mengakses data hanya untuk operasional, keamanan, dan kewajiban hukum.'
  WHERE recipients LIKE '[Templat awal%';
UPDATE platform_notices SET contact = 'Ajukan pertanyaan atau permintaan data Anda melalui formulir permintaan data pada halaman kebijakan privasi. Setiap permintaan mendapat kode pelacakan untuk memantau tindak lanjutnya.'
  WHERE contact LIKE '[Templat awal%';
UPDATE platform_notices SET rights = 'Anda berhak mengakses, memperbaiki, menarik persetujuan, dan meminta penghapusan data Anda melalui kanal permintaan data. Menarik persetujuan tidak membatalkan pemrosesan yang sudah berlangsung sebelumnya.'
  WHERE rights LIKE '[Templat awal%';
UPDATE platform_notices SET child_data_text = 'Bila Anda berusia di bawah 18 tahun, persetujuan diisi oleh orang tua atau wali Anda, atau sesuai pengaturan organisasi yang menerbitkan survei ini.'
  WHERE child_data_text LIKE '[Templat awal%';
UPDATE platform_notices SET cross_border_text = 'Data Anda disimpan pada infrastruktur komputasi awan yang dapat berada di luar Indonesia. Data tidak dialihkan kepada pihak lain di luar penerima yang disebutkan di atas.'
  WHERE cross_border_text LIKE '[Templat awal%';

UPDATE organization_notices SET purpose = 'Tanggapan Anda dikumpulkan untuk tujuan yang dijelaskan pembuat survei pada pengantar survei ini. Platform mengolahnya menjadi ringkasan hasil bagi pembuat survei.'
  WHERE purpose LIKE '[Templat awal%';
UPDATE organization_notices SET data_categories = 'Nama, alamat email, jawaban survei, waktu pengiriman, dan catatan persetujuan Anda. Bila pembuat survei mengaktifkannya, juga jenis kelamin dan usia. Bila survei mewajibkannya, juga bukti pendukung persetujuan yang Anda unggah.'
  WHERE data_categories LIKE '[Templat awal%';
UPDATE organization_notices SET module15_usage = 'Bila pemilik survei menghubungkan sistem lain, ringkasan hasil dan jawaban yang diizinkannya dapat dibaca sistem tersebut melalui API dengan token akses terbatas.'
  WHERE module15_usage LIKE '[Templat awal%';
UPDATE organization_notices SET retention_text = 'Tanggapan disimpan selama diperlukan untuk tujuan survei. Bila pengelola menetapkan masa retensi, tanggapan dan berkas bukti persetujuan dihapus otomatis setelah masa itu berakhir.'
  WHERE retention_text LIKE '[Templat awal%';
UPDATE organization_notices SET recipients = 'Pembuat survei dan petugas berizin pada survei ini. Pengelola platform mengakses data hanya untuk operasional, keamanan, dan kewajiban hukum.'
  WHERE recipients LIKE '[Templat awal%';
UPDATE organization_notices SET contact = 'Ajukan pertanyaan atau permintaan data Anda melalui formulir permintaan data pada halaman kebijakan privasi. Setiap permintaan mendapat kode pelacakan untuk memantau tindak lanjutnya.'
  WHERE contact LIKE '[Templat awal%';
UPDATE organization_notices SET rights = 'Anda berhak mengakses, memperbaiki, menarik persetujuan, dan meminta penghapusan data Anda melalui kanal permintaan data. Menarik persetujuan tidak membatalkan pemrosesan yang sudah berlangsung sebelumnya.'
  WHERE rights LIKE '[Templat awal%';
UPDATE organization_notices SET child_data_text = 'Bila Anda berusia di bawah 18 tahun, persetujuan diisi oleh orang tua atau wali Anda, atau sesuai pengaturan organisasi yang menerbitkan survei ini.'
  WHERE child_data_text LIKE '[Templat awal%';
UPDATE organization_notices SET cross_border_text = 'Data Anda disimpan pada infrastruktur komputasi awan yang dapat berada di luar Indonesia. Data tidak dialihkan kepada pihak lain di luar penerima yang disebutkan di atas.'
  WHERE cross_border_text LIKE '[Templat awal%';
