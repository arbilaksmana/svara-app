# Staging Svara: deploy uji di VPS atau PaaS gratis

Branch `staging` adalah branch deployment jangka panjang. Isinya = `main` + berkas khusus staging.
Branch ini **tidak di-merge balik ke `main`**; setiap perubahan `main` masuk ke staging lewat
`git merge origin/main` di branch ini.

Satu-satunya yang berbeda dari produksi adalah **domain dan konfigurasi lingkungan**. Aplikasinya
sendiri tidak punya kode khusus staging.

| Berkas | Fungsi |
| --- | --- |
| `deploy/staging/.env.staging.example` | Rujukan baris env yang berbeda dari `deploy/.env.example` (bertanda `[STAGING]`). |
| `deploy/compose.staging.yaml` | Override Compose: image `:staging`, port web literal `3200`, `db` ikut project staging. |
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
dan container-nya tidak bertabrakan dengan produksi (`svara-prod`). Reverse proxy dan TLS dipegang
**Caddy sistem** yang sudah melayani produksi; stack staging tidak memasang port 80/443.

Bagian ini adalah kondisi yang benar-benar terpasang di VPS esalab pada 2026-12-10, bukan rencana.

| | Produksi | Staging |
|---|---|---|
| Folder | `/opt/svara` | `/opt/svara-staging` |
| Branch | `main` | `staging` |
| URL | `https://svara.esalab.tech` | `https://staging.svara.esalab.tech` |
| Port web (loopback) | 3100 | 3200 |
| Container | db, api, web, retention, backup | db, api, web, retention |
| Postgres | volume `svara-prod_svara_pgdata` | volume `svara-staging_svara_pgdata` |
| Network | `svara-prod_internal` | `svara-staging_internal` |
| Image | `:prod` | `:staging` |
| Storage | S3/R2 | lokal |
| Email | Resend | mati (`SMTP_PASS` kosong) |
| RAM hidup / mati | ±1,7 GB / – | ±700 MB / 0 |

### 1. Ambil kode di branch staging

```bash
git clone --branch staging https://github.com/arbilaksmana/svara-app.git /opt/svara-staging
cd /opt/svara-staging
```

`main` masuk ke staging lewat `git merge origin/main` di branch ini; branch `staging` **tidak**
di-merge balik ke `main`.

### 2. Siapkan env

```bash
deploy/scripts/generate-secrets.sh deploy/.env.staging
$EDITOR deploy/.env.staging
```

Terapkan baris bertanda `[STAGING]` dari `deploy/staging/.env.staging.example`. Nilai minimum yang
wajib berbeda dari produksi: `DOMAIN`, `APP_ORIGIN`, `BETTER_AUTH_URL`, `APP_DB_*`,
`POSTGRES_ADMIN_PASSWORD`, `DATABASE_URL`, `BETTER_AUTH_SECRET`, `PUBLIC_LINK_TOKEN_KEY`,
`SESSION_COOKIE_NAME`, `BOOTSTRAP_ADMIN_*`. Kosongkan `S3_*`, `BACKUP_S3_*`, `SMTP_PASS`, dan
`GOOGLE_*` supaya staging tidak menyentuh R2, Resend, atau OAuth produksi.

### 3. File compose

```bash
deploy/compose.prod.yml      # basis
deploy/compose.esalab.yaml   # Caddy sistem pegang 80/443, web hanya di loopback
deploy/compose.staging.yaml  # image :staging + port web literal 3200 + db ikut project
```

Port web ditulis **literal** `127.0.0.1:3200:3000`. Jangan bergantung pada `${SVARA_WEB_PORT}`:
kalau variabel itu hilang dari env, nilainya jatuh ke `3000` — port yang dipakai layanan lain di
VPS ini. Literal berarti staging tidak akan pernah diam-diam bentrok.

### 4. Validasi lalu jalankan

```bash
docker compose -p svara-staging --env-file deploy/.env.staging \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml -f deploy/compose.staging.yaml \
  config --quiet && echo "konfigurasi valid"

docker compose -p svara-staging --env-file deploy/.env.staging \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml -f deploy/compose.staging.yaml \
  up -d --no-build api web retention db
```

