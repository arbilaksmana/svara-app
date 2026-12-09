# Staging Svara: deploy uji di VPS atau PaaS gratis

Branch `staging` adalah branch deployment jangka panjang. Isinya = `main` + berkas khusus staging.
Branch ini **tidak di-merge balik ke `main`**; setiap perubahan `main` masuk ke staging lewat
`git merge origin/main` di branch ini.

Satu-satunya yang berbeda dari produksi adalah **domain dan konfigurasi lingkungan**. Aplikasinya
sendiri tidak punya kode khusus staging.

| Berkas | Fungsi |
| --- | --- |
| `deploy/staging/.env.staging.example` | Rujukan baris env yang berbeda dari `deploy/.env.example` (bertanda `[STAGING]`). |
| `deploy/caddy/Caddyfile.staging` | Caddyfile staging; isinya sama dengan produksi, domain diambil dari env. |
| `render.yaml` | Blueprint Render untuk jalur PaaS gratis. |
| `docs/staging.md` | Dokumen ini. |

## Aturan dasar

- Staging **bukan** tempat data nyata. Anggap semua data di staging sekali pakai.
- `BETTER_AUTH_SECRET` dan `PUBLIC_LINK_TOKEN_KEY` staging wajib berbeda dari produksi. Token
  tautan staging tidak boleh bisa didekripsi produksi dan sebaliknya.
- Jangan memakai bucket R2, API key Resend, atau kredensial Google produksi di staging.
- Staging sengaja memakai `SEED_DEMO=0`; server produksi menolak seed demo.

## Jalur A — VPS Hostinger yang sama dengan produksi

Staging berjalan sebagai **project Compose terpisah** (`svara-staging`) sehingga volume, network,
dan container-nya tidak bertabrakan dengan produksi (`svara-prod`). Port host yang dipakai
`8080` (HTTP) dan `8443` (HTTPS), karena `80`/`443` sudah dipegang produksi.

Prasyarat: Docker Engine + Compose plugin (sama seperti `docs/deploy.md` bagian 2), DNS subdomain
staging, dan sertifikat Origin Cloudflare yang mencakup subdomain tersebut.

### 1. Ambil kode di branch staging

```bash
git clone --branch staging https://github.com/arbilaksmana/svara-app.git /opt/svara-staging
cd /opt/svara-staging
```

### 2. Siapkan env

```bash
deploy/scripts/generate-secrets.sh deploy/.env.staging
$EDITOR deploy/.env.staging
```

Script itu membuat seluruh rahasia acak (sandi Postgres, `BETTER_AUTH_SECRET`,
`PUBLIC_LINK_TOKEN_KEY`, sandi bootstrap, kunci age) dan menyimpannya tanpa menampilkan nilainya.
Setelah itu terapkan baris bertanda `[STAGING]` dari `deploy/staging/.env.staging.example`:

| Variabel | Nilai staging |
| --- | --- |
| `DOMAIN` | `staging.<domain-anda>` |
| `CADDY_CONFIG` | `Caddyfile.staging` |
| `HTTP_PORT` / `HTTPS_PORT` | `8080` / `8443` |
| `APP_ORIGIN`, `BETTER_AUTH_URL` | `https://staging.<domain-anda>` |
| `SESSION_COOKIE_NAME` | `svara_session_staging` |
| `BACKUP_S3_BUCKET`, `BACKUP_S3_PREFIX` | bucket/prefix terpisah dari produksi |
| `S3_BUCKET` | bucket staging bila `STORAGE_DRIVER=s3` |

`STORAGE_DRIVER=local` sudah cukup untuk staging: berkas disimpan di volume Compose staging dan
hilang hanya bila volume dihapus. `SMTP_*` yang dikosongkan berarti email nonaktif (undangan dan
reset sandi tidak terkirim) — server tetap hidup.

### 3. Pasang sertifikat Origin

Salin `origin.pem` dan `origin.key` Cloudflare ke `deploy/certs/` (isi folder itu tidak di-commit).
Saat membuat sertifikat Origin, pastikan hostname `staging.<domain-anda>` (atau `*.<domain-anda>`)
ikut disertakan. Sertifikat lama yang hanya berisi apex harus dibuat ulang untuk staging.

### 4. Validasi konfigurasi sebelum start

