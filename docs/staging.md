# Staging Svara: deploy uji di VPS

Branch `staging` adalah branch deployment jangka panjang. Isinya = `main` — downstream murni
tanpa berkas unik; semua berkas staging (compose, Caddyfile, env example, dokumen ini) hidup
kanonik di `main` dan mengalir ke staging lewat merge. Branch ini **tidak di-merge balik ke
`main`**; setiap perubahan `main` masuk ke staging lewat `git merge origin/main` di branch ini.
Push ke branch ini memicu auto-deploy staging (lihat `docs/deploy.md` bagian 14).

Satu-satunya yang berbeda dari produksi adalah **domain dan konfigurasi lingkungan**. Aplikasinya
sendiri tidak punya kode khusus staging.

| Berkas | Fungsi |
| --- | --- |
| `deploy/staging/.env.staging.example` | Rujukan baris env yang berbeda dari `deploy/.env.example` (bertanda `[STAGING]`). |
| `deploy/compose.staging.yaml` | Override Compose: image `:staging`, port web literal `3200`, `db` ikut project staging. |
| `deploy/caddy/Caddyfile.staging` | Caddyfile staging; isinya sama dengan produksi, domain diambil dari env. |
| `docs/staging.md` | Dokumen ini. |

## Aturan dasar

- Staging **bukan** tempat data nyata. Anggap semua data di staging sekali pakai.
- `BETTER_AUTH_SECRET` dan `PUBLIC_LINK_TOKEN_KEY` staging wajib berbeda dari produksi. Token
  tautan staging tidak boleh bisa didekripsi produksi dan sebaliknya.
- Jangan memakai bucket R2, API key Resend, atau kredensial Google produksi di staging.
- Staging sengaja memakai `SEED_DEMO=0`; server produksi menolak seed demo.
- Staging tidak diindeks mesin pencari: `deploy/compose.staging.yaml` memasang `SVARA_NOINDEX=1` pada `web`,
  sehingga setiap halaman mengirim `X-Robots-Tag: noindex, nofollow` dan sitemap kosong.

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
