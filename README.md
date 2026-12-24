# Svara

Aplikasi survei berbasis versi. Creator menyusun instrumen, menerbitkan tautan per versi, mengumpulkan jawaban dengan persetujuan, lalu membaca hasil agregat dan mengekspor data sesuai izin tiap akun.

Repo ini memuat kode lengkap yang bisa dijalankan sendiri: UI Next.js, API Express, skema PostgreSQL, data demo sintetis, dan skrip verifikasi. Seluruh basis data bersifat sintetis. Tidak ada peserta nyata, pekerjaan lapangan, atau klaim kepatuhan hukum, jadi proyek ini bukan produk siap pakai.

**Daftar isi**

- [Fitur](#fitur)
- [Teknologi](#teknologi)
- [Mulai cepat](#mulai-cepat)
- [Alur pemakaian](#alur-pemakaian)
- [Arsitektur](#arsitektur)
- [Rute](#rute)
- [Keamanan dan privasi](#keamanan-dan-privasi)
- [Organisasi dan lingkup](#organisasi-dan-lingkup)
- [Konfigurasi](#konfigurasi)
- [Basis data dan migrasi](#basis-data-dan-migrasi)
- [Menjalankan](#menjalankan)
- [Pengujian](#pengujian)
- [Deployment](#deployment)
- [Akun dan tautan demo](#akun-dan-tautan-demo)
- [Skrip demo](#skrip-demo)
- [Dokumentasi](#dokumentasi)
- [Batasan](#batasan-yang-disengaja)
- [Lisensi](#lisensi)

## Fitur

| Area | Isi |
| --- | --- |
| Instrumen | Editor pertanyaan Likert, pilihan tunggal, dan isian singkat; kode item unik; validasi sebelum simpan dan sebelum terbit |
| Versi | Hanya versi terbit terbaru yang menerima kiriman. Tautan umum yang ditutup karena versi baru terbit atau karena survei ditutup membuka versi terbit terbaru pada survei yang sama. Tautan survei yang pernah diarsipkan, tautan yang dicabut atau kedaluwarsa, dan tautan yang ditutup sebelum migrasi 014 tanpa alasan tercatat (`closed_reason` kosong) tetap ditutup. Undangan yang belum terpakai mati saat survei diarsipkan dan tidak hidup lagi setelah survei diterbitkan ulang; pengelola bisa menerbitkannya ulang di Bagikan. Undangan pada survei yang ditutup tanpa diarsipkan membuka versi terbit terbaru setelah survei diterbitkan lagi |
| Distribusi | Tautan umum dan undangan individual berkode, dengan status, masa berlaku, dan pencabutan |
| Pengumpulan | Persetujuan tercatat di server, kiriman idempoten, bukti terima yang dapat dibuka kembali |
| Hasil | Agregat per versi, ekspor CSV, dan codebook per versi |
| Organisasi | Dua lingkup survei (individual dan organisasi), profil kebijakan per organisasi, anggota dan suspend, undangan creator, audit organisasi |
| Akses | Sesi cookie HttpOnly, guard peran di server, izin baca/ekspor/teks bebas per akun dan survei, audit log append-only dengan `account_id` dan `organization_id` |
| UI | Tata letak responsif dari lebar ponsel, navigasi keyboard, dialog konfirmasi native, pesan galat terhubung ke field |

## Teknologi

- Next.js 16 (App Router, React 19) untuk UI dan middleware CSP.
- Express 5 untuk API, aturan akses, dan audit.
- PostgreSQL 17 dengan migrasi SQL versioned, diakses lewat `pg` Pool.
- Tailwind CSS 4, TypeScript, pnpm.
- Docker Compose untuk basis data lokal dan deployment `web` / `api` / `db`.

## Mulai cepat

Prasyarat: Node.js 24 atau lebih baru, pnpm 11.5.2 (dikunci di `packageManager`, bisa lewat `corepack enable`), PostgreSQL 16/17, dan Docker Desktop untuk basis data lokal.

```bash
pnpm install --frozen-lockfile
cp .env.example .env          # ganti SEED_PASSWORD; sesuaikan DATABASE_URL dan POSTGRES_PORT bila perlu
docker compose up -d db
SEED_DEMO=1 pnpm db:reset
pnpm dev
```

`pnpm db:*` dan `pnpm dev` sama-sama membaca `.env`. Nilai yang diekspor di shell tetap menang,
dan `TEST_DATABASE_URL` selalu menang atas keduanya sehingga `pnpm test` tidak pernah menyentuh
basis data dev.

PowerShell:

```powershell
$env:DATABASE_URL='postgres://svara:svara_dev_password@127.0.0.1:5432/svara'
$env:SEED_DEMO='1'
$env:SEED_PASSWORD='sandi-pilihan-anda'
pnpm db:reset
pnpm dev
```

`pnpm dev` menjalankan dua layanan sekaligus (API `:3001` dan Web `:3000`) lewat `scripts/dev.mjs`. Sebelum mulai script memeriksa `DATABASE_URL`, koneksi PostgreSQL di `127.0.0.1:5432`, dan port kosong, lalu berhenti dengan pesan jelas kalau salah satunya gagal. Ini mencegah galat `ECONNREFUSED 127.0.0.1:3001` di halaman masuk saat API tidak ikut hidup. Ctrl+C mematikan keduanya, termasuk proses anak di Windows.

Buka `http://127.0.0.1:3000` dan masuk sebagai `creator.a@svara.local` dengan sandi yang Anda isi di `SEED_PASSWORD`. Daftar survei berisi tiga contoh milik akun itu. Buka salah satunya untuk melihat editor, publikasi, tautan responden, dan hasil.

Tanpa `SEED_DEMO=1` basis data tetap kosong dan admin pertama dibuat lewat `pnpm admin:bootstrap`.

## Alur pemakaian

1. Creator menyusun draf instrumen: judul, tujuan, petunjuk, pertanyaan, opsi, dan kode item.
2. Draf diterbitkan menjadi versi tetap. Tautan umum versi sebelumnya membuka versi terbit terbaru, kecuali tautan survei yang pernah diarsipkan, tautan yang dicabut atau kedaluwarsa, dan tautan yang ditutup sebelum migrasi 014 tanpa alasan; undangan individual yang masih aktif membuka versi terbit terbaru, walau di Bagikan undangan dari versi sebelumnya tampil **Ditutup**. Mengarsipkan survei mematikan undangan yang belum terpakai untuk seterusnya (`revoked_reason` = `survey_archived`).
3. Responden membuka tautan, membaca pemberitahuan, memberi persetujuan, mengisi, lalu menerima bukti kirim.
4. Creator membaca hasil agregat per versi. Teks bebas, jawaban individual, dan ekspor memerlukan izin terpisah. `GET /surveys/:id/summary`, `/responses`, dan `/export` tanpa `?version` memakai versi terbit; setelah survei ditutup atau diarsipkan, versi terakhir yang pernah terbit (draf yang ikut ditutup arsip tidak dipilih). `409 no_published_version` hanya bila survei belum pernah terbit.
5. Publikasi menutup versi terbit sebelumnya. Jika tidak ada versi terbit, tautan umum tidak menerima kiriman baru.

Creator juga dapat memilih **Impor instrumen** untuk membaca DOCX, PDF berisi teks, XLSX, ODS, CSV UTF-8, ODT, PPTX, RTF, HTML, atau Markdown. Batas unggahan 5 MB. Svara tidak membaca foto atau PDF hasil pindai; unggah dokumen Word atau PDF aslinya. Untuk `.doc`, `.xls`, atau `.ppt`, simpan ulang sebagai `.docx`, `.xlsx`, atau `.pptx`.

Gunakan **Unduh template Excel Svara** jika bagian, tipe, pilihan, skor, dan status wajib harus masuk sesuai isian. Ganti contoh di lembar **Instrumen** tanpa mengubah kepala kolom. Lembar **Petunjuk** menjelaskan aturan pengisian. Pada dokumen lain, periksa hasilnya: rumus memakai nilai terakhir yang tersimpan, lembar tersembunyi dilewati, dan format jawaban tidak selalu bisa dikenali.

## Arsitektur

```text
Browser
  |
  v
Next.js :3000  --rewrite /api/:path*-->  Express :3001  -->  PostgreSQL 17
rute UI, metadata,                       sesi, izin,         satu-satunya
middleware CSP nonce                     audit, migrasi      sumber data
```

Next.js merender UI di server dan memanggil API lewat rewrite `/api/:path*`. Express memegang seluruh aturan akses, transaksi, dan audit. PostgreSQL adalah satu-satunya sumber data runtime.

### Peta kode

```text
server/          Express: rute API, migrasi SQL, seed, skrip demo, uji
src/app/         Rute Next.js, layout, metadata
src/proxy.ts     Middleware: CSP nonce dan header keamanan
src/screens/     Layar per area: creator, responden, admin
src/components/  Shell, navigasi, dialog, toast, primitif UI
src/lib/         Klien API, store bootstrap, guard navigasi, util
docs/            Bukti uji demo
scripts/         Smoke test web
```

- `server/db.ts` menyediakan `all/get/run/withTx` async. Transaksi memakai satu client lewat `AsyncLocalStorage`, jadi query di dalam `withTx` ikut rollback saat error.
- `server/migrations/` berisi skema 30 tabel (migrasi `001`–`022`, di luar `schema_migrations`) dengan foreign key, unique constraint, dan indeks; `schema_migrations` mencatat versi dan checksum. `server/test/migrations.test.ts` memeriksa jumlah tabel itu.
- `src/lib/server/guards.ts` membaca cookie sesi lalu memanggil `/api/v1/auth/me` (hanya sesi, tanpa bootstrap penuh) untuk guard peran di server component.
- `src/components/CreatorBootGate.tsx` menahan layar creator sampai bootstrap selesai, sehingga tidak merender data kosong.
- `src/lib/navigation-guard.tsx` memblokir navigasi saat draf belum tersimpan (`window.confirm` untuk tautan, `beforeunload` untuk reload/tab).
- `src/components/ui.tsx` memuat primitif bersama: `Field` dengan `aria-invalid`/`aria-describedby`, `ActionLink` dengan `disabledReason`, `ConfirmDialog` berbasis `<dialog>` native, dan `Toast` dengan `role="alert"` untuk galat.

## Rute

`/`, `/auth/login`, `/auth/register`, `/privacy`, `/terms`, `/creator`, `/creator/surveys/[id]/{edit,preview,publish,share,results,settings,history}`, `/s` (kode undangan), `/s/[token]`, `/s/[token]/form`, `/s/[token]/review`, `/s/[token]/receipt`, `/admin`, `/admin/{accounts,platform,audit,integration,requests,org}`, dan 404 untuk path lain.

`/s` dan `/s/[token]/*` publik tanpa guard. `/creator` menolak `super_admin`, `/admin` hanya untuk `super_admin`, dan `/admin/org` hanya untuk `org_admin` yang terikat organisasi. Setiap route `/creator/surveys/[id]/*` memeriksa kepemilikan dan merender "Survei tidak ditemukan" untuk survei milik akun lain.

## Keamanan dan privasi

- Sesi cookie HttpOnly dengan TTL, hash kata sandi `scrypt` async (threadpool libuv, tidak memblokir event loop), dan header `X-Svara-Client` untuk mutasi. Cookie dengan percent-encoding rusak diabaikan seperti tidak ada sesi, bukan `500`.
- Menangguhkan akun lewat `PATCH /admin/accounts/:id` atau `PATCH /org/members/:id` menghapus semua sesinya di transaksi yang sama. Mengaktifkan kembali tidak menghidupkan cookie lama; pemilik akun harus masuk ulang.
- Semua respons `/api` membawa `Cache-Control: no-store` dari satu middleware di `server/app.ts`, termasuk penolakan dan `404`, agar data sesi tidak tersimpan di cache browser atau proxy.
- Login menolak email yang formatnya tidak valid atau lebih dari 254 karakter dan kata sandi lebih dari 256 karakter dengan `422 validation_error` generik, sebelum rate limit, query akun, hashing, dan audit. Audit login gagal hanya menyimpan email ternormalisasi yang lolos batas itu.
- Login dibatasi dua lapis per 15 menit: 8 percobaan per alamat klien + email, dan pengaman kasar 200 kredensial salah per alamat klien. Batas 8 per alamat + email inilah yang menahan brute-force satu akun, sehingga akun lain dari alamat yang sama (NAT/kantor, atau rewrite Next tanpa ingress) tetap bisa masuk; batas 200 hanya menahan banjir lintas akun dari satu alamat. Kedua kuota dipotong sebelum verifikasi (permintaan paralel ikut terhitung) lalu dikembalikan bila login berhasil, ditolak batas per email, atau gagal karena galat server. Setelah kuota habis, login dari alamat itu atau untuk akun itu, termasuk dengan sandi benar, mendapat `429 rate_limited` dengan pesan yang sama seperti batas per email, tanpa query akun, hashing, maupun audit (lihat [Header proxy dan `TRUST_PROXY`](#header-proxy-dan-trust_proxy)).
- Body JSON lebih dari 512 KB ditolak `413 payload_too_large` dan JSON rusak `400 invalid_json` sebelum route berjalan; galat body 4xx lain dari body-parser memakai status aslinya dengan `invalid_body`. Log hanya mencatat satu baris peringatan berisi status dan jenis galat, tanpa stack dan tanpa path. Satu-satunya pengecualian adalah `POST /public/surveys/:token/consent` yang memakai batas 8 MB agar base64 bukti wali maksimal 5 MB dapat diterima; route lain tetap 512 KB.
- Berkas gambar instrumen dialirkan dari object storage tanpa menampung seluruh isi di memori API. Unduhan dibatasi per 10 menit: 3000 kali per alamat klien + token tautan untuk endpoint publik dan 300 kali per akun untuk endpoint pengelola; permintaan berikutnya mendapat `429 rate_limited` dengan pesan standar.
- Batas jalur responden (`PUBLIC_LIMITS` di `server/routes/public.ts`) dirancang agar beberapa kelas berisi 60 orang bisa mengisi bersamaan dari satu alamat internet:

  | Yang dibatasi | Batas |
  | --- | --- |
  | Persetujuan, per alamat + tautan umum | 200 per menit |
  | Persetujuan, per alamat + undangan khusus | 30 per menit |
  | Persetujuan dengan berkas bukti, per alamat + tautan | 120 per 10 menit |
  | Kiriman jawaban, per alamat | 600 per 10 menit |
  | Kiriman jawaban, per persetujuan | 20 per 10 menit |
  | Kode undangan yang salah, per alamat | 40 per 10 menit |
  | `/public/policy` dan `/public/org-privacy/:orgId`, masing-masing per alamat | 300 per menit |
  | Berkas kebijakan organisasi, per alamat | 120 per menit |

  Kiriman yang ditolak karena survei baru diperbarui, dan kode undangan yang benar, tidak memotong jatah alamat.
- Persetujuan wajib tercatat di server sebelum metadata formulir atau pengiriman diproses. `notice_version` diambil dari sumber kebijakan survei: `organizations` untuk survei berlingkup organisasi, `platform_profile` untuk survei individual.
- Persetujuan responden hanya berlaku pada versi, tautan atau undangan, dan sesi browser saat persetujuan dicatat. Klien API perlu meneruskan cookie HttpOnly `svara_respondent` dari penerbitan persetujuan ke permintaan formulir dan kiriman.
- Persetujuan mengizinkan satu respons final dalam 24 jam. Retry identik dari sesi yang sama tetap mengembalikan bukti yang sama. Jika persetujuan lama belum dipakai saat migrasi `012`, responden harus mencatat persetujuan baru; migrasi tidak mengubah bukti kiriman lama.
- Tab bersama: masuk langsung ke `/s/:token/form` atau `/s/:token/review` saat masih ada persetujuan/draf token itu menampilkan pilihan **Lanjutkan isian** atau **Mulai sebagai responden baru** (`attemptGateNeeded` di `src/lib/draft.ts`). Pilihan responden baru membuang persetujuan, draf, kunci kirim, dan bukti pengiriman token itu; bukti respons final yang baru tetap disimpan setelah pembersihan.
- Izin baca individual, ekspor, dan teks bebas terpisah per akun dan survei. Ekspor tanpa izin ditolak `403` dan dicatat.
- Permintaan data dari formulir publik di `/privacy` tercatat `pending`. `PATCH /admin/data-requests/:id` menolak status `handled` tanpa `response_channel` (`422 response_evidence_required`); kanal balasan, `responded_by`, dan `responded_at` menjadi jejak bahwa pemohon sudah dibalas. Di `/admin/requests`, status **Selesai** meminta kanal balasan sebelum disimpan, dan kanal yang sudah tersimpan tetap terpilih saat baris dibuka lagi.
- Satu-satunya peran akun adalah `super_admin`, `org_admin`, dan `creator`. Responden tidak memakai akun; peran `authorized_officer` sudah tidak ada dan ditolak `422` oleh `PATCH /admin/accounts/:id`.
- Lingkup `/org/*` selalu diambil dari sesi (`accounts.organization_id`), tidak pernah dari body atau query; akun tanpa organisasi ditolak `403`.
- Setiap baris audit mencatat `account_id` pelaku dan `organization_id` dari sesi, sehingga baca jawaban individual, ekspor CSV, dan ekspor kodebook dapat ditelusuri per organisasi. `super_admin` tanpa organisasi menulis `organization_id` NULL.
- Audit `Buat undangan`/`Cabut undangan` mencatat `<survey_id> · <invitation_id>`, bukan kode `UND-...`, karena kode dapat ditukar menjadi token lewat `POST /public/invitations/resolve`. Baris audit lama yang masih memuat kode undangan (`UND-...`/`ORG-...`) disamarkan menjadi `UND-***`/`ORG-***` saat dibaca lewat `/admin/audit`, `/org/audit`, dan bootstrap; isi tabel `audit_logs` tidak diubah.
- Kode undangan survei (`UND-`) dan organisasi (`ORG-`) memuat 12 simbol acak (60 bit) dari `0-9A-Z` tanpa I, L, O, U, ditulis `UND-XXXX-XXXX-XXXX`. Awalan, tanda hubung, dan huruf besar boleh tidak diketik, dan O/I/L dibaca 0/1/1. Kode lama (`UND-` + 8 heksadesimal, `ORG-` + 12 karakter) tetap berlaku. Kode yang bentrok dibuat ulang otomatis (`server/invitation-codes.ts`).
- `POST /invitations/:id/reissue` mempertahankan email penerima dan batas waktunya; bila batas itu sudah lewat, `expires_at` baru wajib dikirim (`422`). Email tidak dikirim ulang.
- `expires_at` undangan individual harus `YYYY-MM-DD` (berlaku sampai 23.59.59 WIB hari itu) atau tanggal-waktu ISO-8601 berzona (`Z`/`±hh:mm`) di masa depan; nilai lain, termasuk tanggal yang tidak ada seperti `2026-02-30`, ditolak `422 validation_error`. Nilai tersimpan yang tidak dapat diurai diperlakukan kedaluwarsa oleh endpoint publik.
- Undangan individual yang sudah dipakai tidak dapat dicabut (`409 invitation_used`) dan tetap berstatus `used`, sama dengan kode undangan organisasi; pencabutan ulang undangan yang sudah dicabut tetap `200`.
- Pemulihan bukti memerlukan kunci idempotensi dan sesi responden yang mengonsumsi persetujuan. Setelah memuat ulang halaman tinjau, sesi itu dapat mengirim ulang jawaban identik dengan kunci yang sama tanpa membuat respons baru; formulir pengisian tetap terkunci.
- Rate limit login dan pengiriman, audit log append-only, CSP nonce tanpa `unsafe-inline` pada `script-src`, serta `X-Frame-Options`, `Referrer-Policy`, dan `Permissions-Policy`.
- Hapus pertanyaan, tutup versi, arsipkan survei, dan cabut undangan meminta konfirmasi eksplisit.
- **Token tautan dan undangan hanya disimpan sebagai hash** (SEC-09/SEC-10/BR-10, migrasi `022_drop_plaintext_link_tokens.sql`). `public_links.token_hash` dan `invitations.token_hash` adalah satu-satunya pembanding; path `/s/:token` hanya menerima bentuk kredensial yang pernah diterbitkan (tautan `pl_` + 16 karakter base64url, undangan 24 karakter), dan bentuk lain ditolak `404` tanpa query. ID undangan `inv_…` hanya referensi internal untuk UI pengelola, audit, dan API integrasi; membuka `/s/inv_…` mendapat respons `404 token_not_found` yang sama dengan token tak dikenal, tanpa membedakan ID yang ada. Token keluar sekali pada respons penerbitan: `POST /surveys/:id/invitations` dan `POST /surveys/:id/publish` (tautan umum baru). Tautan umum dapat dicetak ulang lewat `POST /surveys/:id/public-link/token`, yang menerbitkan token baru dan mematikan yang lama. Bootstrap tidak lagi memuat token undangan/tautan umum. `POST /public/invitations/resolve` menukar kode menjadi `url` formulir bertoken panjang dari ciphertext tersimpan; undangan lama tanpa ciphertext tidak dijatuhkan ke jalur ID dan harus diterbitkan ulang. Kode undangan 32 bit (`UND-` + 8 heksadesimal) agar tidak dapat ditebak dalam hitungan jam; batas percobaan resolver tetap 20 per 10 menit per alamat, dan pertukaran kode yang berhasil diaudit tanpa menyalin token.
- `GET /public/policy` membaca kontak dan halaman kebijakan dari `organizations` dan `platform_profile` (`data.sources`), bukan tabel `profiles`/`notices` legacy; `synthetic_placeholder` hanya `true` bila tidak satu pun organisasi mengisi `data_request_contact` (BF-10).

## Organisasi dan lingkup

Tenancy bersandar pada dua tabel kebijakan dan dua kolom kepemilikan:

- `organizations` berisi satu baris per organisasi pelanggan: `name`, `organization_type`, `policy_url`, `terms_url`, `retention_days`, `data_request_contact`, `cross_border_transfer`, dan `notice_version` (`server/migrations/005_organizations.sql`, `server/migrations/024_survey_consent_requirement.sql`). `organizations.consent_mode` dibuang lewat migrasi 024; kolom warisan `organizations.respondent_age_category` dan kolom warisan di `profiles` (`respondent_age_category`, `consent_mode`) dibuang lewat `server/migrations/025_drop_profile_legacy_consent_columns.sql`.
- `platform_profile` hanya boleh berisi satu baris ber-`id='platform'` (`CHECK (id = 'platform')`) dan tidak memiliki `respondent_age_category` maupun `consent_mode` (`server/migrations/005_organizations.sql`).
- `accounts.organization_id` dan `surveys.organization_id` menautkan akun dan survei ke organisasi; keduanya dapat NULL (`server/migrations/005_organizations.sql`).

### Lingkup survei saat dibuat

`POST /surveys` (`server/routes/surveys.ts`) menerima `owner_scope`: `individual` atau `organization`; nilai lain, termasuk string kosong, ditolak `422`, dan tanpa `owner_scope` berarti `individual`. Hanya `creator` yang boleh membuat survei; peran lain ditolak `403 forbidden_role`.

- `individual` menyimpan `surveys.organization_id = NULL`; survei menjadi milik pembuatnya.
- `organization` menyalin `accounts.organization_id` akun pembuat ke survei; akun tanpa organisasi ditolak `403 forbidden_scope`.
- `surveys.profile_id` tetap wajib dan masih merujuk baris `profiles` sintetis. Kebijakan yang dipakai survei dibaca dari `organization_id`, bukan dari `profile_id`.

Di UI, `/creator` menampilkan kontrol "Lingkup" di samping tombol "Buat draf baru" hanya bila akun terikat organisasi, dan nilai awalnya `organization`; akun tanpa organisasi tidak melihat kontrol itu dan selalu membuat survei individu. Pilihan itu dikirim sebagai `owner_scope`, dan baris survei menampilkan "Lingkup organisasi" atau "Lingkup individu" (`CreatorListPage` di `src/screens/CreatorCore.tsx`, `createSurvey` di `src/lib/api.ts`).

Apa artinya untuk visibilitas (`canManageSurvey` dan `accessibleSurveys` di `server/http.ts`):

| Akun | Daftar survei | Mengelola |
| --- | --- | --- |
| `super_admin` | Semua survei | Tidak ada (lihat catatan) |
| `org_admin` | Survei dengan `organization_id` organisasinya | Survei organisasinya saja; survei `organization_id` NULL tidak pernah jatuh ke `org_admin` |
| `creator` | Survei miliknya dan survei yang diberi grant ke akun itu | Survei miliknya saja; grant tidak memberi hak kelola |
| Selain itu | Survei yang diberi grant | Tidak ada, hanya grant |

Mengelola berarti pemilik (`owner_id`) yang masih anggota organisasi survei, atau `org_admin` dari organisasi survei; akun tanpa organisasi tidak dapat mengelola lewat jalur `org_admin` (`canManageSurvey`). Pemilik survei organisasi yang keluar dari organisasi itu kehilangan hak kelola pada permintaan berikutnya tanpa perubahan baris survei (BR-11); `org_admin` organisasi tersebut tetap mengelola. Creator rekan satu organisasi tidak otomatis melihat atau mengelola survei rekan tersebut; jalurnya tetap grant per survei.

**SEC-16: ambang k-anonim ringkasan.** `GET /surveys/:id/summary` menahan total dan butir per pertanyaan (termasuk `free_text_count`) selama versi tersebut belum menerima 5 respons (`SUMMARY_MIN_RESPONSES` di `server/summary.ts`): `total` menjadi `null`, `items` kosong, dan `fewer_than: 5` menjelaskan jumlah yang ditahan. Ambang berlaku untuk semua peran yang boleh membaca ringkasan. Parameter kelompok kecil yang lebih rinci tetap terbuka (PRD §9.5).

**BR-04:** `super_admin` melihat seluruh survei lewat `GET /surveys` dan metrik operasional, tetapi `canManageSurvey` tidak memberinya hak kelola: penyimpanan, publikasi, undangan, pengaturan, maupun ekspor memerlukan grant. Pemberian grant kepada akun `super_admin` ditolak `422 self_grant_forbidden` (SEC-15), jadi super admin tidak dapat menambah izin baca jawaban untuk dirinya sendiri lewat API.

`GET /surveys` dan bootstrap memakai daftar yang sama, terurut `updated_at DESC, id`, tanpa baris duplikat bila pemilik juga memiliki grant. Grant yang lewat `expires_at` tidak ikut menyumbang survei.

**BR-06: grant bertujuan, berpemberi, dan bermasa berlaku.** `PUT /admin/grants/:accountId` dan `PUT /admin/grants` mewajibkan `purpose` (3–300 karakter) pada setiap grant, dan menerima `expires_at` ISO-8601 berzona waktu yang disimpan dalam UTC (`null` = tanpa batas; waktu di masa lalu ditolak `422` — grant dicabut dengan menghapusnya). `granted_by` diisi server dari akun super admin pemanggil, tidak dapat dipalsukan lewat payload. Grant kedaluwarsa tetap tersimpan beserta riwayatnya, tetapi `grantFor`/`accessibleSurveys` mengabaikannya, jadi izin baca, ekspor, dan daftar survei menyusut otomatis tanpa menghapus baris. Kolom ditambahkan migrasi `021_access_grant_provenance.sql` (nullable, aman untuk grant lama); detail grant untuk setiap perubahan tercatat di `audit_logs.metadata.grants` (SEC-14). Data distribusi di bootstrap (`invitations`, `publicLinks`, `assignments`) tetap terbatas pada survei yang dapat dikelola, bukan seluruh survei yang terlihat.

Daftar creator memberi label "Diberikan akses" pada survei bukan miliknya. Baris tersebut hanya menawarkan "Lihat hasil"; navigasi surveinya hanya "Hasil", tanpa Editor, Pratinjau, Publikasi, Bagikan, Pengaturan, atau Riwayat. Hak baca hasil dan ekspor tetap diperiksa API sesuai grant dan pengaturan survei.

### Perubahan pertanyaan setelah ada jawaban

`PUT /surveys/:id` mengganti seluruh isi draf, jadi `title`, `purpose`, `object_label`, `instructions`, dan `questions` wajib dikirim (boleh kosong). Kiriman tanpa salah satunya ditolak `422 incomplete_survey` tanpa mengubah apa pun. Endpoint ini mengembalikan `data.instrumentChange: { changed, affectedResponses }`. Instrumen dibandingkan dengan versi terakhir yang pernah terbit (termasuk yang sudah ditutup), atau draf yang ada bila belum pernah terbit. Jumlah, kode, tipe, teks, wajib/tidak, serta label dan nilai opsi termasuk instrumen; urutan pertanyaan/opsi dan metadata survei (`title`, `purpose`, `object_label`, `instructions`) tidak termasuk.

`affectedResponses` menghitung submission pada versi yang pernah terbit dengan instrumen berbeda dari pertanyaan yang dikirim, hanya ketika `changed` bernilai `true`. Versi historis yang instrumennya identik tidak dihitung. Jawaban dan versi terbit tidak dipindahkan, dihapus, atau ditulis ulang. Simpan ulang pertanyaan identik tidak membuat draf baru dan tidak mengganti ID pertanyaan; perubahan urutan tetap disimpan sebagai draf tanpa sinyal perubahan instrumen.

Editor memeriksa dampak lebih dahulu dengan `PUT /surveys/:id?preview=true`, yang tidak menyimpan metadata, pertanyaan, draf, atau audit penyimpanan. Jika jumlah terdampak lebih dari nol, dialog menyebut jumlah jawaban dan ketidaksebandingan jawaban lama dengan versi baru. **Batal** mempertahankan edit lokal tanpa menyimpan; **Tetap simpan draf** menyimpan lewat `PUT` biasa. Perubahan tanpa jawaban tidak memerlukan konfirmasi. Pemeriksaan dan penyimpanan merupakan dua permintaan; jumlah dapat bertambah bila ada submission di antaranya, dan respons penyimpanan menghitung ulang dampaknya.

### Bukti persetujuan per survei

Kebutuhan bukti persetujuan milik survei (`surveys.consent_required`): `tidak` (default, persetujuan diri cukup) atau `wajib_upload` (persetujuan harus disertai bukti pendukung). Hanya survei organisasi yang boleh `wajib_upload`; `POST /surveys` dan `PUT /surveys/:id/settings` menolak `422 consent_required_personal` untuk survei personal. Pilihan ini ada di layar pengaturan survei creator, dan `GET /surveys/:id/settings` mengembalikan `consentRequired`. Profil organisasi tidak lagi menyimpan mode persetujuan (migrasi 024 membuang `organizations.consent_mode`).

Survei `wajib_upload` meminta responden mengunggah berkas bukti pada pengantar. `POST /public/surveys/:token/consent` menerima `guardian_evidence_file` (base64) hanya untuk survei itu, dengan batas 5 MB dan jenis JPG, PNG, WebP, atau PDF; survei `tidak` menolak berkas dengan `422 invalid_evidence`, dan survei `wajib_upload` tanpa bukti ditolak `422 guardian_evidence_required` ("Untuk survei ini, persetujuan perlu disertai bukti pendukung."). Panjang base64 diperiksa sebelum dekode dan isi berkas dicocokkan dengan penanda berkasnya, bukan hanya nama atau MIME kiriman. Validasi gagal menghasilkan `422 invalid_evidence` tanpa satu berkas pun ditulis.

PDF kebijakan privasi organisasi disimpan berversi lewat adapter penyimpanan — driver `local` menulis ke `ORG_PRIVACY_DIR` (default `./var/org-privacy`, volume Compose `svara_org_privacy`) dengan nama `<org_id>/<document_id>.pdf`, driver `s3` menulis key yang sama di bucket privat; hash SHA-256, versi, ukuran, waktu, aktor, dan status berkas diverifikasi server. Versi lama tidak pernah ditimpa (create-only di kedua driver).

Berkas disimpan lewat adapter penyimpanan — driver `local` menulis ke `GUARDIAN_EVIDENCE_DIR` (default `./var/guardian-evidence`, diabaikan git dan Docker build) dengan nama acak `<consent_id>.bin` dan mode `0600`, driver `s3` menulis key `guardian-evidence/<consent_id>.bin` di bucket privat; nama asli hanya dicatat di `consent_records.guardian_evidence_file`. Di Docker Compose, direktori itu adalah volume bernama `svara_guardian_evidence`, sehingga berkas bertahan saat image API dibangun ulang; pada deployment driver `local` lain, pasang direktori itu sebagai volume persisten. Tidak ada URL publik untuk berkas: unduhan memakai `GET /org/guardian-evidence/:consentId/file`, yang memeriksa sesi `org_admin` dan organisasi pemilik survei (organisasi lain menerima `404`).

Status per catatan persetujuan: `self_attested` saat dicatat, lalu `verified` atau `rejected` setelah `org_admin` meninjau. Antrean ada di `/admin/org/evidence` (`GET /org/guardian-evidence?status=self_attested|verified|rejected|all`) dan keputusan dikirim lewat `PATCH /org/guardian-evidence/:consentId` dengan `{ "decision": "verified" | "rejected", "note": "..." }`. Setiap keputusan menulis `audit_logs` dengan aksi `Verifikasi bukti wali` dan outcome `berhasil` atau `ditolak`. Teks bebas `guardian_evidence_ref` tetap tersimpan sebagai catatan pendamping dan di UI disebut **Catatan tambahan (opsional)**; kolom itu tidak lagi menjadi bukti utama.

Batas yang belum tertutup: tabel `responses` tidak merujuk `consent_records`, sehingga status `rejected` **tidak** memblokir pengisian formulir maupun respons yang sudah disetujui. Pemblokiran memerlukan tautan eksplisit antara respons dan catatan persetujuan, dan itu keputusan produk tersendiri.

### Sumber kebijakan dan notice

- Setiap survei membaca tepat satu sumber kebijakan, dipilih dari `surveys.organization_id`: baris `organizations` bila tidak NULL, baris `platform_profile` bila NULL. Tidak ada fallback diam-diam ke profil lain (`noticeVersionFor` dan `surveyProfileFor` di `server/http.ts`; `surveyProfileFor` dipakai detail survei dan bootstrap).
- `notice_version` versi yang diterbitkan berasal dari sumber yang sama saat draf dibuat (`noticeVersionFor`, dipanggil `POST /surveys` dan `PUT /surveys/:id` saat draf dibuat).
- Publish menolak `422 notice_version_unavailable` bila notice versi draf belum tersedia di sumbernya, sehingga tidak ada versi terbit yang tautannya langsung gagal.
- Bootstrap membawa `surveyNotices` berkunci id survei: baris notice dari katalog sumber survei itu pada `notice_version` versi survei saat ini (draf bila ada), dibaca lewat `noticeRowFor`/`surveyNoticesFor` yang sama dengan halaman publik. Layar **Pengaturan** creator memakai peta ini, bukan daftar `notices` legacy yang berkunci `profile_id` (NR-04).
- BF-05: `PUT /org/profile` menerima `notice_version`. Versi harus sudah ada di `organization_notices` organisasi itu, selain itu `422 notice_version_unavailable` dengan `details.available_versions`. Saat versi berubah, draf organisasi yang belum punya jawaban ikut memakai versi baru; draf yang sudah punya respons tetap pada versi notice yang disetujui responden. Respons memuat `notice_change: { from, to, drafts_followed, drafts_kept }` dan audit mencatat jumlah keduanya. Duplikat survei memakai `notice_version` sumber organisasi saat itu (bukan versi yang tersimpan pada versi sumber), dan ditolak `422 notice_version_unavailable` bila notice versi itu tidak ada.
- Migrasi `018_notice_survey_profile_backfill.sql` mengoreksi backfill `013` untuk data hasil upgrade: notice lingkup diisi dari teks yang dulu ditampilkan per survei (`surveys.profile_id`, versi persis atau notice terbaru profil itu) di bawah label `survey_versions.notice_version`; `notice_version` organisasi/platform yang belum dipakai survei diisi dari profil default `POST /surveys`. Sumbernya tercatat di `organization_notice_sources`/`platform_notice_sources` (`survey_profile`); baris yang sudah ada tidak ditimpa, dan survei berprofil tanpa notice tetap gagal-tertutup (`500 notice_version_unavailable`).
- Migrasi `019_close_superseded_published_versions.sql` merapikan data dari `main`, yang publish-nya tidak menutup versi terbit sebelumnya. Untuk setiap survei dengan lebih dari satu versi `published`, hanya versi bernomor terbesar yang tetap terbit; versi terbit lain menjadi `closed` (`closed_at` = waktu migrasi), dan tautan publiknya yang masih `active` dan belum kedaluwarsa menjadi `closed` dengan `closed_reason = 'superseded'` sehingga menyajikan versi terbit terbaru. Respons, persetujuan, undangan, isi instrumen, dan status survei tidak diubah; undangan pada versi yang ditutup tampil `closed`. Idempoten; survei dengan satu versi terbit tidak tersentuh.

### Siapa boleh membaca jawaban dan teks bebas

- Pemilik survei dan `org_admin` organisasi survei itu membaca penuh: jawaban individual, teks bebas, agregat, ekspor, dan kodebook (`canManageSurvey`, dipakai `canReadIndividual`, `canExport`, dan `canReadFreeText` di `server/http.ts`).
- `super_admin` tidak otomatis membaca jawaban individual; tanpa grant permintaan ditolak `403` (`canReadIndividual` tidak punya jalur `super_admin`; diuji di test "Lingkup organisasi: pemilik, org_admin, dan isolasi antar organisasi" pada `server/test/api.test.ts`).
- Pemegang grant tetap terikat `survey_settings`: grant `can_read_individual` hanya berlaku bila `allow_individual` aktif, dan grant apa pun memberi baca agregat hanya bila `allow_results` aktif (`canReadIndividual`, `canReadAggregate`).
- Setiap baca individual dan ekspor dicatat dengan `account_id` pelaku serta `organization_id` sesi, berhasil maupun ditolak (`audit` di `server/http.ts`, diuji di test yang sama).
- Ekspor CSV memuat baris per responden, jadi memerlukan izin ekspor sekaligus izin baca individual yang berlaku (`canExportIndividual`). Pemegang grant `can_export` tanpa `can_read_individual`, atau dengan `allow_individual` mati, mendapat `403 forbidden_export_individual`; kodebook cukup dengan izin ekspor. Halaman hasil menonaktifkan **Unduh CSV** beserta alasannya untuk akun seperti itu, sementara **Unduh kodebook** tetap aktif.
- Audit ekspor CSV fail-closed: baris `Mulai ekspor CSV` ditulis sebelum byte pertama dikirim (gagal ditulis → `500` tanpa data), lalu hasil akhir (selesai atau terputus) dicatat sesudahnya. Metadata mencatat nama berkas, kolom, dan header `Accept` permintaan; penerima dan tujuan berkas setelah diunduh tidak dicatat.

### Kanal kontak pengendali

- Pemberitahuan pada pengantar responden menampilkan kanal kontak dari `organizations.data_request_contact` organisasi survei; bila kolom itu NULL, kanal `platform_profile.data_request_contact` yang dipakai (`noticeSourceFor` di `server/routes/public.ts`). Teks `contact` pada baris notice tidak lagi dipakai sebagai kanal karena hanya salinan saat notice disediakan.
- Email dirender sebagai `mailto:`, URL sebagai tautan; nilai lain (mis. nomor telepon) tetap teks. Halaman `/privacy` membaca kontak deployment dari `GET /public/policy` dan menampilkan kanal yang sama; bila belum ditetapkan, halaman menyatakan demikian alih-alih menampilkan alamat contoh.

### Permukaan admin organisasi

`/admin/org` adalah satu layar untuk `org_admin`: profil organisasi, anggota dan suspend, kode undangan creator beserta pencabutannya, dan log audit organisasi (`src/app/admin/org/page.tsx`, `AdminOrgPage` di `src/screens/Org.tsx`). Semua endpoint ada di `server/routes/org.ts`, memakai awalan `/api/v1`, dan hanya menerima `org_admin` yang terikat organisasi:

| Endpoint | Perilaku |
| --- | --- |
| `GET /org/profile` | Akun berorganisasi mendapat profil organisasinya; akun tanpa organisasi (termasuk `super_admin`) mendapat `platform_profile` dengan `source: 'platform'` |
| `PUT /org/profile` | Hanya `org_admin` berorganisasi; field yang tidak dikirim mempertahankan nilai tersimpan; `organization_type` divalidasi terhadap `ORGANIZATION_TYPES`. `respondent_age_category`/`consent_mode` bukan bagian profil dan tidak dibaca dari body |
| `GET /org/members` | Daftar akun dengan `organization_id` sesi; cache `no-store` |
| `PATCH /org/members/:id` | Hanya status `active`/`suspended` untuk anggota berperan `creator` di organisasi sendiri; akun di luar organisasi dijawab `404` agar keberadaannya tidak bocor; penangguhan menghapus semua sesi anggota |
| `GET /org/invitations` | Daftar maksimal 50 kode terbaru organisasi sesi (`INVITATION_LIST_LIMIT`); status `active`/`used`/`revoked`/`expired` dihitung dari kolom waktu dengan prioritas used > revoked > expired > active, bukan disimpan |
| `POST /org/invitations` | Membuat satu kode `ORG-XXXX-XXXX-XXXX` sekali pakai untuk organisasi sesi, berlaku 14 hari |
| `DELETE /org/invitations/:id` | Mencabut kode yang belum terpakai; kode terpakai ditolak `409 invitation_used`, kode organisasi lain dijawab `404 invitation_not_found`, pencabutan ulang tetap `200` |
| `GET /org/audit` | Baris audit organisasi tanpa metadata mentah; `limit` 1-500, default 100 |

Lingkup organisasi diambil dari sesi lewat `requireOrgScope`, bukan dari body atau query, dan akun tanpa organisasi ditolak `403` sebelum data apa pun disentuh.

### Onboarding creator lewat kode undangan organisasi

1. `org_admin` membuat kode di `/admin/org` lewat `POST /org/invitations` dan membagikannya secara manual; setiap kode berlaku tepat 14 hari sejak dibuat (`expires_at` wajib terisi, termasuk untuk baris lama yang di-backfill migrasi 009) dan dapat dicabut dari tabel undangan sebelum terpakai (`DELETE /org/invitations/:id`).
2. Pendaftar mengisi kolom "Kode undangan organisasi" di `/auth/register`; UI mengirimnya sebagai `invite_code` (`RegisterPage` di `src/screens/Register.tsx`).
3. `POST /auth/register` mencari kode lalu menolak `422 invalid_invite_code` bila kode asing, sudah dipakai, dicabut, atau kedaluwarsa — alasan spesifik tidak dibocorkan (`server/routes/auth.ts`). Akun baru berperan `creator` dengan `organization_id` dari undangan, lalu kode ditandai terpakai di transaksi yang sama; guard `WHERE` menutup balapan dengan pencabutan.
4. Tanpa `invite_code`, akun dibuat tanpa organisasi.

### Menetapkan lingkup akun

`super_admin` menetapkan organisasi sebuah akun lewat `PATCH /admin/accounts/:id` dengan `organization_id` berupa id organisasi atau `null` (`server/routes/admin.ts`). Aturannya:

- id yang tidak ada di `organizations` ditolak `422 unknown_organization`;
- `org_admin` tanpa organisasi ditolak `422 organization_required`, karena guard `/org/*` membaca `accounts.organization_id`;
- akun `super_admin` tidak boleh terikat organisasi: `422 super_admin_scope`, termasuk saat akun berorganisasi dipromosikan;
- setiap perubahan dicatat pada log audit dengan `metadata.organization_id`.

Di `/admin/accounts`, kolom "Organisasi" memuat daftar dari `bootstrap.organizations` yang hanya dikirim ke `super_admin` (`buildBootstrap` di `server/bootstrap.ts`), dan pemilih peran kini mencakup `org_admin` (`AdminAccountsPage` di `src/screens/admin/AdminAccounts.tsx`). Memindahkan akun tidak mengubah `surveys.organization_id` yang sudah ada: survei tetap milik organisasi tempat ia dibuat.

### Membuat organisasi baru

Onboarding satu langkah lewat `POST /admin/organizations` (`server/routes/admin.ts`): organisasi dan admin pertamanya dibuat dalam satu transaksi, sehingga tidak ada organisasi tanpa pengelola. Body wajib memuat `name`, `organization_type`, dan `admin` berisi `display_name`, `email`, serta `password`. `organization_type` diambil dari satu daftar di `server/organization-types.ts` (`ORGANIZATION_TYPES`) yang juga dipakai `PUT /org/profile` dan disalin ke `src/lib/types.ts` untuk klien: `school`, `higher_education`, `company`, `cooperative`, `government`, `community`, `organization` (label Indonesia di `ORGANIZATION_TYPE_LABEL`, `src/lib/labels.ts`).

- `organization_type` di luar daftar itu ditolak `422 validation_error` pada `POST /admin/organizations` dan `PUT /org/profile`; `admin.password` mengikuti kebijakan yang sama dengan pendaftaran (`422 weak_password`).
- Email yang sudah terdaftar ditolak `409 email_taken`; untuk akun lama, tautkan lewat `PATCH /admin/accounts/:id`.
- `policy_url`/`terms_url` default ke halaman `/kebijakan-privasi` dan `/ketentuan-layanan`, lalu dapat diubah `org_admin` lewat `PUT /org/profile`.
- Akun admin hasil onboarding belum mencatat persetujuan kebijakan (`consent_version` NULL) karena belum ada yang menyetujui.
- Notice awal organisasi disediakan eksplisit dalam transaksi yang sama (`provisionNoticesForNewOrganization` di `server/notice-provisioning.ts`), bukan fallback saat dibaca: tanpa `notice_profile_name` (payload UI), notice platform untuk `notice_version` organisasi disalin ke `organization_notices` (sumber `platform`); dengan `notice_profile_name`, notice profil legacy bernama itu yang disalin (sumber `legacy`). Nama organisasi tidak dicocokkan ke profil legacy.
- `notice_version` opsional; default mengikuti versi yang berlaku di sumbernya (`platform_profile.notice_version` atau `profiles.notice_version` profil legacy yang dipilih). Versi yang tidak tersedia ditolak `422 notice_version_unavailable` dengan `details.available_platform_versions`, tanpa menyimpan organisasi maupun admin; katalog sumber yang belum dimigrasi menghasilkan `500 notice_catalog_missing`.
- Log audit `Buat organisasi` juga mencatat `metadata.notice_version`, `metadata.notice_source` (`platform`/`legacy`), dan `metadata.notice_count`.
- Respons memuat `organization` dan `account` (tanpa hash kata sandi); perubahan dicatat pada log audit `Buat organisasi` dengan `metadata.admin_account_id`.

Di `/admin/accounts`, kartu "Organisasi" menampilkan organisasi beserta jumlah akunnya dan formulir pembuatan; setelah sukses daftar akun serta opsi organisasi ikut diperbarui lewat `refreshBootstrap`.

### Profil platform

`platform_profile` dipakai survei dan akun tanpa organisasi. Halaman `/admin/platform` sudah dihapus (redirect ke `/admin/audit`); satu-satunya nilai yang dapat diubah dari UI adalah `retention_days`, lewat kartu "Retensi data" di `/admin/audit`. Endpoint-nya ada di router admin sehingga otomatis hanya untuk `super_admin` (`requireRole(['super_admin'])` pada `adminRouter` di `server/routes/admin.ts`):

| Endpoint | Perilaku |
| --- | --- |
| `GET /admin/platform-profile` | Membaca satu baris `id='platform'` dengan cache `no-store`; 404 `profile_missing` bila baris tidak ada |
| `PUT /admin/platform-profile` | Field yang tidak dikirim mempertahankan nilai tersimpan; `organization_name`, `organization_type`, `policy_url`, `terms_url` wajib; `retention_days` bilangan bulat >= 0 atau null; `cross_border_transfer` hanya `boolean` (null "belum diputuskan" berasal dari seed dan tidak dapat dikembalikan lewat API); setiap perubahan diaudit `Ubah profil platform` |

`notice_version` dan `updated_at` tidak dapat diubah dari sini: `notice_version` naik saat teks kebijakan berubah, `updated_at` diisi server. Profil ini tidak memiliki `respondent_age_category` maupun `consent_mode`; kebutuhan bukti persetujuan didefinisikan per survei (`surveys.consent_required`). Perubahan di sini tidak menyentuh baris `organizations`; `GET /org/profile` untuk akun berorganisasi tetap membaca organisasinya.

Menyimpan masa retensi menulis `platform_profile.retention_days` atau `organizations.retention_days`. `purgeExpiredResponses` di `server/retention.ts` dijalankan oleh `pnpm retention:all` dan scheduler produksi `server/scripts/retention-scheduler.ts`; nilai NULL/0 berarti tidak ada penghapusan otomatis. Saat berjalan, retensi juga menghapus objek bukti persetujuan lewat adapter `server/storage.ts` untuk consent yang kedaluwarsa atau terkait respons yang terhapus. Kegagalan object storage tidak membatalkan penghapusan baris: key masuk `retention_file_deletions`, hanya kode galat aman yang disimpan, dan penghapusan dicoba lagi pada run berikutnya. Audit `Retensi data` mencatat `filesTotal`, `filesDeleted`, dan `filesFailed` tanpa key atau ID consent.

### Belum tersedia

- `org_admin` belum dapat mengubah peran anggota, hanya status creator (`PATCH /org/members/:id`).

## Konfigurasi

Semua konfigurasi dibaca dari environment. Contoh ada di `.env.example`; jangan commit nilai rahasia produksi.

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `PORT` | `3000` web, `3001` API | Port HTTP per layanan |
| `HOST` | `127.0.0.1` | Alamat bind API |
| `API_INTERNAL_URL` | `http://127.0.0.1:3001` | Basis URL `/auth/me` untuk guard server component |
| `API_ORIGIN` | `http://127.0.0.1:3001` | Target rewrite `/api/:path*`; dibekukan saat `next build` |
| `API_ORIGIN_BUILD` | `http://api:3001` | Nilai `API_ORIGIN` untuk build image web Docker Compose |
| `DATABASE_URL` | wajib | Koneksi PostgreSQL runtime; tidak ada fallback SQLite |
| `PG_POOL_MAX` | `10` | Batas koneksi pool (1-50) |
| `PG_IDLE_TIMEOUT_MS` | `10000` | Batas idle koneksi |
| `PG_CONNECTION_TIMEOUT_MS` | `5000` | Batas waktu membuka koneksi |
| `TEST_DATABASE_URL` | kosong | Basis data uji terpisah untuk `pnpm test` dan demo |
| `APP_ORIGIN` | `http://127.0.0.1:3000,http://localhost:3000` di luar production; kosong di production | Origin yang diizinkan untuk mutasi; pisahkan beberapa origin dengan koma. Wajib diisi di production karena rewrite mengganti Host |
| `BETTER_AUTH_SECRET` | wajib di production | Rahasia penandatanganan cookie/token Better Auth, minimal 32 byte acak dari secret manager. Nilai contoh atau kosong menolak start produksi; jangan commit |
| `BETTER_AUTH_URL` | origin pertama `APP_ORIGIN` | Origin publik tempat `/api/auth/*` dapat diakses browser. Pada deployment satu-origin/ingress biasanya sama dengan origin web; isi origin API publik hanya bila API dipisah subdomain. Dipakai untuk callback OAuth dan tautan email |
| `GOOGLE_CLIENT_ID` | opsional di production | Client ID aplikasi Web Google Cloud untuk tombol **Masuk/Daftar dengan Google**. Isi sepasang dengan `GOOGLE_CLIENT_SECRET`; kosongkan keduanya untuk menonaktifkan Google |
| `GOOGLE_CLIENT_SECRET` | opsional di production | Client secret Google Cloud, wajib sepasang dengan `GOOGLE_CLIENT_ID`. Jangan commit atau tampilkan di log |
| `TRUST_PROXY` | kosong (mati) | Jaringan proxy yang header `X-Forwarded-For`/`X-Forwarded-Proto`-nya dipercaya untuk `req.ip` (identitas klien limiter) dan `req.secure`. Kosong/`0` = mati: header diabaikan dan limiter menghitung per alamat koneksi. Nilai yang diterima: `loopback`, `linklocal`, `uniquelocal`, atau gabungan koma (`loopback, uniquelocal`). Jumlah hop (`1`, `2`), `true`/`*`, rentang IP, dan nilai lain tidak diterima: API mencetak peringatan saat start dan mematikan trust proxy (header diabaikan), karena jumlah hop mempercayai koneksi dari alamat mana pun. Isi hanya bila ingress tepercaya di depan API menambahkan atau menimpa `X-Forwarded-For` dan `X-Forwarded-Proto`. Rewrite Next dan jalur compose web→api tidak melakukannya; tanpa ingress seperti itu, biarkan kosong dan pakai `COOKIE_SECURE=1` untuk HTTPS. Lihat [Header proxy dan `TRUST_PROXY`](#header-proxy-dan-trust_proxy) |
| `COOKIE_SECURE` | kosong | `1` = cookie sesi `svara_session` dan cookie responden `svara_respondent` selalu memakai `Secure`. Kosong = `Secure` dipakai bila `req.secure` benar (TLS langsung ke API, atau `X-Forwarded-Proto: https` dari ingress di jaringan `TRUST_PROXY`) **atau** `NODE_ENV=production` dengan seluruh `APP_ORIGIN` `https://`; jadi produksi HTTPS tidak perlu mengisi variabel ini. `0` mematikan paksaan default produksi tersebut, tetapi `req.secure` tetap memberi `Secure`. Jangan mengisi `TRUST_PROXY` hanya demi `X-Forwarded-Proto` bila tidak ada ingress yang menambahkan atau menimpa header proxy, karena klien lalu bisa memalsukan `X-Forwarded-For` untuk limiter. Header `X-Forwarded-Proto` dari klien tanpa `TRUST_PROXY` diabaikan |
| `ENABLE_HSTS` | kosong | `Strict-Transport-Security: max-age=15552000; includeSubDomains` dikirim hanya untuk permintaan HTTPS. Kosong = aktif bila `NODE_ENV=production` dan seluruh `APP_ORIGIN` `https://`; `1` memaksa, `0` mematikan. API dan proxy Next memakai aturan yang sama |
| `SESSION_TTL_HOURS` | `8` | Umur sesi (jam) |
| `SESSION_COOKIE_NAME` | `svara_session` | Nama cookie sesi (1-64 karakter huruf ASCII/angka/garis bawah/strip). Browser tidak memisahkan cookie berdasarkan port, jadi instance lokal paralel pada hostname yang sama wajib memakai nama unik, mis. `svara_session_3101`; produksi satu-origin tidak perlu mengubahnya |
| `INTEGRATION_TOKEN` | diabaikan | Variabel warisan pra-SEC-12; tidak lagi memberi akses dan tidak lagi disalin ke `integration_token_scopes` saat startup. Kredensial baru diterbitkan per konsumen dengan `pnpm integration:issue` (lihat [Token integrasi per konsumen](#token-integrasi-per-konsumen)). Baris hash lama yang sudah ada di tabel tetap berlaku sampai kedaluwarsa/dihapus |
| `INTEGRATION_ORGANIZATION_ID` | diabaikan | Variabel warisan cakupan `INTEGRATION_TOKEN`; cakupan token baru dipilih saat penerbitan dengan `--organization` atau `--survey` |
| `INTEGRATION_TOKEN_EXPIRES_AT` | diabaikan | Variabel warisan kedaluwarsa `INTEGRATION_TOKEN`; kedaluwarsa token baru dipilih saat penerbitan dengan `--expires` |
| `SMTP_HOST` | kosong | Host SMTP produksi. Untuk Resend gunakan `smtp.resend.com` |
| `SMTP_PORT` | `587` | Port SMTP. Resend mendukung `465` (TLS langsung) dan `587` (STARTTLS; aplikasi mewajibkan TLS) |
| `SMTP_USER` | kosong | User SMTP. Untuk Resend biasanya `resend` |
| `SMTP_PASS` | kosong | Kata sandi/API key SMTP. Jangan commit nilainya |
| `SMTP_FROM` | kosong | Alamat pengirim terverifikasi, mis. `Svara <survei@domain.example>` |
| `EMAIL_DAILY_LIMIT` | `100` | Batas percobaan kirim email per hari UTC. Kelebihan antrean ditunda ke hari UTC berikutnya |
| `STORAGE_DRIVER` | `local` | Driver penyimpanan berkas (bukti wali + PDF kebijakan privasi): `local` = disk (dev/tes), `s3` = object storage S3-compatible (Cloudflare R2/AWS S3/MinIO). Produksi dengan `s3` tetapi konfigurasi tidak lengkap menolak start dengan pesan jelas tanpa mencetak rahasia. Lihat [Object storage produksi](#object-storage-produksi) |
| `S3_ENDPOINT` | kosong | Endpoint S3-compatible, mis. `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` (R2) atau `https://s3.<region>.amazonaws.com` (AWS). Wajib untuk driver `s3`; tidak boleh memuat kredensial |
| `S3_REGION` | kosong | Region signing (`auto` untuk R2, region endpoint untuk AWS, region server untuk MinIO). Wajib untuk driver `s3` |
| `S3_BUCKET` | kosong | Nama bucket **privat**. Wajib untuk driver `s3`. Tidak ada URL publik/presigned: berkas selalu dialirkan lewat API dengan otorisasi yang ada |
| `S3_ACCESS_KEY_ID` | kosong | Access key S3. Wajib untuk driver `s3`; tidak pernah dilog |
| `S3_SECRET_ACCESS_KEY` | kosong | Secret key S3. Wajib untuk driver `s3`; tidak pernah dilog |
| `S3_FORCE_PATH_STYLE` | `false` | `1`/`true` memaksa path-style (`endpoint/bucket/key`), wajib untuk kebanyakan MinIO; R2 dan AWS S3 memakai virtual-hosted style (`false`) |
| `ORG_PRIVACY_DIR` | `./var/org-privacy` | Direktori PDF kebijakan privasi organisasi berversi untuk driver `local`. Gunakan volume persisten; unduhan publik/admin membaca metadata aktif dan memverifikasi hash. Pada driver `s3` hanya dibaca `pnpm storage:migrate` sebagai sumber |
| `GUARDIAN_EVIDENCE_DIR` | `./var/guardian-evidence` | Direktori penyimpanan berkas bukti wali untuk driver `local`. Gunakan volume persisten di deployment; berkas tidak disimpan di basis data dan tidak disajikan lewat URL publik. Pada driver `s3` hanya dibaca `pnpm storage:migrate` sebagai sumber |
| `EXPORT_FILES_DIR` | `./var/export-files` | Direktori artifact CSV ekspor bertoken untuk driver `local`. Gunakan volume persisten; berkas bersifat privat dan hanya disajikan lewat `GET /api/v1/export-artifacts/:id/download?token=…` dengan hash token, masa kedaluwarsa, `Content-Disposition: attachment`, dan `Cache-Control: no-store`. Tidak ada URL publik/presigned |
| `PUBLIC_LINK_TOKEN_KEY` | kosong | Kunci AES-256 (32 byte, base64; buat dengan `openssl rand -base64 32`) untuk menyimpan token tautan umum terenkripsi agar pengelola survei dapat menampilkan tautannya lagi. Kosong di produksi = tautan umum hanya tampil sekali saat diterbitkan. Mengganti kunci membuat tautan lama tidak dapat ditampilkan lagi (tetap berfungsi) |
| `DATA_REQUEST_RETENTION_DAYS` | `365` | Masa simpan permintaan data dalam hari (bilangan bulat >= 1) untuk `pnpm retention:data-requests`; nilai tidak valid menghentikan skrip dengan exit code 1 |
| `EXPORT_BATCH_SIZE` | `500` | Jumlah respons per batch saat ekspor CSV di-stream; hanya dapat menurunkan dari 500 dan dipakai test untuk memaksa banyak batch. Biarkan kosong di deployment |
| `SEED_DEMO` | `0` | Harus `1` untuk memuat data demo; ditolak saat `NODE_ENV=production` |
| `SVARA_NOINDEX` | kosong | `1` melarang mesin pencari mengindeks seluruh situs (dipasang di staging). Tanpa nilai ini hanya `/`, `/integration`, `/privacy`, dan `/terms` yang boleh diindeks, dan hanya bila `APP_ORIGIN` memuat origin https. Daftarnya ada di `src/lib/indexing.ts` |
| `HEALTH_CHECK_TOKEN` | kosong | Token bearer untuk `GET /api/v1/health/detail` (database, storage, disk, antrean email), minimal 32 karakter. Kosong = endpoint mati. Cara memantau ada di `docs/deploy.md` bagian 13.2 |
| `HEALTH_DISK_MIN_FREE_PERCENT` | `10` | Batas ruang disk kosong (persen) untuk pemeriksaan mendalam |
| `SEED_PASSWORD` | kosong; wajib bila `SEED_DEMO=1` | Sandi akun sintetis. Tanpa nilai ini seed dan API berhenti sebelum menyentuh basis data. Nilai contoh `.env.example` (`ubah-sandi-seed-lokal`) ditolak saat API start (L-07) |
| `AC15_ADMIN_DATABASE_URL` | `DATABASE_URL` | Koneksi berizin `CREATE DATABASE` untuk demo AC15 |

### Token integrasi per konsumen

Endpoint `/api/v1/integration/*` diautentikasi dari tabel `integration_token_scopes`, bukan environment. Terbitkan kredensial per konsumen dengan:

```bash
pnpm integration:issue -- --consumer modul-15-paud --organization org_smk --expires 2027-01-01T00:00:00Z
# atau cakupan satu survei:
pnpm integration:issue -- --consumer modul-13-becraft --survey s_demo1
```

`--consumer` wajib (1-120 karakter), dan tepat satu dari `--organization` atau `--survey` wajib dipilih. `--expires` opsional: tanggal `YYYY-MM-DD` berarti akhir hari itu WIB (23.59.59), sedangkan tanggal-waktu harus memakai zona waktu; bila diisi, nilainya harus di masa depan. Script memeriksa organisasi/survei yang dirujuk, membuat token acak kriptografis, dan hanya menyimpan SHA-256 token beserta cakupan, kedaluwarsa, dan consumer. Token mentah dicetak sekali — salin langsung ke secret manager konsumen; tidak ada cara membaca atau memutar ulang nilainya kemudian.

Token tak dikenal/absen ditolak `401`, token kedaluwarsa atau bercakupan tidak sah ditolak `403`, dan survei di luar cakupan tetap disamarkan sebagai `404` seperti survei yang tidak ada. Penolakan dan keberhasilan dicatat ke audit dengan nama consumer sebagai actor tanpa token maupun hash. Kedua endpoint baca integrasi dibatasi 120 permintaan per 10 menit per token. Kontrak persis keempat endpoint, termasuk format `survey-data` schema_version 2 long per pertanyaan dan penyertaan teks bebas, ada di [docs/integration-api.md](docs/integration-api.md).

### Object storage produksi

Berkas bukti wali dan PDF kebijakan privasi organisasi disimpan lewat adapter penyimpanan (`server/storage.ts`) dengan dua driver. Driver `local` (default) menulis ke `GUARDIAN_EVIDENCE_DIR`/`ORG_PRIVACY_DIR` dengan izin `0700`/`0600` seperti sebelumnya dan cocok untuk dev serta tes. Driver `s3` menulis ke bucket S3-compatible mana pun — Cloudflare R2, AWS S3, atau MinIO — lewat endpoint kustom, region, dan path-style opsional. Antarmuka adapter `put`/`get` (stream)/`delete`/`exists`; unggahan PDF privasi tetap create-only (`If-None-Match: *`, setara flag `wx` di disk) sehingga versi dokumen tidak pernah tertimpa.

**Bucket wajib privat.** API tidak pernah menerbitkan URL publik maupun presigned ke responden: setiap berkas dialirkan lewat route yang sudah ada dengan otorisasi yang sama (unduhan bukti wali memakai sesi `org_admin` organisasi pemilik; PDF privasi lewat metadata + verifikasi hash). Kredensial hanya dibaca dari `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` dan tidak pernah dilog; pesan kesalahan konfigurasi hanya menyebut nama variabel yang kurang.

Contoh konfigurasi produksi:

```bash
# Cloudflare R2
STORAGE_DRIVER=s3
S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
S3_REGION=auto
S3_BUCKET=svara-private
S3_FORCE_PATH_STYLE=false

# AWS S3
S3_ENDPOINT=https://s3.ap-southeast-1.amazonaws.com
S3_REGION=ap-southeast-1
S3_FORCE_PATH_STYLE=false

# MinIO (self-hosted; path-style wajib untuk kebanyakan deployment)
S3_ENDPOINT=https://minio.internal.example.com:9000
S3_REGION=us-east-1
S3_FORCE_PATH_STYLE=true
```

Start gagal cepat bila `STORAGE_DRIVER=s3` tanpa salah satu variabel wajib — API tidak pernah berjalan setengah terkonfigurasi. Untuk instalasi yang sudah memiliki berkas di disk, salin sekali ke bucket dengan:

```bash
STORAGE_DRIVER=s3 S3_ENDPOINT=... S3_REGION=... S3_BUCKET=...   S3_ACCESS_KEY_ID=... S3_SECRET_ACCESS_KEY=... pnpm storage:migrate
```

Skrip membaca `GUARDIAN_EVIDENCE_DIR` dan `ORG_PRIVACY_DIR`, menyalin ke key yang sama dengan yang dipakai runtime (`guardian-evidence/<consent_id>.bin`, `org-privacy/<org_id>/<document_id>.pdf`), melaporkan `copied`/`skipped`/`failed`/`bytes`, dan keluar nonzero bila ada kegagalan. Key deterministik dan objek yang sudah ada tidak ditimpa, jadi skrip idempoten dan aman dijalankan ulang; **sumber lokal tidak pernah dihapus** — bersihkan manual setelah verifikasi. Volume Compose `svara_guardian_evidence`/`svara_org_privacy` tetap relevan untuk deployment driver `local`. Image API tidak memuat pnpm; di deployment container jalankan skrip yang sama dengan `docker run --rm --env-file <env> -v <volume-lokal>:/app/var svara-api tsx server/scripts/storage-migrate.ts`.

### Bootstrap admin

Server tidak mengisi basis data kosong dengan akun demo. Untuk deployment baru, buat admin pertama secara eksplisit:

```bash
BOOTSTRAP_ADMIN_EMAIL=admin@example.org \
BOOTSTRAP_ADMIN_NAME=Administrator \
BOOTSTRAP_ADMIN_PASSWORD='Sandi-Kuat-Dari-Secret-Manager-2026!' \
pnpm admin:bootstrap
```

`BOOTSTRAP_ADMIN_PASSWORD` minimal 12 karakter dan memakai minimal 3 dari: huruf kecil, huruf besar, angka, simbol. Script idempoten: email yang sudah menjadi `super_admin` tidak ditimpa. Jangan menaruh sandi nyata di shell history, `.env` yang ter-commit, atau argumen command line; gunakan secret manager atau environment. `NODE_ENV=production SEED_DEMO=1` menghentikan startup.

Pada basis data tanpa seed, `pnpm admin:bootstrap` juga membuat profil platform (nama `Svara`, tipe `platform`, `/privacy`, `/terms`, `notice_version` `1.0`) dan notice platform `1.0` bila profil platform belum ada; tanpa profil platform, `POST /admin/organizations` ditolak `409 notice_source_missing`. Menjalankan ulang bootstrap untuk `super_admin` yang sudah ada tetap mengisi profil platform yang belum ada tanpa mengubah akun, dan tercatat di audit sebagai `Bootstrap profil platform`. Profil dan notice yang sudah ada tidak pernah ditimpa.

Teks notice awal adalah **templat**: setiap field diawali `[Templat awal: wajib ditinjau pengelola platform; bukan teks hukum final]` dan tidak memuat ketentuan wali/anak. Templat ini wajib diganti sebelum survei dibuka untuk responden dan sebelum membuat organisasi pertama (organisasi baru menyalin notice platform untuk `notice_version`-nya); belum ada UI maupun API penyunting notice. Selama belum ada persetujuan responden yang menunjuk notice itu (`consent_notice_versions`), teks templat boleh diganti langsung di `platform_notices`. Setelah ada persetujuan, jangan mengubah baris yang sudah dipakai (PRD: teks notice tidak diubah secara retroaktif): tambahkan baris notice dengan `version` baru, lalu naikkan `platform_profile.notice_version` (atau `organizations.notice_version` beserta baris `organization_notices`-nya) lewat SQL. Draf yang dibuat sesudahnya memakai versi baru, sedangkan versi terbit dan persetujuan lama tetap menunjuk teks yang dulu ditampilkan.

Pembuatan survei (`POST /surveys`) masih mewajibkan minimal satu baris profil deployment legacy di tabel `profiles` (`surveys.profile_id` NOT NULL); di basis data tanpa seed creator mendapat `409 profile_missing` sampai baris itu tersedia. Perilaku ini sama dengan `main` dan akan diperbaiki terpisah.

### Registrasi creator

`/auth/register` membuat akun baru dengan peran `creator`, memasang sesi, dan mengarahkan ke `/creator`. Backend memberlakukan email unik, sandi 12-256 karakter dengan minimal tiga kelas karakter, persetujuan kebijakan/ketentuan, rate limit per alamat IP, dan mencatat registrasi ke audit log.

Versi dan waktu persetujuan disimpan di `accounts.consent_version` dan `accounts.consent_accepted_at`, serta metadata audit `Registrasi`. Naikkan `CURRENT_CONSENT_VERSION` di `server/routes/auth.ts` ketika teks kebijakan privasi atau ketentuan layanan berubah; akun lama tetap `NULL` karena dibuat sebelum bukti persetujuan ada.

Registrasi publik belum memverifikasi email dan tidak membuat grant baca jawaban. Super admin mengatur peran, status, dan grant lewat `/admin/accounts`; akun yang disuspend tidak dapat masuk dan sesinya yang sedang berjalan dihapus. Organisasi akun baru ditentukan saat pendaftaran lewat `invite_code`, atau kemudian oleh super admin lewat kolom "Organisasi" di `/admin/accounts` (lihat "Menetapkan lingkup akun").

## Basis data dan migrasi

- `server/migrations/*.sql` diterapkan berurutan dan dicatat di `schema_migrations` (versi + checksum).
- Runner (`server/migrate.ts`) memakai advisory lock, satu transaksi per migrasi, dan rollback bila gagal.
- `pnpm db:migrate` menerapkan migrasi yang belum ada.
- `SEED_DEMO=1 pnpm db:reset` menghapus schema `public`, menerapkan semua migrasi, lalu memuat data sintetis.
- `pnpm test` memakai basis data uji terpisah (`TEST_DATABASE_URL`), me-reset schema, lalu menjalankan migrasi.
- Migrasi yang mengubah checksum yang sudah tercatat ditolak; buat file migrasi baru, jangan edit yang sudah dirilis.
- Bila isi migrasi yang sudah dirilis terpaksa berubah dan DB lama sudah menerapkannya, jalur pemulihannya eksplisit: `pnpm db:repair-checksum --version <nama-file.sql> --accept <checksum-tersimpan>`. Perintah itu mencetak diff isi lama vs baru, menulis baris audit, lalu memperbarui checksum tersimpan. Hanya versi yang terdaftar di `server/migration-repair.ts` yang diterima (saat ini `019`, pengaman cast `expires_at`); start aplikasi tidak pernah menulis ulang checksum otomatis, dan migrasi lain yang isinya berubah tetap menolak start.
- `pnpm retention:data-requests` menganonimkan permintaan data yang lebih tua dari `DATA_REQUEST_RETENTION_DAYS` (default 365 hari): `contact` diganti `anon:<hash>`, `note` dan `outcome_note` dikosongkan, `response_channel` teks bebas diganti `dianonimkan` (kode kanal dari UI admin seperti `email` atau `phone` dipertahankan), dan `anonymized_at` serta `updated_at` diisi waktu job berjalan; `id`, `type`, `status`, `created_at`, `handled_by`, `responded_at`, dan `responded_by` dipertahankan sebagai jejak balasan. Baris yang ditandai versi job sebelumnya tetapi masih memuat `outcome_note` atau kanal teks bebas ikut dilengkapi. Baris yang sudah lengkap dianonimkan tidak disentuh lagi, jadi skrip aman dijalankan berulang. Di deployment produksi skrip ini berjalan lewat service `retention` Docker Compose; lihat `docs/deploy.md`.
- Masa berlaku kode undangan organisasi (`organization_invitations.expires_at`) wajib terisi sejak `009_organization_invitation_expiry_backfill.sql`. Migrasi itu mengisi baris lama dengan `created_at + 14 hari` (ISO-8601 UTC) lalu memasang `NOT NULL`; tidak ada lagi kode tanpa batas.
- Data SQLite lama tidak diimpor otomatis. Ekspor/impor data nyata harus jadi prosedur terpisah dengan verifikasi.

## Menjalankan

```bash
pnpm dev     # API :3001 + Next.js :3000 (dev server, hot reload)
pnpm build
pnpm start   # API + Next production, migrasi berjalan saat startup API
```

Kedua perintah menjalankan dua proses lewat `scripts/dev.mjs`: Express di `:3001` dan Next.js di `:3000`. Browser hanya memanggil origin web; rewrite Next meneruskan `/api/:path*` ke `API_ORIGIN`. Menjalankan `next start` atau `next dev` sendirian berarti tidak ada API, dan halaman masuk akan melaporkan "Permintaan tidak dapat diselesaikan" (`ECONNREFUSED 127.0.0.1:3001`).

Kalau port dilaporkan terpakai, hentikan proses lama dulu: `netstat -ano | findstr :3001` lalu `taskkill /PID <pid> /T /F` di Windows.

Migrasi berjalan saat startup API sebelum menerima permintaan. Untuk basis data kosong, jalankan `pnpm admin:bootstrap`.

## Pengujian

```bash
pnpm typecheck      # next typegen + TypeScript web + server
pnpm lint           # ESLint
pnpm build          # typecheck + next build
pnpm db:migrate     # terapkan migrasi ke DATABASE_URL
SMOKE_WEB_ORIGIN=http://127.0.0.1:3000 \
  SMOKE_EMAIL=admin@example.org SMOKE_PASSWORD='...' \
  pnpm smoke:web    # root, login, CSP nonce, rewrite health, login + bootstrap
```

Tanpa `SMOKE_EMAIL`/`SMOKE_PASSWORD`, smoke memakai `admin@ci.local` yang hanya dibuat CI lewat `admin:bootstrap`; di basis data lain isi keduanya dengan akun yang sudah terdaftar.

Suite memakai basis data uji terpisah; tanpa `TEST_DATABASE_URL` skrip berhenti sebelum menyentuh data apa pun.

```bash
docker compose exec db psql -U postgres -c 'CREATE DATABASE svara_test OWNER svara'   # sekali saja
TEST_DATABASE_URL='postgres://svara:svara_dev_password@127.0.0.1:5432/svara_test' pnpm test
```

`pnpm test` menjalankan `typecheck`, uji migrasi, suite HTTP, dan gate seed/policy. CI (`.github/workflows/ci.yml`) menjalankan migrasi, lint, `pnpm test`, `pnpm build`, lalu build image Docker dan smoke test terhadap API produksi.

Jika Docker Desktop tidak berjalan, semua login mengembalikan `500` karena API kehilangan koneksi PostgreSQL; itu kegagalan lingkungan, bukan bug UI.


## Email transaksional

API mengirim email lewat antrean persisten `email_outbox` dan kuota `email_daily_usage`. Worker berjalan di proses API, mengklaim baris dalam transaksi, mencoba ulang dengan backoff hingga lima kali, dan mengambil kembali klaim kedaluwarsa setelah restart. Kuota dihitung per percobaan pada hari UTC; saat `EMAIL_DAILY_LIMIT` tercapai, antrean dijadwalkan ulang ke 00:00 UTC berikutnya. Tanpa konfigurasi SMTP di luar production driver log/no-op dipakai dan email tidak dikirim; di production konfigurasi yang belum lengkap membuat worker menahan antrean. Log tidak memuat isi email, token, atau kredensial SMTP.

Email dipakai untuk notifikasi respons baru ke pemilik survei (bawaan aktif, dapat dimatikan per survei di Pengaturan, tanpa isi jawaban teks bebas), undangan khusus bila creator mengisi email penerima, verifikasi pendaftaran akun, dan atur ulang sandi. Tautan undangan email memakai token undangan asli; body antrean hanya memuat placeholder dan worker membuka `token_ciphertext` tepat sebelum pengiriman, sehingga token mentah tidak disimpan di antrean. Karena itu email undangan memerlukan `PUBLIC_LINK_TOKEN_KEY` di produksi. Token verifikasi dan reset Better Auth hanya ada di `email_outbox` internal sampai antrean terkirim; tabel itu wajib dilindungi seperti basis data aplikasi dan worker tidak mencatat isi email/token ke log. Origin valid pertama dari `APP_ORIGIN` dipakai untuk tautan absolut.

## Autentikasi Better Auth

Sejak migrasi `040_better_auth.sql`, Better Auth memegang akun kredensial, sesi cookie, atur ulang sandi, verifikasi email, dan OAuth Google. Svara tetap memegang peran `super_admin`/`org_admin`/`creator`, organisasi, grant per survei, status akun, cakupan organisasi, CSRF `x-svara-client`, rate limit, dan audit sebagai kolom tambahan serta guard aplikasi; plugin organisasi Better Auth tidak dipakai. Endpoint kompatibilitas `/api/v1/auth/*` tetap ada untuk UI/API lama, sedangkan endpoint native `/api/auth/*` melewati hook dan middleware yang sama untuk consent, kebijakan sandi, suspended, CSRF, limiter, cookie, dan audit.

Pendaftaran email+sandi membuat creator personal dengan `email_verified=false`; sesi pertama baru diberikan setelah tautan verifikasi dibuka. Tautan verifikasi/reset berkedaluwarsa dan satu kali pakai; pengguna dapat meminta kirim ulang. Akun lama ditandai terverifikasi saat migrasi. Hash sandi warisan `scrypt$<salt>$<hash>` tetap diverifikasi lewat verify kustom Svara, sedangkan hash baru memakai format scrypt Svara yang sama agar konsisten dan portable. Login Google memakai akun Google yang emailnya terverifikasi; email yang sama dengan akun lama ditautkan ke akun itu tanpa membuat duplikat atau menimpa profil Svara. Akun suspended tidak dapat membuat atau memakai sesi.

Migrasi `040` bersifat satu arah dalam deployment normal: tabel sesi lama `sessions` dihapus, jadi seluruh sesi yang ada hangus sekali dan pengguna harus masuk ulang. Jalankan `pnpm db:migrate` saat API lama berhenti atau selama jendela deploy, lalu start API baru. Migrasi akun idempoten; akun yang sudah bermigrasi tidak diproses ulang.

### Setup Google Cloud OAuth

1. Di Google Cloud Console, buat/pilih project, aktifkan OAuth consent screen eksternal/internal sesuai organisasi, lalu isi nama aplikasi, email dukungan, dan domain produksi.
2. Buat credential **OAuth client ID** tipe **Web application**.
3. Tambahkan authorized redirect URI `<BETTER_AUTH_URL>/api/auth/callback/google`, misalnya `https://survei.example.com/api/auth/callback/google` untuk ingress satu-origin. Tambahkan URI lingkungan staging/lokal hanya bila dipakai.
4. Salin client ID/secret ke `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` di secret manager. Scope default Better Auth adalah `openid email profile`; tidak perlu scope tambahan. Kedua variabel opsional tetapi harus sepasang: kosongkan keduanya untuk menonaktifkan login Google; mengisi hanya satu sisi menggagalkan start.
5. Restart API. Login Google tidak memerlukan verifikasi email Svara kedua karena klaim `email_verified` Google divalidasi; akun dengan email yang tidak terverifikasi Google ditolak.

## Deployment

Tiga layanan terpisah: `web` (Next.js standalone), `api` (Express), dan `db` (Postgres).

```bash
docker compose build
docker compose up -d db
docker compose run --rm \
  -e BOOTSTRAP_ADMIN_EMAIL=admin@example.org \
  -e BOOTSTRAP_ADMIN_NAME=Administrator \
  -e BOOTSTRAP_ADMIN_PASSWORD='Sandi-Kuat-Dari-Secret-Manager-2026!' \
  api tsx server/scripts/bootstrap-admin.ts
docker compose up -d
```

- `db` memakai `postgres:17-alpine` dengan healthcheck dan volume `svara_pgdata`.
- Peran aplikasi `svara` dibuat oleh `docker/postgres/init/01-app-role.sh`: LOGIN, bukan superuser, tanpa CREATEDB/CREATEROLE; hanya memiliki basis data `svara`.
- `POSTGRES_PASSWORD`, `POSTGRES_USER`, dan `POSTGRES_DB` dapat dioverride; `DATABASE_URL` aplikasi dirakit dari nilai yang sama.
- `api` menjalankan `tsx server/index.ts` pada `:3001`, tanpa static hosting.
- `web` menjalankan output `standalone` Next.js pada `:3000`; guard server membaca `API_INTERNAL_URL=http://api:3001`.
- Rewrite web dibekukan saat build (`API_ORIGIN_BUILD`, default `http://api:3001`).
- Port host hanya bind ke `127.0.0.1:3000` (web), `127.0.0.1:3001` (api), dan `127.0.0.1:5432` (db); letakkan reverse proxy/TLS di depan web.
- Set `APP_ORIGIN` ke origin publik web HTTPS (boleh beberapa origin dipisah koma); selama semuanya `https://` dan `NODE_ENV=production`, cookie `Secure` dan HSTS aktif tanpa `COOKIE_SECURE`/`ENABLE_HSTS`. Isi `COOKIE_SECURE=1`/`ENABLE_HSTS=1` hanya bila TLS diterminasi di depan API dan origin web yang dilihat browser tidak tercantum sebagai `https://` di `APP_ORIGIN`; selama produksi belum HTTPS, start menulis satu baris peringatan.
- Jangan set `SEED_DEMO=1` di production; container API memakai `NODE_ENV=production` dan menolak startup.

### Ingress produksi

Pisahkan trafik di reverse proxy/load balancer:

| Path | Tujuan |
| --- | --- |
| `/api/*` | Express (`api:3001`) |
| semua path lain | Next.js (`web:3000`) |

Dengan pembagian ini Next tidak memproksikan API di produksi. Rewrite `/api/:path*` tetap ada untuk pengembangan dan deployment satu-origin; jangan mengandalkannya sebagai jalur produksi.

### Header proxy dan `TRUST_PROXY`

Express membaca `X-Forwarded-For` dan `X-Forwarded-Proto` hanya dari koneksi yang alamatnya ada di jaringan `TRUST_PROXY`, lalu memakai isi header itu apa adanya. `X-Forwarded-For` ditelusuri dari kanan, dan alamat pertama di luar jaringan itu menjadi identitas klien limiter (entri yang bukan alamat IP jatuh ke alamat koneksi). Koneksi langsung dari luar jaringan itu tetap dihitung per koneksi.

Karena itu `TRUST_PROXY` hanya aman bila semua trafik ke API melewati ingress tepercaya yang menambahkan atau menimpa kedua header. Rewrite Next tidak melakukannya: Next meneruskan `X-Forwarded-For` dan `X-Forwarded-Proto` dari klien apa adanya dan tidak menambahkan alamat yang dilihatnya. Dengan `TRUST_PROXY=loopback` di belakang rewrite Next, atau `uniquelocal` di belakang container web Docker Compose, satu klien bisa mengganti `X-Forwarded-For` di setiap permintaan dan tidak pernah kena batas percobaan masuk.

| Jalur ke API | `TRUST_PROXY` |
| --- | --- |
| Klien terhubung langsung ke API | kosong |
| Rewrite Next tanpa ingress (`pnpm dev`, `pnpm start`, Docker Compose web→api) | kosong |
| Ingress tepercaya → API, atau ingress → Next → API, dengan API menerima koneksi dari host yang sama | `loopback` |
| Ingress tepercaya → API, atau ingress → web → API, di jaringan privat seperti jaringan Docker Compose | `uniquelocal` |

- Deployment HTTPS dengan `APP_ORIGIN` yang semuanya `https://` sudah memaksa cookie `Secure`; isi `COOKIE_SECURE=1` bila origin web tidak menandai HTTPS di `APP_ORIGIN`, apa pun nilai `TRUST_PROXY`.
- Ingress paling depan sebaiknya menimpa header, mis. nginx `proxy_set_header X-Forwarded-For $remote_addr;` dan `proxy_set_header X-Forwarded-Proto $scheme;`. Bila ingress hanya menambahkan (`$proxy_add_x_forwarded_for`), klien yang alamatnya juga berada di jaringan `TRUST_PROXY`, mis. klien intranet dengan `uniquelocal`, ikut dianggap proxy dan bisa memalsukan alamatnya.
- Tanpa ingress, semua klien yang lewat rewrite Next berbagi satu alamat di limiter, mis. 600 kiriman jawaban per 10 menit dan 200 login gagal per 15 menit untuk semua pengguna di semua sekolah. Dengan ingress yang benar pun, satu sekolah biasanya tetap satu alamat; batasnya sudah memperhitungkan itu. Mengisi `TRUST_PROXY` untuk memisahkannya justru membuka pemalsuan di atas; pasang ingress bila limiter perlu menghitung per klien.
- `docker-compose.yml` tidak meneruskan `TRUST_PROXY` ke service `api`. Tambahkan sendiri hanya setelah ingress seperti di atas terpasang.

## Akun dan tautan demo

Dibuat hanya oleh `SEED_DEMO=1 pnpm db:reset` atau `SEED_DEMO=1 pnpm db:seed`. Sandi berasal dari `SEED_PASSWORD` dan tidak punya nilai bawaan. Ada enam akun, dua organisasi sintetis (`org_smk`, `org_perpus`), dan satu profil platform sintetis.

| Email | Peran | Organisasi | Cakupan awal |
| --- | --- | --- | --- |
| `creator.a@svara.local` | creator | `org_smk` | Pemilik `s_demo1`, `s_demo2`, `s_demo4` |
| `creator.b@svara.local` | creator | `org_perpus` | Pemilik `s_demo3` |
| `officer@svara.local` | creator | `org_smk` | Bukan pemilik `s_demo1`, tetapi memegang grant baca individual/ekspor/teks pada `s_demo1` |
| `orgadmin@svara.local` | org_admin | `org_smk` | Mengelola profil, anggota, undangan, dan audit `org_smk`; membaca penuh survei `org_smk` |
| `admin@svara.local` | super_admin | Tidak ada | Operasional; tidak otomatis boleh membaca jawaban |
| `suspended@svara.local` | creator (suspended) | Tidak ada | Ditolak saat masuk |

Organisasi sintetis (`seedDemoIfEmpty` di `server/seed-data.ts`):

| ID | Nama | Tipe | Notice |
| --- | --- | --- | --- |
| `org_smk` | SMK Nusantara (contoh) | `school` | `1.2` |
| `org_perpus` | Perpustakaan Kota (contoh) | `organization` | `1.2` |

Survei seed `s_demo1` (organisasi `org_smk`) memakai `consent_required='wajib_upload'`; survei seed lain `'tidak'`.

`platform_profile` berisi satu baris `id='platform'` bernama "Svara (contoh)" dengan `notice_version='2.0'`. Notice organisasi sengaja berbeda dari notice platform agar sumber notice dapat dibuktikan. Semua survei seed berada di `org_smk` atau `org_perpus`, jadi akun tanpa organisasi (super admin) hanya melihat platform profile pada `GET /org/profile`.

- `pl_demoTautanUmum1A`: tautan umum survei SMK, mode wali, pemberitahuan sintetis.
- `pl_demoTautanPrps01`: tautan umum survei perpustakaan, persetujuan diri.
- `undanganDemo01AAAAAAAAAA`: undangan satu kali; kodenya `UND-01-AKTIF`.
- Kode undangan individual juga bisa dibuka dari halaman masuk lewat "Saya memiliki kode undangan".

Token di atas adalah konstanta demo di kode seed (`server/seed-data.ts`); basis data hanya menyimpan hash-nya, sama seperti token yang diterbitkan aplikasi.

## Skrip demo

Tiga skrip memeriksa perilaku non-fungsional pada data sintetis. Semua keluaran berlabel DEMO ONLY: AC13 bukan uji kapasitas, AC15 bukan prosedur insiden, dan AC16 bukan studi lapangan. Kode `ACxx` merujuk butir penerimaan di `PRD.md`.

Demo memakai `DATABASE_URL` yang menunjuk basis data bernama test/demo (ditolak untuk nama lain) dan me-reset schema-nya. `SEED_PASSWORD` wajib diisi.

```bash
pnpm demo:ac13     # 30 kiriman paralel, 20 item, tulis docs/test-evidence/ac13-load.json
pnpm demo:ac15     # pg_dump, hapus satu respons, recreate DB, pg_restore, tulis docs/test-evidence/ac15-restore.json
pnpm demo:ac16     # tiga responden sintetis + rekonsiliasi CSV
```

### Prosedur AC15: pg_dump dan pg_restore

`pnpm demo:ac15` menjalankan `server/scripts/ac15-restore.ts`, dan skrip itu memakai `pg_dump`/`pg_restore` — bukan `VACUUM INTO` (lihat bagian "Catatan backup demo" di bawah). Skrip membuat basis data sementara sendiri bernama `svara_ac15_<hex>` di server `AC15_ADMIN_DATABASE_URL`, mengisi data sintetis (`server/seed.ts --reset` dengan `SEED_DEMO=1`), lalu menguji dump dan restore pada basis data sementara itu. Basis data yang ditunjuk `DATABASE_URL` tidak pernah diubah; pada akhir skrip basis data sementara dihapus.

```bash
export AC15_ADMIN_DATABASE_URL='postgres://postgres:postgres_admin_dev@127.0.0.1:5432/postgres'
export DATABASE_URL='postgres://svara:svara_dev_password@127.0.0.1:5432/svara_test'
pnpm demo:ac15
```

Perintah yang diuji (ganti nama basis data/berkas sesuai kebutuhan):

```bash
pg_dump --dbname="$DATABASE_URL" --format=custom --file=backup.dump
# ...basis data dibuat ulang kosong...
pg_restore --dbname="$DATABASE_URL" --clean --if-exists --no-owner --no-privileges backup.dump
```

- Default `AC15_ADMIN_DATABASE_URL` adalah `DATABASE_URL`; role tersebut butuh izin `CREATE DATABASE`.
- Bila `pg_dump`/`pg_restore` tidak ada di PATH, skrip memakai image `postgres:17-alpine` via Docker (`AC15_PG_IMAGE` untuk override).
- Restore mengembalikan isi cadangan. Penghapusan data yang diminta setelah restore harus diulang dan dicatat; restore bukan alat penghapusan permanen.
- Bukti ini tidak menguji cadangan terenkripsi, off-site, RPO/RTO, atau prosedur insiden.

### Catatan backup demo (VACUUM INTO)

Catatan ini terpisah dari prosedur AC15 di atas: `pnpm demo:ac15` tidak memakai `VACUUM INTO`. Penyebutan backup demo `VACUUM INTO` lokal adalah catatan rancangan yang tertinggal sejak sebelum runtime pindah ke PostgreSQL; tidak ada skrip di repo yang menjalankannya (satu-satunya mekanisme dump/restore yang benar-benar dijalankan adalah `pg_dump`/`pg_restore` pada bagian AC15), dan `VACUUM INTO` bukan perintah PostgreSQL. Batasannya tetap berlaku: belum ada enkripsi, penyimpanan off-site, atau uji RPO/RTO.

Angka dan keterbatasan tiap skrip ada di `docs/test-evidence/`.

## Dokumentasi

- [PRD.md](PRD.md): kebutuhan produk dan butir penerimaan `ACxx`.
- [DESIGN.md](DESIGN.md): token warna, tipografi, radius, dan spesifikasi komponen.
- [docs/test-evidence/](docs/test-evidence/): keluaran skrip demo AC13, AC15, AC16, dan tangkapan layar.

## Batasan yang disengaja

- Integrasi ke sistem lain (pengumpulan data lintas layanan) disimulasikan; tidak ada jaringan lintas layanan nyata.
- Tidak ada email, SMS, atau verifikasi identitas responden.
- Retensi, kontak pengendali, dan transfer lintas negara tetap `null` sampai pengendali menetapkannya.
- Teks kebijakan adalah template sintetis, bukan nasihat hukum.
- API wajib berjalan sebagai **satu instans**. Rate limit disimpan di memori proses, sehingga dua replika membuat setiap batas dua kali lebih longgar. Kedua berkas Compose mengunci `replicas: 1` untuk `api`; jangan memakai `--scale api=N`. Entri kedaluwarsa disapu bertahap paling sering sekali per menit: tiap panggilan memeriksa paling banyak 64 entri untuk sapuan dan 64 entri untuk mencari ruang, jadi biaya per permintaan tidak bergantung pada jumlah kunci. Tiap jenis kunci (awalan seperti `login`, `login-ip`, `consent`, `submit`) menyimpan paling banyak 50.000 kunci aktif, dan kunci lebih dari 128 karakter disimpan sebagai hash. Bila satu jenis penuh, kunci baru menggantikan entri kedaluwarsa atau entri tertua yang belum mencapai batasnya di antara 64 entri tertua; bucket yang sudah menolak tidak pernah dilepas, dan bila 64 entri itu semuanya menolak, kunci baru jenis itu ikut ditolak `429` sampai ada yang kedaluwarsa.
- Backup demo: tidak ada enkripsi, off-site, atau uji RPO/RTO. Mekanisme dump/restore yang dijalankan skrip adalah `pg_dump`/`pg_restore` (prosedur AC15); catatan `VACUUM INTO` ada di bagian "Catatan backup demo (VACUUM INTO)".
- Bukti wali tidak dapat memblokir respons yang sudah disetujui: `responses` tidak merujuk `consent_records`. Status `rejected` hanya tercatat dan diaudit.
- Retensi dijadwalkan oleh service `retention` pada deployment produksi dan juga dapat dijalankan manual dengan `pnpm retention:all`. Ketika `purgeExpiredResponses` dijalankan, berkas bukti wali yang masuk masa hapus dibersihkan lewat adapter penyimpanan; volume `svara_guardian_evidence` tetap perlu dipantau kapasitasnya seperti volume produksi lain.

## Lisensi

Repo ini belum menyertakan lisensi. Semua hak dipegang pemilik repo sampai lisensi ditambahkan. Asal dan lisensi gambar, ikon, dan font dicatat di [docs/aset-dan-lisensi.md](docs/aset-dan-lisensi.md).