```bash
docker compose -p svara-staging --env-file deploy/.env.staging -f deploy/compose.prod.yml config --quiet \
  && echo "konfigurasi valid"
```

`-p svara-staging` wajib: walaupun `deploy/.env.staging` memuat `COMPOSE_PROJECT_NAME`, flag `-p`
yang menentukan nama project, volume, dan network.

### 5. Build dan jalankan

```bash
docker compose -p svara-staging --env-file deploy/.env.staging -f deploy/compose.prod.yml up -d --build
docker compose -p svara-staging --env-file deploy/.env.staging -f deploy/compose.prod.yml ps
docker compose -p svara-staging --env-file deploy/.env.staging -f deploy/compose.prod.yml logs --tail=80 api web proxy
```

Migrasi database berjalan otomatis saat `api` start. Untuk staging yang ringan, layanan `backup`
dan `retention` boleh dilewati:

```bash
docker compose -p svara-staging --env-file deploy/.env.staging -f deploy/compose.prod.yml up -d db api web proxy
```

Akibatnya tidak ada backup terjadwal dan purge retensi tidak berjalan di staging.

### 6. Bootstrap admin pertama

```bash
docker compose -p svara-staging --env-file deploy/.env.staging -f deploy/compose.prod.yml \
  --profile manual run --rm bootstrap
```

Perintah ini memakai `BOOTSTRAP_ADMIN_*` dari `deploy/.env.staging`; script idempoten. Setelah
login pertama berhasil, kosongkan `BOOTSTRAP_ADMIN_PASSWORD` dari file env.

### 7. Cloudflare: DNS dan port origin

1. DNS: record `A` untuk `staging.<domain-anda>` ke IP VPS, **proxied** (awan oranye).
2. SSL/TLS mode: **Full (strict)** — origin memakai sertifikat Origin Cloudflare.
3. Origin Rules → *Destination Port*: bila hostname = `staging.<domain-anda>`, set port tujuan
   `8443`. Port yang lazim didukung Cloudflare untuk HTTPS adalah 443, 2053, 2083, 2087, 2096, dan
   8443; cocokkan dengan halaman *Network Ports* Cloudflare bila ragu.

Bila akun Cloudflare tidak menampilkan opsi Destination Port, alternatifnya staging di **VPS
terpisah**: pakai `CADDY_CONFIG=Caddyfile`, `HTTP_PORT=80`, `HTTPS_PORT=443`, dan sertifikat
Let's Encrypt biasa (DNS-only atau proxied). Jangan menambahkan binding `80`/`443` ke stack staging
di VPS yang sama — produksi sudah memakainya.

### 8. Verifikasi

```bash
curl -fsS https://staging.<domain-anda>/api/v1/health
curl -I https://staging.<domain-anda>/auth/login
```

Lalu di browser: login admin, buat survei uji, isi sebagai responden, cek Hasil.

### 9. Update, matikan, hapus

```bash
# update kode: main -> staging
git fetch origin && git merge origin/main

# bangun ulang setelah update
docker compose -p svara-staging --env-file deploy/.env.staging -f deploy/compose.prod.yml up -d --build

# matikan tanpa menghapus data
docker compose -p svara-staging --env-file deploy/.env.staging -f deploy/compose.prod.yml down

# hapus total (database, volume, berkas bukti)
docker compose -p svara-staging --env-file deploy/.env.staging -f deploy/compose.prod.yml down -v
```

Bila pernah memakai profil `local-s3`, sertakan `--profile local-s3` saat `down`, kalau tidak
container s3mock tetap hidup dan network tidak terhapus.

## Jalur B — Render Blueprint (gratis)

`render.yaml` di root mendefinisikan tiga resource: Postgres `svara-staging-db`, API
`svara-staging-api` (Dockerfile.api, health check `/api/v1/health`), dan web
`svara-staging-web` (Dockerfile.web, health check `/auth/login`). Keduanya `plan: free`, region
`singapore`.

### 1. Buat Blueprint

Dashboard Render → **New** → **Blueprint** → pilih repo `arbilaksmana/svara-app`, branch `staging`.
Render membaca `render.yaml`, membuat database lalu kedua service, dan menjalankan migrasi otomatis
saat API start. Deploy pertama biasanya gagal di bagian aplikasi karena URL masih placeholder —
lanjutkan ke langkah 2.

