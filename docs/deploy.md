# Deploy produksi Svara: VPS Hostinger + Cloudflare

Dokumen ini menyiapkan deployment satu VPS dengan Docker Compose: `db` PostgreSQL, `api` Express, `web` Next.js, `proxy` Caddy, scheduler retensi, dan backup harian terenkripsi ke Cloudflare R2. Hanya port **80/tcp** dan **443/tcp** yang dipublikasi; database, API, dan web tidak dibuka ke host publik.
Bila VPS sudah memakai Caddy sistem (mis. esalab), lewati service `proxy` dan ikuti bagian 17.

Arsitektur ringkas:

```text
browser -> Cloudflare proxy (SSL Full strict) -> Caddy :80/:443
                                          -> web:3000
                                          -> /api/* -> api:3001 -> db:5432
backup sidecar -> pg_dump -> age encrypt -> R2 bucket privat
retention scheduler -> anonimisasi permintaan data + purge retensi respons
```

Migrasi SQL berjalan otomatis saat `api` start, sebelum server menerima permintaan. Runner migrasi memakai advisory lock PostgreSQL dan satu transaksi per file, jadi aman dijalankan ulang dan tidak dijalankan paralel oleh proses lain. Service `retention` menunggu `api` sehat supaya migrasi selesai lebih dulu.

## 1. Prasyarat

- VPS Hostinger Ubuntu 24.04 LTS atau Debian 12/13 dengan akses sudo.
- Domain yang dikelola di DNS Cloudflare.
- Akun Cloudflare dengan R2 aktif.
- Akun Resend dan domain pengirim.
- Google Cloud OAuth client (opsional).
- Repository ini tersedia di VPS, misalnya clone ke `/opt/svara-app`.

> Semua rahasia hanya berada di `deploy/.env` atau secret manager. Jangan commit file itu, sertifikat private key, maupun output backup.

## 2. Siapkan VPS

### 2.1 Buat user admin dan SSH key

Di VPS sebagai root atau user sudo:

```bash
adduser deploy
usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh
cp ~/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys
chown -R deploy:deploy /home/deploy/.ssh
chmod 700 /home/deploy/.ssh
chmod 600 /home/deploy/.ssh/authorized_keys
```

Uji login SSH sebagai `deploy` dari terminal lain sebelum mematikan password login. Setelah yakin, di `/etc/ssh/sshd_config` atau file drop-in:

```text
PasswordAuthentication no
PermitRootLogin no
```

Reload SSH:

```bash
sudo systemctl reload ssh
```

### 2.2 Update otomatis dan firewall

```bash
sudo apt update
sudo apt upgrade -y
sudo apt install -y unattended-upgrades ufw ca-certificates curl gnupg
sudo dpkg-reconfigure --priority=low unattended-upgrades

sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp comment 'SSH'
sudo ufw allow 80/tcp comment 'HTTP Cloudflare'
sudo ufw allow 443/tcp comment 'HTTPS Cloudflare'
sudo ufw enable
sudo ufw status verbose
```

