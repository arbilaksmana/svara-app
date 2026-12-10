# Svara STAGING di VPS esalab

Staging terpisah **penuh** dari produksi: project Compose sendiri, Postgres sendiri, network
sendiri, volume sendiri, dan image tag sendiri. Tidak ada sumber daya yang dipakai bersama.

| | Produksi | Staging |
|---|---|---|
| Folder | `/opt/svara` | `/opt/svara-staging` |
| Compose project | `svara-prod` | `svara-staging` |
| URL | `https://svara.esalab.tech` | `https://staging.svara.esalab.tech` |
| Port web (loopback) | 3100 | 3200 |
| Container | db, api, web, retention, backup | db, api, web, retention |
| Postgres | volume `svara-prod_svara_pgdata` | volume `svara-staging_svara_pgdata` |
| Network | `svara-prod_internal` | `svara-staging_internal` |
| Image | `:prod` | `:staging` |
| Storage | S3/R2 | lokal (`STORAGE_DRIVER=local`) |
| Email | Resend | **mati** (`SMTP_PASS` kosong → driver disabled) |
| Secret | produksi | dibuat khusus staging |
| RAM saat hidup | ±1,7 GB | ±700 MB |
| RAM saat `down` | – | **0** |

## File

| File | Isi |
|---|---|
| `deploy/compose.staging.yaml` | image `:staging`, port web literal `3200`, `db` ikut project sendiri |
| `docs/deploy-staging.md` | dokumen ini |

Dipakai bersama `compose.prod.yml` dan `compose.esalab.yaml` (Caddy sistem memegang 80/443).

```bash
docker compose -p svara-staging --env-file deploy/.env.staging \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml -f deploy/compose.staging.yaml \
  up -d --no-build api web retention db
```

Port web ditulis **literal** di `compose.staging.yaml`. Jangan andalkan `${SVARA_WEB_PORT}`:
`--env-file` tidak dipakai untuk interpolasi di file override, jadi nilainya jatuh ke default
`3000` — port yang dipakai layanan lain di VPS ini.

## Isolasi

| Lapis | Bukti |
|---|---|
| Database | Postgres container sendiri, `svara-staging_svara_pgdata`; role + DB `svara_staging` dibuat `docker/postgres/init/01-app-role.sh` saat volume kosong |
| Network | api/web/db staging hanya di `svara-staging_internal`; container produksi hanya di `svara-prod_internal` |
| Image | `svara-api:staging` / `svara-web:staging`; build atau `up` staging tidak menyentuh `:prod` |
| Secret | `BETTER_AUTH_SECRET`, `PUBLIC_LINK_TOKEN_KEY`, `POSTGRES_ADMIN_PASSWORD`, dan sandi admin dibuat baru untuk staging |
| Storage | volume staging (`svara-staging_svara_survey_images` dll), bukan bucket R2 produksi |
| Email | driver `disabled`; log api mencetak `email nonaktif: SMTP_PASS kosong` |

## Siklus hidup

`/opt/svara-staging/staging.sh` (di VPS, tidak di repo karena berisi path absolut):

```bash
./staging.sh up       # nyalakan db + api + web + retention
./staging.sh down     # hentikan & hapus container; RAM 0, volume+data tetap
./staging.sh rebuild  # git pull lalu build image :staging
./staging.sh status
./staging.sh logs
```

## Deploy kode ke staging

```bash
cd /opt/svara-staging
git pull --ff-only
./staging.sh rebuild
```

`rebuild` mem-build `svara-api:staging` dan `svara-web:staging`. Tag `:prod` tidak tersentuh,
jadi staging bisa memuat kode yang belum layak produksi. Naikkan ke produksi hanya setelah
diverifikasi di staging.

## Caddy

Satu blok di `/etc/caddy/Caddyfile`:

```
staging.svara.esalab.tech {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3200
}
```

`caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy`.
Sertifikat Let's Encrypt HTTP-01 terbit otomatis (terverifikasi 2026-12-10, issuer `YE1`,
berlaku sampai 2027-03-10). Saat staging `down`, host menjawab `502` — port 3200 memang kosong.

## DNS

Record A `staging.svara` → `189.31.43.125` di hPanel Hostinger, DNS-only (bukan proxy).
Cek: `nslookup staging.svara.esalab.tech 8.8.8.8`.

## Akun

Sandi **tidak** ditulis di repo; ambil dari `deploy/.env.staging` di VPS.

| Env | Akun |
|---|---|
| `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` | super_admin |
| `BOOTSTRAP_ORGANIZATION_ADMIN_EMAIL` / `..._PASSWORD` | org_admin organisasi staging |

Keduanya memakai domain `.invalid` supaya tidak pernah cocok dengan alamat nyata.

## `deploy/.env.staging`

Dibuat dari `deploy/.env` produksi lalu ditimpa:

```
DOMAIN=staging.svara.esalab.tech
APP_ORIGIN=https://staging.svara.esalab.tech
BETTER_AUTH_URL=https://staging.svara.esalab.tech
APP_DB_USER=svara_staging
APP_DB_PASSWORD=<acak, URL-safe>
APP_DB_NAME=svara_staging
DATABASE_URL=postgres://svara_staging:<acak>@db:5432/svara_staging
POSTGRES_ADMIN_PASSWORD=<acak>
STORAGE_DRIVER=local
S3_*=, BACKUP_S3_*=            # dikosongkan
SMTP_PASS=                     # email mati
GOOGLE_CLIENT_ID=, GOOGLE_CLIENT_SECRET=   # OAuth mati
BETTER_AUTH_SECRET=<acak>
PUBLIC_LINK_TOKEN_KEY=<acak>
SESSION_COOKIE_NAME=svara_session_staging
BOOTSTRAP_ADMIN_EMAIL=admin@staging.invalid
BOOTSTRAP_ORGANIZATION_ADMIN_EMAIL=orgadmin@staging.invalid
```

Jangan pernah menyalin file ini ke repo, dan jangan memakai `.env` produksi sebagai `--env-file`.

## Volume hilang / staging dikosongkan

Bila volume dihapus, `01-app-role.sh` membuat ulang role + DB saat `db` start. Migrasi berjalan
saat api start. Lalu bootstrap akun:

```bash
docker compose -p svara-staging --env-file deploy/.env.staging \
  -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml -f deploy/compose.staging.yaml \
  run --rm --no-deps bootstrap
```

## Verifikasi 2026-12-10

| Uji | Hasil |
|---|---|
| `https://staging.svara.esalab.tech/api/v1/health` | `200 {"data":{"ok":true}}` |
| `/auth/login` | `200`, `<title>Masuk · Svara</title>` |
| Login API super_admin staging | `200` |
| Cookie sesi | `__Secure-svara_session_staging` (bukan nama cookie produksi) |
| Container | `db`, `api`, `web`, `retention` semua `healthy` |
| `staging.sh down` | semua container staging hilang, RAM kembali 0, volume tetap |
| `staging.sh up` setelah down | sehat kembali, `accounts=2` tetap ada |
| `svara` / `becraft` / `dalina` | `200` sepanjang cutover |
| Sertifikat | `CN=staging.svara.esalab.tech`, issuer `Let's Encrypt YE1` |

Testimoni terpisah: instance Postgres produksi sudah tidak lagi menyimpan role atau database
`svara_staging` (dihapus setelah cutover).