### 2. Fase 2 (wajib): isi URL asli

Nama subdomain `onrender.com` bisa mendapat sufiks acak bila namanya sudah dipakai workspace lain,
jadi URL asli dibaca dari dashboard, bukan ditebak.

1. Salin URL API dan URL web dari dashboard.
2. Service **svara-staging-api** → Environment:
   - `APP_ORIGIN` = URL web
   - `BETTER_AUTH_URL` = URL web
3. Service **svara-staging-web** → Environment:
   - `APP_ORIGIN` = URL web
   - `API_ORIGIN` = URL api
   - `API_INTERNAL_URL` = URL api
4. **Manual Deploy** kedua service. `API_ORIGIN` dibekukan sebagai build arg image web, jadi
   perubahan nilainya butuh deploy ulang, bukan sekadar restart.

Selama ketiga nilai masih `https://ubah-setelah-deploy.invalid`, halaman akan mengarah ke domain
yang tidak ada; itu tanda langkah ini belum dikerjakan.

### 3. Bootstrap admin (tanpa shell di paket gratis)

Jalankan dari laptop, memakai koneksi eksternal database:

1. Dashboard Postgres → **Connections** → salin **External Database URL**.
2. Di checkout lokal repo (dependensi sudah terpasang):

```bash
DATABASE_URL='<external database url>' \
BOOTSTRAP_ADMIN_EMAIL='admin@staging.example.com' \
BOOTSTRAP_ADMIN_PASSWORD='<sandi-kuat>' \
pnpm tsx server/scripts/bootstrap-admin.ts
```

### 4. Batasan free tier (dari dokumentasi Render)

- Service gratis **spin-down setelah 15 menit tanpa trafik** dan butuh sekitar satu menit untuk
  bangun lagi; permintaan pertama terasa lambat.
- Render Postgres gratis **kedaluwarsa 30 hari setelah dibuat**, punya masa tenggang 14 hari untuk
  di-upgrade, lalu databasenya **dihapus**. Kapasitas 1 GB dan hanya satu database gratis per
  workspace. Anggap data staging sekali pakai dan buat ulang bila perlu.
- Filesystem service gratis bersifat sementara: `STORAGE_DRIVER=local` berarti bukti persetujuan dan
  PDF organisasi hilang setiap redeploy atau spin-down.
- Kuota 750 jam instance gratis per bulan per workspace, dipakai bersama semua service gratis.

### 5. Yang tidak berjalan di jalur ini

Container `backup` dan `retention` tidak ada di Render free. Backup, purge retensi, dan Caddy/port
staging tidak diuji di sini. Bila perlu purge retensi sekali jalan, jalankan dari laptop:

```bash
DATABASE_URL='<external database url>' pnpm tsx server/scripts/run-retention.ts
```

### 6. Menghapus

Dashboard → Blueprint → hapus; lalu hapus service dan database yang tersisa agar kuota gratis
kembali.

## Promosi dan rollback

- Promosi artinya: perubahan sudah diuji di staging, lalu dirilis ke produksi dari `main` seperti
  biasa (`docs/deploy.md` bagian 14). Branch `staging` tidak pernah menjadi sumber produksi.
- Rollback staging: redeploy commit sebelumnya (Render) atau `git reset --hard <sha>` lalu
  `up -d --build` (VPS).

## Pemecahan masalah

| Gejala | Penyebab umum |
| --- | --- |
| `api` crash-loop, log `password authentication failed` | `APP_DB_PASSWORD` diubah setelah volume database terinisialisasi; lihat `docs/deploy.md` §7. |
| Caddy 502 di semua halaman | `api`/`web` belum healthy; cek `logs api web`. |
| Login berhasil lalu kembali ke halaman login | `APP_ORIGIN` tidak sama dengan URL browser, atau cookie staging bertabrakan dengan produksi saat diuji di hostname yang sama. |
| Cloudflare 521/522 | Origin Rule Destination Port belum diset `8443`, atau Caddy belum listen di `8443` host. |
| Halaman mengarah ke `ubah-setelah-deploy.invalid` | Fase 2 Render belum dikerjakan. |
| Berkas bukti hilang setelah redeploy (Render) | `STORAGE_DRIVER=local` di filesystem sementara; aktifkan `s3`. |