`-p svara-staging` wajib: flag itu yang menentukan nama project, volume, dan network.
Image `:staging` disalin sekali dari produksi saat pemasangan:

```bash
docker tag svara-api:prod svara-api:staging
docker tag svara-web:prod svara-web:staging
```

Migrasi database berjalan otomatis saat `api` start. Service `db` membuat role + database
`svara_staging` lewat `docker/postgres/init/01-app-role.sh` hanya saat volume masih kosong.

### 5. Bootstrap admin pertama

```bash
docker compose -p svara-staging --env-file deploy/.env.staging \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml -f deploy/compose.staging.yaml \
  run --rm --no-deps bootstrap
```

Memakai `BOOTSTRAP_ADMIN_*` dari `deploy/.env.staging`; script idempoten. Setelah login pertama
berhasil, kosongkan `BOOTSTRAP_ADMIN_PASSWORD` dari file env.

### 6. Caddy dan DNS

DNS: record `A` `staging.svara` → IP VPS, **DNS-only** (bukan proxy Cloudflare), supaya
Let's Encrypt HTTP-01 bisa terbit. Blok di `/etc/caddy/Caddyfile`:

```
staging.svara.esalab.tech {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3200
}
```

```bash
cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-$(date +%F-%H%M)
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

Jangan pakai `systemctl restart caddy`: itu memutus koneksi produksi yang sedang berjalan.

### 7. Verifikasi

```bash
curl -fsS https://staging.svara.esalab.tech/api/v1/health   # {"data":{"ok":true}}
curl -I  https://staging.svara.esalab.tech/auth/login      # 200
curl -sS -o /dev/null -w '%{http_code}\n' https://svara.esalab.tech/api/v1/health  # 200
```

Lalu di browser: login admin, buat survei uji, isi sebagai responden, cek Hasil.

### 8. Update, matikan, hapus

```bash
# update kode: main -> staging
git fetch origin && git merge origin/main

# bangun ulang image :staging (tag produksi tidak tersentuh)
docker compose -p svara-staging --env-file deploy/.env.staging \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml -f deploy/compose.staging.yaml \
  build api web
docker compose -p svara-staging --env-file deploy/.env.staging \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml -f deploy/compose.staging.yaml \
  up -d --no-build api web retention db

# matikan: container dihapus, volume & data tetap, RAM kembali 0
docker compose -p svara-staging --env-file deploy/.env.staging \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml -f deploy/compose.staging.yaml \
  down --remove-orphans

# hapus total (database, volume, berkas bukti)
docker compose -p svara-staging --env-file deploy/.env.staging \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml -f deploy/compose.staging.yaml \
  down -v
```

Saat staging mati, host menjawab `502` — itu wajar, port 3200 memang kosong.

### 9. Hasil verifikasi 2026-12-10 (VPS esalab)

| Uji | Hasil |
|---|---|
| health / login / root | `200` |
| login API super_admin | `200` |
| cookie sesi | `__Secure-svara_session_staging` |
| `down` lalu `up` | sehat kembali, `accounts=2` tetap ada |
| isolasi network | api staging hanya `svara-staging_internal`; prod db hanya `svara-prod_internal` |
| isolasi DB | tidak ada role/database `svara_staging` di instance Postgres produksi |
| `svara` / `becraft` / `dalina` | `200` sepanjang cutover |
| sertifikat | `CN=staging.svara.esalab.tech`, issuer Let's Encrypt `YE1` |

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
| Caddy 502 setelah `systemctl reload` | `web` staging belum listen di `127.0.0.1:3200`; cek `ss -ltnp | grep 3200` dan `logs web`. |
| Cloudflare 521/522 (hanya bila memakai proxy Cloudflare + port 8443) | Origin Rule Destination Port belum diset `8443`, atau Caddy belum listen di `8443` host. Jalur esalab memakai DNS-only + Caddy sistem, jadi tidak memakai ini. |
| Halaman mengarah ke `ubah-setelah-deploy.invalid` | Fase 2 Render belum dikerjakan. |
| Berkas bukti hilang setelah redeploy (Render) | `STORAGE_DRIVER=local` di filesystem sementara; aktifkan `s3`. |