Hostinger juga memiliki firewall panel bila disediakan. Batasi inbound di sana ke 22/80/443. Untuk hardening tambahan, port 80/443 dapat dibatasi hanya ke range resmi Cloudflare (<https://www.cloudflare.com/ips/>); pastikan daftar diperbarui saat Cloudflare berubah.

### 2.3 Pasang Docker Engine dan Compose plugin

Ikuti repository resmi Docker:

```bash
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker deploy
```

Logout-login lagi, lalu uji:

```bash
docker version
docker compose version
```

### 2.4 Ambil kode

```bash
sudo mkdir -p /opt/svara-app
sudo chown deploy:deploy /opt/svara-app
git clone https://github.com/arbilaksmana/svara-app.git /opt/svara-app
cd /opt/svara-app
```

## 3. Siapkan Cloudflare

### 3.1 Nameserver dan DNS

1. Di dashboard Cloudflare, tambahkan domain dan ubah nameserver di Hostinger/registrar ke nameserver Cloudflare.
2. Tunggu status zone aktif.
3. Buat record `A` untuk hostname aplikasi, misalnya `survei.example.com`, menunjuk IP publik VPS. Aktifkan **Proxied** (awan oranye).
4. Bila VPS memakai IPv6, boleh menambah `AAAA` dengan proxy aktif.

### 3.2 SSL Full (strict) dan Origin Certificate

1. Buka **SSL/TLS -> Overview**.
2. Pilih mode **Full (strict)**. Jangan memakai Flexible.
3. Buka **SSL/TLS -> Origin Server -> Create Certificate**.
4. Pilih hostnames yang mencakup domain aplikasi, misalnya `survei.example.com` atau wildcard zone.
5. Simpan:
   - certificate PEM sebagai `/opt/svara-app/deploy/certs/origin.pem`
   - private key sebagai `/opt/svara-app/deploy/certs/origin.key`
6. Set permission:

```bash
cd /opt/svara-app
chmod 600 deploy/certs/origin.key
chmod 644 deploy/certs/origin.pem
ls -l deploy/certs
```

Origin certificate hanya dipercaya Cloudflare, bukan browser langsung. Catat tanggal kedaluwarsa; Cloudflare tidak selalu mengirim notifikasi expiry untuk origin certificate.

### 3.3 R2 bucket dan access key

1. Buka **R2 -> Create bucket**. Buat dua bucket privat, misalnya:
   - `svara-private` untuk file aplikasi
   - `svara-backups` untuk backup database
2. Jangan aktifkan public access.
3. Buat token/API key R2 dengan permission Object Read & Write. Catat `Access Key ID`, `Secret Access Key`, dan `Account ID`. Paling aman: satu token aplikasi hanya untuk bucket aplikasi dan satu token backup hanya untuk bucket backup (`BACKUP_S3_ACCESS_KEY_ID`/`BACKUP_S3_SECRET_ACCESS_KEY`); bila kolom backup kosong, token aplikasi dipakai sebagai fallback.
4. Endpoint R2 berbentuk `https://ACCOUNT_ID.r2.cloudflarestorage.com`.
5. Opsional tetapi dianjurkan: di bucket backup, pasang object lifecycle expiration sesuai retensi (misalnya 31-35 hari) sebagai lapisan tambahan selain penghapusan oleh job backup.

## 4. Siapkan Resend

1. Tambahkan domain pengirim di Resend, misalnya `survei.example.com` atau subdomain `mail.example.com` sesuai panduan Resend.
2. Buat DNS record SPF/DKIM yang diminta Resend di Cloudflare. Untuk record yang hanya dipakai mail, biarkan **DNS only**; jangan proxy record MX/TXT.
3. Tunggu status domain terverifikasi.
4. Buat API key Resend dengan izin mengirim email.
5. Isi nanti:
   - `SMTP_HOST=smtp.resend.com`
   - `SMTP_PORT=587`
   - `SMTP_USER=resend`
   - `SMTP_PASS=<api-key-resend>`
   - `SMTP_FROM=Svara <alamat@domain-terverifikasi>`

## 5. Siapkan Google OAuth (opsional)

1. Di Google Cloud Console, buat/pilih project dan konfigurasikan OAuth consent screen.
2. Buat credential **OAuth client ID** tipe **Web application**.
3. Tambahkan redirect URI:

```text
https://DOMAIN-ANDA/api/auth/callback/google
```

4. Isi `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` sepasang. Kosongkan keduanya bila login Google tidak dipakai.

## 6. Isi konfigurasi deploy

```bash
cd /opt/svara-app
deploy/scripts/generate-secrets.sh
nano deploy/.env
```

`generate-secrets.sh` mengisi nilai acak untuk password Postgres, Better Auth, public link key, password bootstrap, dan pasangan kunci age backup. Nilai tidak ditampilkan di terminal. Pindahkan `BACKUP_AGE_SECRET_KEY` ke password manager/offline dan kosongkan nilainya pada `.env` serta environment deploy sebelum membuat container: job backup hanya perlu `BACKUP_AGE_PUBLIC_KEY`. Jika identity sudah pernah dipasang pada container berjalan, jadwalkan recreate setelah memastikan salinan offline cocok dan bisa memulihkan backup lama. Jangan tampilkan nilainya saat memeriksa konfigurasi.

Lengkapi minimal:

```text
DOMAIN=survei.example.com
APP_ORIGIN=https://survei.example.com
BETTER_AUTH_URL=https://survei.example.com
SMTP_PASS=...
SMTP_FROM=Svara <survei@example.com>
S3_ENDPOINT=https://ACCOUNT_ID.r2.cloudflarestorage.com
S3_BUCKET=svara-private
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
BACKUP_S3_BUCKET=svara-backups
BOOTSTRAP_ADMIN_EMAIL=admin@example.com
```

Pastikan `DATABASE_URL` tetap cocok dengan `APP_DB_USER`, `APP_DB_PASSWORD`, dan `APP_DB_NAME`. Script generator sudah menyamakannya; bila mengganti manual, password di URL harus di-URL-encode.

### 6.1 Pemeriksaan env saat start

`api` memeriksa konfigurasi sebelum menerima permintaan. Kegagalan berhenti cepat dengan pesan yang hanya menyebut nama variabel, tidak pernah nilainya:

| Variabel | Wajib | Perilaku bermasalah |
| --- | --- | --- |
| `DATABASE_URL` | ya | start berhenti: `DATABASE_URL wajib diisi` |
| `BETTER_AUTH_SECRET` | ya (produksi) | berhenti bila kosong, < 32 karakter, atau nilai development |
| `BETTER_AUTH_URL` / `APP_ORIGIN` | salah satu (produksi) | berhenti bila keduanya kosong |
| `PUBLIC_LINK_TOKEN_KEY` | ya (produksi) | berhenti bila kosong atau bukan 32 byte base64 |
| `STORAGE_DRIVER=s3` → `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | ya bila driver s3 | berhenti dan menyebut variabel yang kosong |
| `SESSION_TTL_HOURS` | tidak | berhenti bila diisi di luar 1-168 |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | tidak | berhenti bila hanya satu diisi |
| `SMTP_*` | tidak | **tidak** berhenti: email nonaktif, satu peringatan di log, antrean menumpuk |

Bila log menampilkan `[email] email nonaktif: ...`, lengkapi SMTP lalu `up -d api`; antrean yang sudah tersimpan akan dikirim ulang.

Konfirmasi permission:

```bash
chmod 600 deploy/.env
ls -l deploy/.env
```

## 7. Build dan jalankan

```bash
cd /opt/svara-app
docker compose --env-file deploy/.env -f deploy/compose.prod.yml build
docker compose --env-file deploy/.env -f deploy/compose.prod.yml up -d
docker compose --env-file deploy/.env -f deploy/compose.prod.yml ps
```

Cek log awal:

```bash
docker compose --env-file deploy/.env -f deploy/compose.prod.yml logs --tail=100 db api web proxy backup retention
```

`api` harus menunjukkan migrasi berjalan/selesai lalu `Svara berjalan`. `backup` hanya menjalankan scheduler; backup pertama mengikuti `BACKUP_SCHEDULE` (default 03:00 UTC).

### Mengganti `APP_DB_PASSWORD` pada instalasi yang sudah berjalan

Password Postgres hanya dipasang sekali oleh script init saat volume `svara_pgdata` masih kosong. Mengganti `APP_DB_PASSWORD` di `deploy/.env` pada volume yang sudah terinisialisasi **tidak** mengubah password di dalam database — `api` akan crash-loop dengan `password authentication failed for user svara`. Untuk merotasi password dengan benar, ubah dulu password di dalam database, baru samakan di `.env`:

```bash
docker compose --env-file deploy/.env -f deploy/compose.prod.yml exec db \
  psql -U postgres -c "ALTER ROLE svara PASSWORD 'PASSWORD-BARU';"
```

Setelah itu perbarui `APP_DB_PASSWORD` dan `DATABASE_URL` di `deploy/.env` (password di URL wajib di-URL-encode), lalu `up -d` ulang. Pada instalasi uji yang belum berisi data, alternatifnya adalah `down -v` lalu `up -d` — volume dibuat ulang dari awal dan script init berjalan lagi. Jangan lakukan `down -v` pada instalasi yang berisi data nyata.

## 8. Bootstrap admin pertama

Setelah `api` healthy, jalankan service one-off:

```bash
docker compose --env-file deploy/.env -f deploy/compose.prod.yml --profile manual run --rm bootstrap
```

Perintah ini membaca `BOOTSTRAP_ADMIN_*` dari `deploy/.env` lewat service `bootstrap` saja; password admin tidak dipasang permanen di container `api`. Script idempoten: menjalankan ulang tidak menimpa akun super admin yang sudah ada. Bila `BOOTSTRAP_ORGANIZATION_*` diisi, organisasi pertama dan `org_admin` ikut dibuat.

Setelah login pertama berhasil, pertimbangkan mengosongkan `BOOTSTRAP_ADMIN_PASSWORD` dari `deploy/.env` dan menyimpannya hanya di password manager.

## 8.1 Survei kepuasan platform (opsional)

`FEEDBACK_SURVEY_TOKEN` menunjuk satu survei yang berperan sebagai survei kepuasan platform:

1. Buat (atau pilih) survei kepuasan — misalnya "Survei Kemudahan Penggunaan Sistem" — dan terbitkan.
2. Buka tab **Bagikan** survei itu, salin bagian token dari tautan umumnya (potongan setelah `/s/`, misalnya `pl_AbCdEf`).
3. Isi `FEEDBACK_SURVEY_TOKEN=pl_AbCdEf` di `deploy/.env` (dibaca service `web`), lalu terapkan: `docker compose --env-file deploy/.env -f deploy/compose.prod.yml up -d --force-recreate web`.

Efeknya:

- Tombol **Lihat contoh formulir** di landing mengarah ke survei ini (tanpa env, tetap ke formulir demo lokal).
- Lima detik setelah bukti pengiriman baru tampil, responden mendapat undangan survei kepuasan yang bisa dilewati. Undangan tidak muncul untuk bukti lama atau setelah survei kepuasan itu sendiri.
- Tombol **Lanjut** membuka survei kepuasan di tab baru. Peraturan persetujuan survei tetap berlaku. Nama dan email dari survei sebelumnya, bila ada, baru dimasukkan ke formulir setelah responden menyetujui penggunaan data.

## 9. Verifikasi produksi

Dari laptop/operator:

```bash
curl -fsS https://DOMAIN-ANDA/api/v1/health
curl -I https://DOMAIN-ANDA/auth/login
```

Hasil yang diharapkan: health HTTP 200 dengan `data.ok=true`, login HTTP 200, HTTP redirect ke HTTPS, cookie sesi `Secure`, dan HSTS ada pada respons HTTPS bila `ENABLE_HSTS=1`. Uji browser: login admin, siapkan creator/organisasi sesuai prosedur, lalu buat survei uji.

## 10. Backup harian

Service `backup` menjalankan supercronic. Jadwal default `0 3 * * *` UTC. Alur job: `pg_dump` custom `--compress=9 --no-owner --no-privileges`, enkripsi age ke `BACKUP_AGE_PUBLIC_KEY`, upload ke R2, verifikasi `head-object`, lalu hapus objek di prefix backup yang lebih tua dari `BACKUP_RETENTION_DAYS`.

Jalankan backup manual pertama:

```bash
docker compose --env-file deploy/.env -f deploy/compose.prod.yml exec backup svara-backup
docker compose --env-file deploy/.env -f deploy/compose.prod.yml logs --tail=50 backup
```

Log sukses memuat ukuran, hash SHA-256, key objek, dan jumlah objek retensi yang dihapus. Log tidak memuat isi database atau rahasia. `head-object` membuktikan objek ada, bukan bahwa isinya bisa dipulihkan. Untuk menyiapkan rollback, catat URI objek **pra-update**, waktu snapshot, ukuran, hash, dan SHA aplikasi yang memakai skema tersebut. Di esalab gunakan project dan kedua file Compose di bagian 17.3 juga untuk backup manual.

## 11. Latihan restore wajib sebelum data nyata

Gunakan PostgreSQL yang kompatibel dan database baru yang kosong, terisolasi dari layanan aktif. Jangan mengosongkan skema atau volume yang sedang dipakai. Gunakan data sintetis untuk latihan rutin; penggunaan backup produksi untuk latihan membutuhkan persetujuan dan lingkungan dengan perlindungan data produksi.

### 11.1 Siapkan data uji

Login sebagai admin/creator, buat survei uji dan/atau satu respons, lalu jalankan backup manual. Catat key objek dari log, misalnya:

```text
postgres-backups/2026/12/08/svara-postgres-20261208T030000Z.dump.age
```

### 11.2 Siapkan target baru

Provision database kosong dari `template0` dan role aplikasi non-superuser sesuai `docker/postgres/init/01-app-role.sh` (termasuk izin pada skema `public`). Tahan semua writer sampai restore selesai. Dari host restore tepercaya, periksa host, nama database, role, dan bahwa target benar-benar kosong, bukan sekadar berbeda namanya dari database aktif. Jangan buka port database ke internet untuk latihan atau pemulihan.

### 11.3 Restore dari R2

Di mesin restore tepercaya, gunakan kredensial pembaca terbatas pada bucket backup privat. Ambil objek `.dump.age` yang tepat, lalu cocokkan `ContentLength` dan metadata `sha256` dari `head-object` dengan ukuran dan hash pada log backup. Verifikasi juga hash file yang diunduh. Bila objek, ukuran, atau hash tidak cocok, jangan lanjut.

Jalankan `restore.sh` dari checkout tooling yang sudah diverifikasi, dengan `age` dan klien PostgreSQL yang kompatibel. Isi `BACKUP_FILE` (path absolut unduhan terenkripsi) dan `BACKUP_SHA256` (hash dari catatan backup yang telah dicocokkan dengan metadata). Gunakan ruang sementara privat untuk plaintext yang dibuat script; periksa kapasitas untuk dump terenkripsi dan hasil dekripsi.

```bash
(
  set +x
  set -euo pipefail
  umask 077
  printf '%s  %s\n' "$BACKUP_SHA256" "$BACKUP_FILE" | sha256sum -c -
  read -rsp 'DATABASE_URL target kosong: ' DATABASE_URL; printf '\n'
  read -rsp 'Identity age dari penyimpanan rahasia: ' BACKUP_AGE_SECRET_KEY; printf '\n'
  export DATABASE_URL BACKUP_AGE_SECRET_KEY
  sh deploy/scripts/restore.sh "$BACKUP_FILE"
)
```

Jangan simpan identity age di `deploy/.env`, container backup harian, VPS esalab, atau log. Jangan ubah izin bucket, retensi, enkripsi, atau pemeriksaan target kosong demi restore. Script menolak target yang sudah berisi tabel `public`, mendekripsi dan memeriksa arsip custom sebelum write, dan berhenti jika `pg_restore` gagal. Bila restore parsial, pertahankan database sumber dan mulai dengan target kosong lain setelah penyebabnya diketahui; jangan meneruskan atau menimpa target parsial.

### 11.4 Nyalakan dan cocokkan data

Arahkan **stack latihan** versi yang cocok ke database hasil restore, lalu cek health HTTP 200, login, survei, respons contoh, dan riwayat `schema_migrations`. Health saja bukan bukti data pulih. Backup ini hanya mencakup PostgreSQL: cek juga sampel objek yang dirujuk database (misalnya bukti persetujuan), tanpa mengubah bucket aplikasi. Catat waktu snapshot, waktu pemulihan, hasil cek data, serta RPO/RTO aktual latihan. Ulangi setelah perubahan besar backup/restore.

## 12. Job retensi data

Service `retention` berjalan harian pada `RETENTION_RUN_AT_UTC_HOUR` UTC. Ia menjalankan dua hal:

- `anonymizeExpiredDataRequests`: anonimisasi permintaan data lebih tua dari `DATA_REQUEST_RETENTION_DAYS`.
- `purgeExpiredResponses`: menghapus `responses` dan `consent_records` yang melampaui `retention_days` pada organisasi/platform, sekaligus menghapus objek bukti persetujuan dari object storage yang sama dengan API; kegagalan objek diantrekan untuk retry. Nilai `NULL` atau `0` berarti tidak ada penghapusan otomatis.

Log hasil:

```bash
docker compose --env-file deploy/.env -f deploy/compose.prod.yml logs retention
```

Uji manual tanpa menunggu jadwal:

```bash
docker compose --env-file deploy/.env -f deploy/compose.prod.yml exec retention tsx server/scripts/run-retention.ts
```

Job menulis hitungan per scope dan audit aplikasi, bukan isi data pribadi.

## 13. Pemantauan dan log

### 13.1 Uptime monitor gratis

Buat monitor HTTP(S) di UptimeRobot atau Better Stack:

- URL: `https://DOMAIN-ANDA/api/v1/health`
- interval: 1-5 menit
- expected status: 200
- keyword opsional: `"ok":true`
- alert email/Telegram/Slack sesuai provider

Endpoint ini memeriksa query database (`SELECT 1`), sehingga lebih bermakna daripada hanya memeriksa halaman web. Endpoint yang sama dipakai healthcheck container, jadi sengaja tidak memeriksa storage atau email.

### 13.2 Pemeriksaan mendalam: storage, disk, dan antrean email

`GET /api/v1/health/detail` menemukan gangguan yang tidak terlihat dari 13.1. Endpoint ini hanya aktif bila `HEALTH_CHECK_TOKEN` (minimal 32 karakter) diisi di `deploy/.env`. Tanpa token yang cocok jawabannya sama dengan alamat API yang tidak ada (401 untuk pengunjung tanpa sesi).

| Bagian | `gagal` bila |
| --- | --- |
| `database` | `SELECT 1` gagal atau tidak selesai dalam 8 detik |
| `storage` | berkas uji kecil tidak bisa ditulis, dibaca, lalu dihapus di object storage atau volume lokal |
| `disk` | ruang kosong volume aplikasi di bawah `HEALTH_DISK_MIN_FREE_PERCENT` (default 10). Volume Docker berada di disk host, jadi ini juga menggambarkan disk database |
| `email` | ada 5 email atau lebih yang gagal permanen dalam 24 jam, atau ada email yang menunggu lebih dari satu jam (SMTP mati atau kuota harian habis) |

Semua sehat dijawab 200, selain itu 503. Respons hanya memuat `ok`/`gagal` per bagian; sebabnya ada di log `api` dengan awalan `[health]`. Hasil disimpan 60 detik, sehingga permintaan yang lebih sering tidak menambah beban storage.

Aktifkan:

```bash
openssl rand -hex 32          # isi hasilnya ke HEALTH_CHECK_TOKEN di deploy/.env
docker compose --env-file deploy/.env -f deploy/compose.prod.yml up -d api
```

Pasang monitor kedua di layanan yang mendukung header permintaan khusus (mis. Better Stack), interval 5 menit, expected status 200:

- URL: `https://DOMAIN-ANDA/api/v1/health/detail`
- header: `Authorization: Bearer <HEALTH_CHECK_TOKEN>`

Uji dari VPS tanpa menaruh token di argumen perintah:

```bash
sed -n 's/^HEALTH_CHECK_TOKEN=/Authorization: Bearer /p' deploy/.env | curl -sS -H @- https://DOMAIN-ANDA/api/v1/health/detail
```

Jangan mengganti healthcheck container dengan endpoint ini: gangguan storage atau SMTP akan membuat deploy dan container dianggap gagal.

### 13.3 Log container

Semua service memakai `json-file` dengan rotasi `max-size=10m`, `max-file=3` sehingga log tidak memenuhi disk tanpa batas.

```bash
docker compose --env-file deploy/.env -f deploy/compose.prod.yml logs --tail=100 api
docker compose --env-file deploy/.env -f deploy/compose.prod.yml logs --tail=100 web
docker compose --env-file deploy/.env -f deploy/compose.prod.yml logs --tail=100 proxy
docker compose --env-file deploy/.env -f deploy/compose.prod.yml logs --tail=100 backup retention
```

### 13.4 Notifikasi server mati

Aktifkan notifikasi VPS di panel Hostinger bila tersedia. Uptime monitor eksternal memberi alert saat VPS, jaringan, Cloudflare origin, Caddy, API, atau database mati. Pemeriksaan mendalam di 13.2 ikut memperingatkan saat disk hampir penuh. Tanpa itu, periksa berkala:

```bash
df -h
docker system df
```

### 13.5 API hanya boleh satu instans

Pembatas percobaan API (login, kode undangan, persetujuan, kirim respons, ekspor, permintaan data) tersimpan di memori proses, bukan di database. Bila `api` digandakan, setiap replika punya hitungan sendiri: dua replika membuat batas tebak sandi dua kali lebih longgar.

- `deploy/compose.prod.yml` mengunci `replicas: 1`. Jangan memakai `docker compose up --scale api=2` atau menjalankan container `api` kedua di belakang proxy yang sama.
- Bila beban naik, perbesar CPU/memori VPS atau `PG_POOL_MAX`, bukan jumlah instans.
- Menjalankan lebih dari satu instans baru aman setelah hitungan dipindahkan ke penyimpanan bersama.

## 14. Update versi aplikasi

### Auto-deploy (bawaan sejak workflow `deploy.yml`) — model pull

Push ke `main` yang lulus CI otomatis terdeploy ke produksi; push ke branch `staging` otomatis terdeploy ke staging. Tidak ada langkah manual. Arsitekturnya **pull**: watcher `deploy/scripts/deploy-watch.sh` berjalan tiap menit lewat cron di VPS dan memeriksa ref GitHub — tidak ada koneksi masuk ke VPS yang dibutuhkan sama sekali (tahan filtering jaringan upstream; koneksi keluar ke github.com sudah cukup). Rantai keamanannya:

- Produksi hanya men-deploy commit yang lulus CI: workflow `deploy.yml` (terpicu `workflow_run` CI success di `main`) menyalin sha yang hijau ke branch `deploy/production` memakai `GITHUB_TOKEN` bawaan — tanpa secret tambahan, tanpa kunci SSH. Watcher produksi hanya mengikuti ref itu, sehingga kode gagal tes tidak pernah terdeploy.
- Staging tidak bergerbang: watcher mengikuti `refs/heads/staging` langsung.
- `deploy/scripts/deploy-production.sh`: posisikan repo di sha target → backup pra-update → build → `up -d` → tunggu `api` dan `web` sehat serta layanan lain (`db`, `retention`, `backup`, dan `proxy` bila profilnya aktif) berjalan tanpa restart selama 15 detik (`deploy/scripts/tunggu-layanan.sh`, batas 3 menit; gagal = deploy dianggap gagal). `deploy/scripts/deploy-staging.sh` sama tanpa backup, dan hanya mewajibkan `api`, `web`, `retention`, `db`.
- Watcher memakai `flock` (deploy tidak pernah tumpang tindih), menyalin script ke `/tmp` sebelum menjalankannya (git reset dapat mengubah script yang sedang dibaca bash), dan tidak mencoba ulang sha yang sama sebelum 15 menit setelah kegagalan. Log di `/var/log/svara-deploy-watch.log`; sha terdeploy tercatat di `/var/lib/svara-deployed-<nama>`.
- Kegagalan deploy tidak terlihat sebagai silang merah di GitHub. Aktifkan kabar email di bawah, atau pantau `/var/log/svara-deploy-watch.log` di VPS.
- Peninggalan jalur darurat: kunci SSH forced-command (`/opt/deploy-dispatch.sh`) tetap terpasang di VPS dan bisa memicu deploy manual dari luar bila watcher bermasalah.

#### Kabar email saat deploy gagal

Isi `DEPLOY_ALERT_TO` di `/opt/svara/deploy/.env` dengan satu atau beberapa alamat dipisah koma. Watcher mengirim lewat `SMTP_*` di berkas yang sama, untuk produksi dan staging sekaligus. Tidak perlu memulai ulang apa pun; watcher membacanya pada menit berikutnya. Kosongkan untuk mematikan.

| Kejadian | Email |
| --- | --- |
| Deploy gagal, atau skrip deploy tidak ada di commit target | satu per commit per lingkungan; percobaan ulang tiap 15 menit tidak mengirim lagi |
| Watcher gagal mengambil kode dari GitHub selama 30 menit | satu per gangguan |
| Deploy atau pengambilan kode berhasil lagi | satu |

Pengiriman berjalan di latar belakang dengan batas 20 detik dan tidak memengaruhi deploy. Kiriman yang gagal dicatat di log (hanya kode keluar `curl`) dan dicoba lagi 15 menit kemudian. Status kabar ada di `/var/run/svara-alert-*`, jadi setelah VPS reboot commit yang masih gagal bisa dikabarkan sekali lagi. Kabar ini memakai kuota Resend yang sama, tetapi tidak dihitung di `EMAIL_DAILY_LIMIT`. Watcher yang tidak berjalan sama sekali (cron mati, VPS mati) tidak bisa mengirim kabar; itu tugas uptime monitor di bagian 13.

Uji setelan SMTP dari VPS tanpa menunggu kegagalan:

```bash
bash /opt/svara-staging/deploy/scripts/deploy-watch.sh --uji-kabar
```

Prosedur manual di bawah tetap berlaku sebagai cadangan bila auto-deploy tidak tersedia (mis. GitHub Actions down). Untuk rollback produksi esalab gunakan bagian 15; jangan gunakan `git pull` dari `main` untuk memilih versi pemulihan.

### Update manual (cadangan)

Ambil backup manual tepat sebelum update:

```bash
cd /opt/svara-app
docker compose --env-file deploy/.env -f deploy/compose.prod.yml exec backup svara-backup

git fetch --all --prune
git checkout main
git pull --ff-only
docker compose --env-file deploy/.env -f deploy/compose.prod.yml build
docker compose --env-file deploy/.env -f deploy/compose.prod.yml up -d
docker compose --env-file deploy/.env -f deploy/compose.prod.yml ps
curl -fsS https://DOMAIN-ANDA/api/v1/health
```

Migrasi berjalan otomatis saat API start. Periksa log `api` setelah update sebelum membuka layanan untuk pengguna.

## 15. Rollback

Bagian ini untuk produksi esalab (`/opt/svara`, project `svara-prod`, Caddy sistem). **Jangan hanya checkout SHA lama**: watcher membandingkan `origin/deploy/production` dengan `/var/lib/svara-deployed-production`, bukan dengan `HEAD` atau image live. Jika ref masih menunjuk kandidat gagal, watcher akan mencoba lagi begitu cooldown 15 menit habis. Bahkan marker yang masih menunjuk SHA lama belum membuktikan layanan lama masih berjalan.

### 15.1 Tahan semua pemicu deploy

1. Tetapkan PIC insiden. Simpan lalu nonaktifkan entri cron/timer watcher yang benar (cek akun pemilik, termasuk root dan crontab sistem). Pause ini harus bertahan jika sesi operator putus atau host reboot. Watcher ini juga menangani staging; beri tahu operator staging. Jangan menonaktifkan scheduler backup sebagai pengganti menahan watcher.
2. Tahan juga jalur SSH `/opt/deploy-dispatch.sh` dan deploy manual lain. Nonaktifkan publisher GitHub Actions **Deploy** dan batalkan/drain run yang antre atau berjalan sebelum menyentuh ref. Jangan rerun CI/Deploy untuk kandidat gagal. Publisher dapat menimpa ref meskipun watcher sedang ditahan.
3. Di shell rollback pada VPS, dengan akun yang berwenang, ambil **lock yang sama** setelah jadwal dinonaktifkan. Tunggu watcher yang sedang jalan selesai; jangan membunuh deploy yang sedang build atau migrasi. Jika lock tidak didapat, berhenti. Tahan lock hingga sinkronisasi selesai; jangan hapus file lock.

```bash
exec 9>>/var/run/svara-deploy-watch.lock
flock -x -w 600 9 || exit 1
cd /opt/svara
DC=(docker compose -p svara-prod --env-file deploy/.env
    -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml)
"${DC[@]}" ps
```

Catat SHA penuh kandidat, SHA penuh rilis yang diketahui sehat, nilai ref remote **saat dibekukan**, marker, image yang berjalan, status Compose, dan log insiden. Cocokkan rilis sehat dengan bukti deploy sebelumnya; jangan menebak dari `HEAD~1` atau marker saja. Set variabel shell `GOOD_SHA` ke SHA penuh rilis sehat tersebut. Pastikan checkout bersih dan commit tersedia lokal (clone dangkal mungkin perlu fetch SHA yang disetujui). Cek project, override, port loopback, serta konfigurasi rilis lama sebelum build.

### 15.2 Tentukan apakah data juga harus dipulihkan

- **Kode saja:** pastikan skema, checksum/riwayat `schema_migrations`, dan data yang sudah ditulis kandidat masih kompatibel dengan rilis lama. Keberadaan migrasi baru tidak selalu membuat API menolak start; jangan mengandalkan health untuk menilai kompatibilitas. Pertahankan database dan backup aktif.
- **Migrasi 051/052 (teks survei per versi):** aman untuk rollback kode satu rilis tanpa memulihkan data. Kolom baru boleh kosong dan rilis lama mengabaikannya. Selama rilis lama berjalan, perubahan judul, tujuan, sebutan objek, dan petunjuk kembali langsung tampil ke responden. Setelah rilis baru dipasang lagi, versi yang sudah punya teks sendiri menampilkan teks itu; perubahan dari masa rollback menjadi draf saat pembuat menyimpan survei dan tampil setelah diterbitkan.
- **Rollback data:** jika kompatibilitas tidak bisa dipastikan, jangan nyalakan rilis lama pada skema kandidat. Tahan trafik dan writer (`web`, `api`, `retention`, serta writer eksternal). Pertahankan database/volume sumber dan, bila layak, simpan backup insiden terenkripsi terpisah; itu bukan pengganti backup pra-update. Cocokkan bukti backup pra-update dengan rilis sehat, uji restore menurut bagian 11, dan dapatkan persetujuan cutover/RPO untuk perubahan yang terjadi setelah snapshot. Cek dampak pada objek R2 dan penghapusan/permintaan data yang harus direkonsiliasi.
- Restore ke **database baru yang kosong** dari mesin tepercaya, bukan dengan `DROP`, `down -v`, atau menimpa database aktif. Gunakan jalur privat yang disetujui; jika akses privat, backup yang valid, atau identity age belum tersedia, eskalasi dan tetap tahan watcher. Setelah restore tervalidasi, arahkan konfigurasi `DATABASE_URL` yang sama untuk API, retensi, dan backup ke database pulih. Koordinasikan job backup saat ganti target dan pastikan scheduler tidak lagi membaca database lama. Jangan pindahkan identity age ke host atau ubah akses bucket untuk memudahkan cutover.

### 15.3 Jalankan dan verifikasi rilis pulih

Masih dalam shell ber-lock, checkout **SHA sehat yang sudah diverifikasi**. Perintah berikut tidak memakai deploy script kandidat atau menarik `main`. Jika salah satu gagal, pertahankan hold dan jangan tulis marker. Gunakan image rilis yang tervalidasi bila rebuild rilis lama tidak dapat direproduksi.

```bash
git checkout --detach "$GOOD_SHA" &&
  "${DC[@]}" build api web &&
  "${DC[@]}" up -d --no-build --wait --wait-timeout 180 db api web &&
  "${DC[@]}" ps
```

Verifikasi image/container sesuai rilis, API dan web sehat, serta log migrasi tidak menunjukkan kegagalan. Cek health lewat loopback pada port web yang benar dan lewat domain publik, lalu uji login dan alur yang memicu insiden. Untuk rollback data, cocokkan data/migrasi dan pastikan backup dan retensi memakai target pulih sebelum menjalankannya kembali. Pastikan `backup` dan `retention` berjalan sehat dengan konfigurasi yang benar; verifikasi cadence dan objek backup berikutnya. Jangan aktifkan container `proxy` pada jalur esalab.

### 15.4 Selaraskan ref dan status sebelum melepas watcher

Setelah verifikasi rilis, pemilik repo yang berwenang harus mengarahkan **hanya** `refs/heads/deploy/production` ke `GOOD_SHA`, dengan persetujuan insiden dan lease terhadap SHA remote yang dicatat saat freeze. Jangan ubah `main`, hapus branch sebagai jalan pintas, atau gunakan force tanpa lease. Jika lease gagal, ref tidak bisa diubah, atau publisher tidak bisa dipastikan diam, tetap tahan watcher dan eskalasi.

Masih dengan lock dipegang dan publisher tetap nonaktif, jalankan blok berikut. Sukses hanya jika SHA penuh rilis, `HEAD`, ref lokal hasil fetch, dan ref remote sama. Catat status deploy dengan penulisan atomik dan hapus **hanya** penanda gagal produksi setelah semua pemeriksaan lolos. Jalankan sebagai pemilik marker watcher atau pastikan marker baru dapat dibaca dan ditulis oleh akun watcher.

<!-- rollback-resume-gate -->
```bash
(
  set -euo pipefail
  cd /opt/svara
  ref=refs/heads/deploy/production
  tracking=refs/remotes/origin/deploy/production
  [[ "$(git rev-parse --verify "$GOOD_SHA^{commit}")" == "$GOOD_SHA" ]]
  [[ "$(git rev-parse HEAD)" == "$GOOD_SHA" ]]
  git fetch --no-tags origin "+$ref:$tracking"
  if [[ "$(git rev-parse "$tracking")" != "$GOOD_SHA" ||
        "$(git ls-remote --exit-code origin "$ref")" != "$GOOD_SHA"$'\t'"$ref" ]]; then
    echo 'STOP: ref deploy/production tidak cocok dengan SHA pulih' >&2
    exit 1
  fi
  marker=/var/lib/svara-deployed-production
  tmp_marker=$(mktemp "${marker}.XXXXXX")
  trap 'rm -f -- "$tmp_marker"' EXIT
  printf '%s\n' "$GOOD_SHA" > "$tmp_marker"
  chmod 0644 "$tmp_marker"
  mv -fT -- "$tmp_marker" "$marker"
  [[ "$(cat "$marker")" == "$GOOD_SHA" ]]
  rm -f -- /var/run/svara-deploy-fail-production
)
```

Hanya jika gate sukses: lepas lock (`exec 9>&-`), pulihkan jadwal watcher, lalu periksa minimal dua siklus cron, ref, marker, health, dan log. Kandidat gagal tidak boleh muncul sebagai deploy baru. Bila ref drift atau deploy tak terduga muncul, tahan watcher lagi. **Biarkan publisher nonaktif** sampai ada keputusan rilis untuk SHA pengganti yang lulus CI; periksa antrean/rerun agar kandidat lama tidak dipromosikan lagi. Jalur manual tetap melalui PIC insiden.

### 15.5 Bukti lokal dan cek operator

`bash deploy/tests/rollback-watch.sh` memakai Git lokal, `flock`, watcher asli dengan path sementara, dan deploy tiruan. Simulasi membuktikan rollback kode saja memasang ulang kandidat setelah cooldown, lock menahan watcher, gate menolak ref yang salah, dan dua siklus sesudah penyelarasan tidak memasang ulang kandidat. Simulasi tidak mengeksekusi Docker deploy atau menyentuh remote/produksi.

Latihan backup lokal yang terpisah memakai PostgreSQL 17, age, dan S3Mock dalam jaringan Docker terisolasi: ukuran dan checksum unduhan cocok, target berisi tabel ditolak, dan satu respons sintetis kembali setelah restore ke target kosong. Ini bukan pengujian R2, kredensial, atau backup produksi.

Operator masih harus mengonfirmasi instalasi cron/lock dan akun pemilik yang sebenarnya, status workflow dan izin ref, SHA dan image rilis nyata, akses baca dan hasil restore objek R2 yang dipilih, kompatibilitas skema/data, downtime serta RPO/RTO, dan health/topologi proxy sesudah pemulihan. Bila satu syarat belum terverifikasi, jangan lanjutkan watcher.

## 16. Uji lokal tanpa Cloudflare

Untuk uji di laptop, pakai `Caddyfile.local`, HTTP port alternatif, dan S3Mock internal. Buat `deploy/.env` dari template lalu ubah:

```text
DOMAIN=localhost
CADDY_CONFIG=Caddyfile.local
HTTP_BIND=127.0.0.1
HTTP_PORT=8080
HTTPS_BIND=127.0.0.1
HTTPS_PORT=8443
APP_ORIGIN=http://localhost:8080
BETTER_AUTH_URL=http://localhost:8080
COOKIE_SECURE=0
ENABLE_HSTS=0
S3_ENDPOINT=http://s3mock:9090
S3_REGION=us-east-1
S3_FORCE_PATH_STYLE=true
S3_ACCESS_KEY_ID=local-test
S3_SECRET_ACCESS_KEY=local-test-secret
SMTP_HOST=
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
```

Jalankan:

```bash
docker compose --env-file deploy/.env -f deploy/compose.prod.yml --profile local-s3 up -d --build
curl -fsS http://localhost:8080/api/v1/health
```

S3Mock hanya untuk uji lokal, tidak dipublish ke host, dan tidak dipakai produksi. Kredensial R2/SMTP/Google nyata serta sertifikat Origin Cloudflare hanya dapat diverifikasi di akun dan VPS nyata.

Saat membersihkan uji lokal, sertakan profilnya — `docker compose --env-file deploy/.env -f deploy/compose.prod.yml --profile local-s3 down` (atau tambahkan `--remove-orphans`). `down` tanpa profil membiarkan container s3mock hidup sehingga network tidak ikut terhapus.

## 17. Deploy di VPS dengan Caddy sistem

Jalur ini dipakai bila VPS esalab sudah menjalankan Caddy native yang memegang :80/:443 untuk situs lain.
Container `proxy` dari `compose.prod.yml` digantikan Caddy sistem: hanya `web` yang dibuka ke loopback
(`127.0.0.1:3000`), `api`/`db` tetap tertutup.

Tidak ada DNS Cloudflare di jalur ini: zona `esalab.tech` dikelola di panel Hostinger.

### 17.1 Ambil kode tanpa SSH key

Repo publik, jadi clone lewat HTTPS (tidak perlu menaruh kunci SSH di VPS):

```bash
sudo mkdir -p /opt/svara
sudo chown deploy:deploy /opt/svara
git clone --depth 1 --branch main https://github.com/arbilaksmana/svara-app.git /opt/svara
cd /opt/svara
```

Update berikutnya: `git pull --ff-only` di folder yang sama, lalu build ulang (bagian 14).

### 17.2 Isi `deploy/.env`

```bash
cd /opt/svara
deploy/scripts/generate-secrets.sh deploy/.env
nano deploy/.env
```

Isi minimal untuk jalur ini (sisanya mengikuti bagian 3.3, 4, dan 5):

```text
DOMAIN=svara.esalab.tech
APP_ORIGIN=https://svara.esalab.tech
BETTER_AUTH_URL=https://svara.esalab.tech
HTTP_BIND=127.0.0.1
HTTPS_BIND=127.0.0.1
```

`HTTP_PORT`/`HTTPS_PORT` (8080/8443) hanya relevan bila container `proxy` ikut dijalankan; pada jalur
override ini `web` dipublikasi di `127.0.0.1:3000` dan container `proxy` tidak dijalankan, sehingga port
80/443 tetap milik Caddy sistem. Nilai acak `BETTER_AUTH_SECRET`, `PUBLIC_LINK_TOKEN_KEY`, password
Postgres, dan kunci age sudah diisi generator; pindahkan identity age ke penyimpanan offline seperti
bagian 6 dan jangan simpan di VPS. Lengkapi `SMTP_*`, `S3_*`, `BACKUP_S3_BUCKET`,
`BOOTSTRAP_ADMIN_EMAIL`, dan `GOOGLE_*` sesuai bagian 3-5.

### 17.3 Jalankan service tanpa container proxy

`deploy/compose.esalab.yaml` adalah override:

- `web` mendapat port `127.0.0.1:3000:3000` dan `API_INTERNAL_URL=http://api:3001`;
- build `web` memakai `API_ORIGIN=http://api:3001` (nama service di network Compose, bukan localhost);
- service `proxy` diberi profil `standalone-proxy`, jadi tidak ikut `up` tanpa profil itu.

Service disebut eksplisit:

```bash
cd /opt/svara
docker compose -p svara-prod --env-file deploy/.env \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml build
docker compose -p svara-prod --env-file deploy/.env \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml up -d db api web backup retention
docker compose -p svara-prod --env-file deploy/.env \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml ps
```

Cek daftar service yang akan dijalankan (harus tanpa `proxy`):

```bash
docker compose -p svara-prod --env-file deploy/.env \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml config --services
# db api backup retention web
```

Lalu bootstrap admin seperti bagian 8 (tambahkan `-p svara-prod` dan kedua `-f` pada perintahnya), dan
health dari host:

```bash
curl -fsS http://127.0.0.1:3000/api/v1/health
```

### 17.4 Caddy sistem

Blok situs (ganti `<domain>`):

```caddyfile
svara.<domain> {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}
```

`web` Next memakai rewrite `/api/*` ke `api:3001`, jadi Caddy cukup meneruskan semua permintaan ke `web`;
tidak perlu blok `/api/*` terpisah.

Terapkan tanpa menyentuh situs lain. Reload, bukan restart, agar situs di Caddyfile yang sama tidak putus.

```bash
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-svara
sudo nano /etc/caddy/Caddyfile        # tambahkan blok svara.esalab.tech
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

`caddy validate` wajib sukses sebelum reload. Bila gagal, kembalikan `Caddyfile.before-svara` dan jangan
reload. Caddy native menerbitkan sertifikat Let's Encrypt sendiri, jadi port 80 harus terjangkau dari
internet untuk validasi ACME.

### 17.5 DNS di Hostinger

1. Buka panel Hostinger -> DNS zone `esalab.tech` (bukan Cloudflare).
2. Tambah record `A` untuk host `svara` menunjuk IP publik VPS. Tanpa proxy (Hostinger tidak mem-proxy).
3. Tunggu propagasi, lalu verifikasi `dig +short svara.esalab.tech` mengembalikan IP VPS.
4. Setelah DNS benar, cek `curl -I https://svara.esalab.tech/auth/login` (HTTP 200, redirect dari HTTP ke
   HTTPS oleh Caddy).

### 17.6 Batasan jalur ini

- Backup berjalan dan tersimpan di R2, tetapi **tidak ada pembaca backup di VPS**. Restore dilakukan dari
  mesin restore tepercaya dengan `BACKUP_AGE_SECRET_KEY` (bagian 11), bukan dari container di VPS.
- Firewall hanya membuka 22/80/443; port 3000 terikat ke loopback sehingga tidak bisa diakses dari luar VPS.
- `TRUST_PROXY=uniquelocal` di `deploy/.env` ditulis untuk topologi container `proxy`. Pada jalur ini
  `api` hanya menerima koneksi dari `web` di network privat Compose, sehingga header `X-Forwarded-*` dari
  Caddy tidak sampai ke `api`. Biarkan nilainya; `COOKIE_SECURE=1`/`ENABLE_HSTS=1` tetap memaksa cookie dan
  HSTS untuk deploy HTTPS. Jangan `TRUST_PROXY=*`.
