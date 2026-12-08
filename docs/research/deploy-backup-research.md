# Riset deployment produksi dan backup PostgreSQL Svara

Tanggal riset: 2026-12-08  
Status: dokumen riset/rekomendasi; belum mengubah konfigurasi deployment.

Dokumen ini hanya memakai dokumentasi primer: Docker/Docker Compose, Docker Hub `postgres`, PostgreSQL 17, Cloudflare R2, age, GnuPG, OpenSSL, Caddy, dan Cloudflare SSL/TLS. Setiap klaim operasional penting disertai URL sumber. Rekomendasi turunan yang merupakan judgment implementasi diberi label **Rekomendasi** atau **Implikasi**.

## 1. Ringkasan keputusan yang direkomendasikan

1. **Ingress publik tunggal melalui Caddy.** Pada deployment produksi, hanya service `caddy` yang mem-publish port host: `80:80`, `443:443`, dan `443:443/udp` untuk HTTP/3. Service `db`, `api`, dan `web` tidak perlu memiliki `ports` host; komunikasi internal memakai nama service Compose. Sumber: https://docs.docker.com/engine/network/port-publishing/ dan https://caddyserver.com/docs/running
2. **Susun ulang pola Compose dev/prod.** Jadikan compose canonical tanpa published port internal, lalu file override development menambahkan binding loopback bila perlu. Ini lebih aman daripada base compose berisi `ports` lalu mencoba menghapusnya di override produksi, karena Compose menggabungkan nilai multi-value seperti `ports`, bukan menggantinya secara default. Sumber: https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/
3. **Backup utama memakai logical dump PostgreSQL format `custom`.** Format ini satu file, terkompresi secara default, dipulihkan dengan `pg_restore`, mendukung seleksi/reorder objek, dan mendukung parallel restore. Format `directory` mendukung parallel dump tetapi menghasilkan banyak file sehingga kurang nyaman untuk upload objek tunggal. Sumber: https://www.postgresql.org/docs/17/app-pgdump.html dan https://www.postgresql.org/docs/17/app-pgrestore.html
4. **Jangan memperlakukan copy volume sebagai backup utama.** File-system backup PostgreSQL mensyaratkan server dimatikan untuk hasil usable, atau snapshot konsisten yang benar; half-measures seperti melarang koneksi tidak cukup. Volume Docker tetap penting untuk persistensi container, tetapi bukan pengganti dump/restore yang teruji. Sumber: https://www.postgresql.org/docs/17/backup-file.html
5. **Sidecar backup terpisah dari container database.** Sidecar berada di network yang sama dengan `db`, tidak publish port, memakai client PostgreSQL major version 17, dan menjalankan alur: dump -> enkripsi -> upload R2 -> verifikasi objek -> hapus artefak lokal. Ini adalah rekomendasi implementasi dari batasan `pg_dump` dan model network Compose.
6. **Enkripsi utama: `age` recipient public-key.** Host backup hanya perlu public recipient untuk mengenkripsi; private identity disimpan offline/di secret manager terpisah. GPG symmetric dapat menjadi fallback, sedangkan `openssl enc` tidak direkomendasikan sebagai skema utama karena dokumentasinya menyatakan cipher AEAD seperti GCM/CCM tidak didukung dan padding hanya memberi integrity check sangat lemah. Sumber: https://github.com/FiloSottile/age , https://age-encryption.org/v1 , https://www.gnupg.org/documentation/manuals/gnupg/ , https://docs.openssl.org/master/man1/openssl-enc/
7. **Simpan backup terenkripsi di bucket R2 privat yang terpisah dari bucket aplikasi.** Gunakan token R2 Object Read & Write yang di-scope ke bucket backup, endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, dan region `auto`. Terapkan lifecycle expiration sesuai kebijakan retensi, bukan retensi manual saja. Sumber: https://developers.cloudflare.com/r2/get-started/cli/ , https://developers.cloudflare.com/r2/examples/aws/aws-cli/ , https://developers.cloudflare.com/r2/api/s3/api/ , https://developers.cloudflare.com/r2/buckets/object-lifecycles/
8. **TLS origin: Cloudflare Origin CA certificate dipasang manual di Caddy dan mode SSL/TLS Full (strict).** Origin CA certificate dirancang untuk trafik yang diproxy Cloudflare dan, setelah dideploy, kompatibel dengan Strict SSL mode; panduan Cloudflare mengarahkan mode aplikasi ke Full (strict). Lacak expiry sendiri karena Cloudflare tidak mengirim notifikasi expiry untuk origin CA certificate. Sumber: https://developers.cloudflare.com/ssl/origin-configuration/origin-ca/ dan https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/
9. **Kesiapan restore adalah bagian dari desain backup.** Restore harus diuji berkala ke database kosong yang dibuat dari `template0`, lalu jalankan `ANALYZE`. Jangan restore dump dari sumber tidak tepercaya tanpa inspeksi; dump dapat mengeksekusi arbitrary code atas hak superuser yang menjalankan restore. Sumber: https://www.postgresql.org/docs/17/backup-dump.html dan https://www.postgresql.org/docs/17/app-pgdump.html
10. **Backup PostgreSQL bukan satu-satunya data penting.** Compose saat ini juga memiliki volume `svara_guardian_evidence` dan `svara_org_privacy` untuk penyimpanan lokal aplikasi (`docker-compose.yml` baris 62-75). Bila produksi memakai `STORAGE_DRIVER=local`, disaster recovery harus mencakup volume tersebut secara terpisah; bila memakai S3/R2 aplikasi, perlindungan/retensi bucket itu juga harus dirancang terpisah dari backup database.

## 2. Konteks repo Svara saat ini

Observasi terhadap `docker-compose.yml` di worktree ini:

- `db` memakai `postgres:17-alpine`, `restart: unless-stopped`, volume `svara_pgdata:/var/lib/postgresql/data`, init scripts di `./docker/postgres/init:/docker-entrypoint-initdb.d:ro`, dan healthcheck `pg_isready` (`docker-compose.yml` baris 3-25). Mount path tersebut benar untuk PostgreSQL 17 menurut dokumentasi image resmi.
- `api` menunggu `db` dengan `condition: service_healthy` dan `web` menunggu `api` dengan `condition: service_healthy` (`docker-compose.yml` baris 34-36 dan 102-104). Ini sudah memakai long syntax yang benar.
- `db`, `api`, dan `web` masing-masing publish port hanya ke `127.0.0.1` host (`docker-compose.yml` baris 12-13, 37-38, 105-106). Ini aman untuk development/akses administratif lokal, tetapi tidak diperlukan pada produksi bila Caddy menjadi ingress.
- Belum ada service reverse proxy Caddy, backup sidecar, network segmentation eksplisit, atau opsi rotation logging.
- Script init `docker/postgres/init/01-app-role.sh` membuat role aplikasi non-superuser dengan `NOSUPERUSER NOCREATEDB NOCREATEROLE`, database owner role tersebut, dan grant terbatas pada schema `public` (baris 4-23). Ini searah dengan prinsip least privilege untuk runtime aplikasi; user bootstrap `POSTGRES_USER` tetap superuser sesuai model image PostgreSQL.
- Ada risiko naming yang perlu ditangani dalam paket produksi: environment host `${POSTGRES_USER}`/`${POSTGRES_PASSWORD}` dipakai untuk `APP_DB_USER`/`APP_DB_PASSWORD` dan `DATABASE_URL`, sedangkan variabel `POSTGRES_USER` di dalam container `db` di-hardcode `postgres` dan password admin memakai `${POSTGRES_ADMIN_PASSWORD}` (`docker-compose.yml` baris 5-11 dan 43). Jadi nama env host `POSTGRES_USER` di repo ini berarti user aplikasi, bukan superuser bootstrap. Dokumentasi `.env` produksi harus membedakan keduanya secara eksplisit atau nama variabel perlu direfaktor agar operator tidak salah merotasi credential.
- Compose saat ini memiliki fallback password development (`postgres_admin_dev` dan `svara_dev_password`). Untuk produksi, fallback seperti ini tidak boleh dipakai; credential wajib diset melalui secret/env produksi dan deployment idealnya gagal cepat bila variabel wajib kosong.

## 3. Docker Compose v2 production patterns

### 3.1 Dependency dan healthcheck

Dokumentasi Compose menyatakan long syntax `depends_on` mendukung condition `service_started`, `service_healthy`, dan `service_completed_successfully`; short syntax hanya menentukan urutan start dan tidak menunggu dependency healthy. Healthcheck service dapat didefinisikan dengan `test`, `interval`, `timeout`, `retries`, `start_period`, dan `start_interval`, serta dapat menimpa `HEALTHCHECK` image. Sumber: https://docs.docker.com/reference/compose-file/workload-spec/ dan https://docs.docker.com/reference/dockerfile/#healthcheck

**Implikasi untuk Svara:**

- Pertahankan `db -> api -> web` berbasis `service_healthy`.
- Tambahkan `caddy` yang bergantung pada `api` dan `web` sehat. Ini hanya mengurangi request error pada cold start; healthcheck tidak mengubah proses yang sedang sehat menjadi restart otomatis.
- Healthcheck adalah readiness probe sederhana, bukan sistem restart orkestrasi. Restart akibat process exit ditangani restart policy.

### 3.2 Restart policy

Compose mendukung `restart: no`, `always`, `on-failure[:max-retries]`, dan `unless-stopped`. `unless-stopped` merestart container irrespective of exit code, tetapi berhenti merestart setelah service dihentikan/dihapus. Sumber: https://docs.docker.com/reference/compose-file/services/

Pada level engine, restart policy hanya efektif setelah container berhasil berjalan minimal sekitar 10 detik; stop manual membuat policy diabaikan sampai daemon restart atau container distart manual. Docker juga memperingatkan jangan menggabungkan restart policy dengan process manager host. Sumber: https://docs.docker.com/engine/containers/start-containers-automatically/

**Rekomendasi:** gunakan `restart: unless-stopped` untuk `db`, `api`, `web`, `caddy`, dan supervisor backup long-running. Untuk job restore/manual, jangan pakai restart otomatis yang dapat menyebabkan operasi destruktif berulang.

Compose juga mendokumentasikan runtime resource constraints seperti `cpus` dan `mem_limit`; bila diset, nilainya harus konsisten dengan atribut `deploy` yang relevan. `api` dan `web` Svara saat ini sudah memakai `mem_limit: 1g` dan `cpus: 1.0`; pertahankan/ukur ulang nilai tersebut di produksi dan pertimbangkan batas eksplisit untuk `db`, `caddy`, serta `backup` berdasarkan kapasitas host. Sumber: https://docs.docker.com/reference/compose-file/container-spec/

### 3.3 Logging dan rotation

Compose mendukung service-level `logging.driver` dan `logging.options`. Driver `json-file` mendukung `max-size`, `max-file`, dan `compress`; `max-file` hanya efektif bila `max-size` diset. Dalam `daemon.json`, nilai `log-opts` harus string. Sumber: https://docs.docker.com/engine/logging/drivers/json-file/ dan https://docs.docker.com/reference/compose-file/services/

**Rekomendasi baseline produksi** — sesuaikan kapasitas disk dan kebutuhan audit:

```yaml
logging:
  driver: json-file
  options:
    max-size: "10m"
    max-file: "3"
    compress: "true"
```

Terapkan pada setiap long-running service atau konfigurasikan default daemon. Jangan menganggap rotation menghapus kebutuhan monitoring disk: beberapa service dan volume build masih dapat mengisi disk.

### 3.4 Port publishing, network, dan blast radius

Dokumentasi Docker menyatakan bila host IP tidak ditentukan pada published port, Docker bind ke semua interface (`0.0.0.0`) dan dapat melewati firewall host/terekspos internet. Port yang tidak dipublish tidak dapat diakses langsung dari luar host, tetapi tetap dapat diakses container lain di network yang sama. Binding `127.0.0.1` membatasi akses ke host. Sumber: https://docs.docker.com/engine/network/port-publishing/

Compose default membuat network dan service dapat saling menjangkau berdasarkan nama service. Contoh multi-network Compose menunjukkan service yang tidak berbagi network tidak dapat berkomunikasi. Sumber: https://docs.docker.com/reference/compose-file/networks/

Dokumentasi Docker resmi Caddy juga menegaskan bahwa di Docker networking `localhost` berarti container itu sendiri; reverse proxy harus memakai nama container/service dan port internal container, bukan port yang dipublish ke host. Contoh Compose Caddy mem-publish `80`, `443`, dan `443/udp`, serta memakai `restart: unless-stopped`. Sumber: https://caddyserver.com/docs/running

**Rekomendasi topologi minimum:**

- `edge`: `caddy`, `web`, `api` — untuk trafik HTTP internal dari Caddy.
- `data`: `api`, `db`, `backup` — untuk koneksi database dan backup.
- Hanya `caddy` memiliki `ports` publik.
- `api` berada di dua network: menerima request dari `caddy`/`web` di `edge` dan mengakses `db` di `data`.
- `db` hanya di `data`; `backup` hanya di `data` tetapi tetap dapat egress ke R2 melalui network bridge normal.

Sketsa:

```yaml
networks:
  edge:
  data:

services:
  db:
    networks: [data]
    # tidak ada ports:

  api:
    networks: [edge, data]
    # tidak ada ports:

  web:
    networks: [edge]
    # tidak ada ports:

  caddy:
    networks: [edge]
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"

  backup:
    networks: [data]
    # tidak ada ports:
```

### 3.5 Pola file Compose untuk dev/prod

Docker mendukung multiple Compose files dengan `-f`; file berikutnya merge/override file sebelumnya. Untuk multi-value seperti `ports`, Compose meng-concatenate nilai, bukan menggantinya. Dokumentasi produksi Docker sendiri memakai pola base canonical + override dev yang menambah port/code mount + file produksi terpisah. Sumber: https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/

Panduan “Use Compose in production” juga menyarankan penyesuaian produksi seperti menghapus bind mount source code agar kode tetap di dalam image/container, mengubah environment/logging untuk produksi, menentukan restart policy, dan menambah service operasional. Untuk redeploy satu service setelah perubahan kode, dokumentasi memberi pola `docker compose build web` lalu `docker compose up --no-deps -d web`. Sumber: https://docs.docker.com/compose/how-tos/production/

**Implikasi penting:** karena compose Svara saat ini memiliki port loopback di file utama, jangan berasumsi `ports: []` di override produksi selalu menghapus port base tanpa verifikasi `docker compose config`. Pola yang lebih aman adalah:

- `compose.yaml`: canonical tanpa port host untuk `db`/`api`/`web`.
- `compose.override.yaml` atau `compose.dev.yaml`: menambah port loopback untuk debugging lokal.
- `compose.prod.yaml`: menambah `caddy`, `backup`, network produksi, logging, secret, dan env produksi.
- Selalu validasi output akhir dengan `docker compose -f compose.yaml -f compose.prod.yaml config` sebelum deploy.

### 3.6 Secrets

Image PostgreSQL resmi mendukung pola `_FILE` untuk beberapa variabel seperti `POSTGRES_PASSWORD`, `POSTGRES_USER`, `POSTGRES_DB`, dan `POSTGRES_INITDB_ARGS`; file yang ditunjuk dibaca untuk mengisi variabel. Docker Hub juga menyarankan Docker secrets sebagai mekanisme aman. Sumber: https://hub.docker.com/_/postgres dan https://github.com/docker-library/docs/blob/master/postgres/README.md

Compose mendukung top-level `secrets` berbasis file/environment dan service-level secret target. Dokumentasi service-level long syntax menyatakan atribut `uid`, `gid`, dan `mode` tidak diimplementasikan di Docker Compose ketika source secret adalah `file`, karena mekanisme bind-mount tidak memungkinkan uid remapping; permission file host tetap penting. Sumber: https://docs.docker.com/reference/compose-file/secrets/ dan https://docs.docker.com/reference/compose-file/services/#long-syntax-5

**Rekomendasi:**

- Simpan password/database credential di file secret host dengan permission ketat dan jangan commit ke repo.
- Gunakan `POSTGRES_PASSWORD_FILE` untuk bootstrap database bila memungkinkan.
- `DATABASE_URL` aplikasi saat ini masih berbasis env/URL, sehingga perlu mekanisme entrypoint templating atau dukungan `_FILE` khusus aplikasi. Jangan mengklaim aplikasi sudah mendukung ini sebelum implementasi diverifikasi.
- Untuk file certificate/key Caddy, mount read-only dan permission host ketat.

## 4. Image PostgreSQL Docker Hub

### 4.1 Inisialisasi dan kredensial

Dokumentasi image resmi `postgres` menyatakan:

- `POSTGRES_PASSWORD` wajib dan tidak boleh kosong/undefined kecuali metode auth eksplisit diubah.
- `POSTGRES_USER` opsional; user tersebut dibuat sebagai superuser dan database default dengan nama sama dibuat. Default `POSTGRES_USER` adalah `postgres`.
- `POSTGRES_DB` mengganti nama database default; defaultnya mengikuti `POSTGRES_USER`.
- Variabel Docker-specific hanya berpengaruh saat data directory kosong/pada inisialisasi pertama. Mengubah variabel tidak mengubah database yang sudah ada pada startup berikutnya.
- Image mengatur `trust` authentication untuk koneksi lokal di dalam container, tetapi koneksi dari luar container tetap memerlukan password. Default `POSTGRES_HOST_AUTH_METHOD` modern adalah `scram-sha-256` untuk PostgreSQL 14+.
- Script `/docker-entrypoint-initdb.d` hanya dijalankan saat inisialisasi data directory kosong. Selama proses init, server sementara hanya listen pada Unix socket, bukan TCP.

Sumber: https://hub.docker.com/_/postgres dan https://github.com/docker-library/docs/blob/master/postgres/README.md; detail entrypoint socket-only server sementara: https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh

**Implikasi untuk Svara:**

- Role aplikasi non-superuser di init script sudah sesuai arah least privilege, tetapi script hanya efektif pada cluster baru. Rotasi password atau perubahan role pada volume lama tidak akan terjadi otomatis lewat perubahan env.
- Jangan memakai superuser `POSTGRES_USER` sebagai user runtime aplikasi. Dokumenkan bahwa `APP_DB_*` adalah credential runtime yang berbeda dari bootstrap superuser.
- Untuk healthcheck `db`, pertimbangkan memakai koneksi TCP eksplisit:

```yaml
test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -p 5432 -U \"$${POSTGRES_USER:-postgres}\" -d \"$${POSTGRES_DB:-postgres}\""]
```

Alasannya, server sementara init image hanya listen di Unix socket; healthcheck Unix-socket dapat berpotensi terlihat accepting sebelum init scripts selesai. `pg_isready` sendiri mengembalikan `0` saat server accepting connections, `1` rejecting connections, `2` no response, dan `3` no attempt; nilai user/password/database tidak harus valid untuk menentukan status server, tetapi attempt auth gagal dapat tercatat. Sumber: https://www.postgresql.org/docs/17/app-pg-isready.html

### 4.2 Volume data dan upgrade major

Dokumentasi image resmi memberi peringatan penting tentang lokasi mount:

- Untuk PostgreSQL 17 ke bawah, mount persistent volume pada `/var/lib/postgresql/data`, bukan `/var/lib/postgresql`.
- Pada PostgreSQL 18+, `PGDATA` berubah menjadi path version-specific seperti `/var/lib/postgresql/18/docker` dan `VOLUME` image berubah ke `/var/lib/postgresql`.

Sumber: https://hub.docker.com/_/postgres dan https://github.com/docker-library/docs/blob/master/postgres/README.md

**Implikasi:**

- Konfigurasi Svara saat ini (`postgres:17-alpine` + `/var/lib/postgresql/data`) benar.
- Upgrade ke PostgreSQL 18+ bukan perubahan tag trivial; path volume dan prosedur migrasi major harus direncanakan. Lakukan logical dump/restore atau prosedur upgrade yang teruji, bukan hanya menukar image pada data directory lama.
- Pin image pada major/minor/digest yang disetujui untuk produksi agar upgrade tidak terjadi tidak sengaja. Ini adalah rekomendasi operasional umum, bukan fitur khusus image.

### 4.3 Volume bukan backup

PostgreSQL menyatakan file-system backup langsung memiliki dua restriksi utama: server harus dimatikan untuk hasil usable, dan backup file hanya valid untuk seluruh cluster, bukan table/database individual. Half-measures seperti melarang koneksi tidak bekerja. Alternatif snapshot konsisten tetap menghasilkan state seperti crash dan memerlukan WAL lengkap. Sumber: https://www.postgresql.org/docs/17/backup-file.html

**Rekomendasi:** volume `svara_pgdata` tetap dipakai untuk persistensi, tetapi backup produksi utama memakai logical dump. Snapshot volume dapat menjadi lapisan tambahan bila infrastruktur storage mendukung snapshot konsisten dan prosedur recovery diuji, tetapi jangan menjadikannya satu-satunya mekanisme backup.

## 5. Backup PostgreSQL: format dan restore

### 5.1 Karakteristik `pg_dump`

Dokumentasi PostgreSQL 17 menyatakan `pg_dump` membuat backup konsisten meskipun database sedang dipakai dan tidak memblokir reader/writer. Ia hanya men-dump satu database; objek cluster-wide seperti role dan tablespace tidak ikut dan memerlukan `pg_dumpall`. Sumber: https://www.postgresql.org/docs/17/app-pgdump.html

Catatan keamanan penting: restore menjalankan output dump sebagai superuser yang dipilih operator; dump dari sumber tidak tepercaya dapat berisi arbitrary code dan harus diinspeksi. Sumber: https://www.postgresql.org/docs/17/app-pgdump.html

Kompatibilitas versi juga penting: output `pg_dump` diharapkan dapat dimuat ke server PostgreSQL yang lebih baru daripada versi `pg_dump`; `pg_dump` dapat membaca server yang lebih lama, tetapi tidak dapat men-dump server yang lebih baru daripada major version `pg_dump` itu sendiri. Loading ke server major version yang lebih lama tidak dijamin. Karena server Svara adalah PostgreSQL 17, gunakan client `pg_dump` 17 atau lebih baru; client 17 yang sama adalah pilihan paling sederhana dan reproducible. Untuk kasus lintas major version, PostgreSQL merekomendasikan `--quote-all-identifiers`. Sumber: https://www.postgresql.org/docs/17/app-pgdump.html

### 5.2 Perbandingan format

| Format | Karakteristik utama | Kesesuaian untuk Svara |
|---|---|---|
| `plain` | SQL text default; direstore dengan `psql`, bukan `pg_restore`. | Portabel dan mudah diinspeksi, tetapi besar dan kurang nyaman untuk selective/parallel restore. |
| `custom` (`-Fc`) | Arsip binary satu file; compressed by default; seleksi/reorder objek; parallel restore. | **Rekomendasi utama**: satu artefak mudah dienkripsi/upload/verify. |
| `directory` (`-Fd`) | Satu direktori berisi banyak file; compressed by default; satu-satunya format yang mendukung parallel dump. | Menarik untuk database sangat besar, tetapi upload recursive dan cleanup lebih kompleks. |
| `tar` | Arsip tar; tidak mendukung kompresi menurut dokumentasi PostgreSQL. | Tidak direkomendasikan sebagai baseline. |

Sumber: https://www.postgresql.org/docs/17/app-pgdump.html

`pg_restore` dapat restore langsung ke database dengan `-d` atau menghasilkan script SQL. `--clean` menghapus objek sebelum recreate; ini berguna pada database non-kosong tetapi biasanya tidak diperlukan pada database kosong. `--jobs/-j` hanya untuk custom/directory archive, input harus file/directory reguler, dan tidak kompatibel dengan `--single-transaction`. Sumber: https://www.postgresql.org/docs/17/app-pgrestore.html

**Rekomendasi backup command konseptual:**

```sh
pg_dump \
  --host db \
  --username postgres \
  --dbname "$APP_DB_NAME" \
  --format=custom \
  --file "/work/${BACKUP_NAME}.dump"
```

Sesuaikan user backup dengan model privilege Svara. Dokumentasi `pg_dump` mencatat backup seluruh database hampir selalu memerlukan superuser karena harus membaca semua objek; credential superuser backup harus dilindungi dan tidak dipakai aplikasi. Sumber: https://www.postgresql.org/docs/17/app-pgdump.html

Untuk autentikasi client, PostgreSQL tidak merekomendasikan `PGPASSWORD` karena pada beberapa OS non-root user dapat melihat environment process lewat `ps`; dokumentasi menyarankan password file. File password memakai format `hostname:port:database:username:password`, dapat dipilih lewat `PGPASSFILE`, dan pada Unix permission-nya harus menolak akses group/world misalnya `0600` atau akan diabaikan. Sumber: https://www.postgresql.org/docs/17/libpq-envars.html dan https://www.postgresql.org/docs/17/libpq-pgpass.html

**Implikasi:** sidecar sebaiknya memakai secret file `.pgpass` dengan entry spesifik seperti `db:5432:<db>:<user>:<password>` dan `PGPASSFILE` menunjuk ke file itu, bukan menaruh password superuser di command line atau env umum container.

### 5.3 Role dan objek cluster-wide

Karena `pg_dump` tidak memasukkan role/tablespace, ada dua pola valid:

1. **Version-controlled provisioning**: init scripts/migration infrastructure membuat ulang role dan database pada cluster kosong, lalu dump dipulihkan. Ini cocok dengan Svara karena init script sudah membuat role aplikasi.
2. **Backup globals tambahan**: jalankan `pg_dumpall --globals-only` untuk role/tablespace dan simpan terenkripsi terpisah.

Dokumentasi PostgreSQL menyatakan role dan tablespace perlu `pg_dumpall`; `--globals-only` dapat dipakai untuk data cluster-wide saja. Sumber: https://www.postgresql.org/docs/17/backup-dump.html

**Rekomendasi Svara:** mulai dengan pola 1 untuk database aplikasi, tetapi evaluasi pola 2 bila ada role/manual grants yang tidak terrepresentasi penuh di migration/init scripts.

### 5.4 Runbook restore yang direkomendasikan

PostgreSQL menyarankan restore ke database kosong yang dibuat dari `template0`, terutama bila `template1` dimodifikasi. Setelah restore, disarankan menjalankan `ANALYZE`. Sumber: https://www.postgresql.org/docs/17/backup-dump.html

Runbook konseptual:

```sh
# 1. Hentikan service aplikasi agar tidak menulis selama recovery.
docker compose stop api web

# 2. Download artefak terenkripsi dari R2, decrypt ke workspace sementara.
# 3. Buat database kosong dari template0.
createdb --host db --username postgres -T template0 "$RESTORE_DB_NAME"

# 4. Restore archive custom.
pg_restore \
  --host db \
  --username postgres \
  --dbname "$RESTORE_DB_NAME" \
  --exit-on-error \
  "/work/${BACKUP_NAME}.dump"

# 5. Optimizer statistics.
psql --host db --username postgres --dbname "$RESTORE_DB_NAME" -c 'ANALYZE;'
```

Runbook di atas adalah pola validasi/restore ke database staging. Untuk cutover produksi, operator harus memilih secara eksplisit antara mengarahkan aplikasi ke database hasil restore atau mengganti database produksi setelah backup/snapshot tambahan; jangan mengubah nama database atau menghapus cluster aktif sebagai side effect script tanpa persetujuan operasional.

Untuk database kosong, `--clean` biasanya tidak diperlukan. `--single-transaction` dapat memberi restore atomik untuk database kecil, tetapi tidak kompatibel dengan `--jobs`; untuk database besar, restore partial dapat di-drop/dibuat ulang karena target memang database restore kosong. Sumber: https://www.postgresql.org/docs/17/app-pgrestore.html

**Validasi minimal:**

- `pg_restore --list` untuk memastikan table of contents archive dapat dibaca; ini bukan bukti penuh bahwa semua data valid.
- Uji decrypt file terenkripsi.
- Uji restore berkala ke database kosong terpisah dan jalankan smoke query/migration check.
- Uji aplikasi terhadap database hasil restore sebelum mengalihkan traffic produksi.

## 6. Sidecar backup terjadwal dan Cloudflare R2

### 6.1 Desain sidecar

**Rekomendasi implementasi:**

- Sidecar image berisi PostgreSQL client major 17, AWS CLI v2, dan `age`.
- Sidecar join network `data`, `depends_on.db.condition: service_healthy`, tidak publish port.
- Secret kredential database, credential R2, dan recipient/key material tidak dibake ke image.
- Backup dump dibuat di scratch directory lokal container; artefak plaintext dihapus segera setelah enkripsi/upload.
- Gunakan object key deterministic dan timezone UTC, contoh `postgres/YYYY/MM/DD/svara-YYYYMMDDTHHMMSSZ.dump.age`.
- Setelah upload, verifikasi objek dengan `head-object`/list. Verification terbaik tetap decrypt + `pg_restore --list` dan restore berkala.
- Sidecar adalah supervisor loop serial: satu backup tidak overlap dengan backup berikutnya. Bila satu run gagal, tulis log jelas dan tetap tunggu jadwal berikutnya; alert operasional dipicu dari absennya backup sukses.

Perbandingan scheduler yang perlu diputuskan saat implementasi:

| Pendekatan | Kelebihan | Kekurangan/risiko | Rekomendasi |
|---|---|---|---|
| Long-running sidecar dengan loop internal | Self-contained di Compose; dependency network/secret sama; mudah dipaketkan | Scheduler custom harus benar soal timezone, overlap, error handling, dan monitoring; container selalu berjalan | **Baseline paling portable** untuk paket Compose produksi |
| Scheduler host menjalankan one-shot `docker compose run backup` | Tidak ada loop container yang selalu hidup; memakai scheduler operasional host yang sudah ada | Deployment tidak self-contained; host timer/cron harus dipasang dan diuji terpisah; path project/env/secret harus stabil | Alternatif valid bila server sudah punya standar host scheduling |
| Compose `jobs` + `triggers.schedule` | Model one-shot native Compose dan engine menyimpan run record | Experimental dan memerlukan engine extension non-default | Jangan jadikan baseline saat ini; evaluasi ulang setelah stable |

Compose memiliki fitur `jobs`/`triggers.schedule`, tetapi dokumentasinya menyatakan fitur itu experimental dan memerlukan Docker Engine jobs extension yang secara default nonaktif; engine minimum yang disebut dokumentasi adalah Docker Engine 29.10.0/API 1.57. Karena itu jangan dijadikan baseline sampai maturity dan versi engine target diverifikasi. Sumber: https://docs.docker.com/compose/how-tos/jobs/ , https://docs.docker.com/reference/compose-file/jobs/ , dan https://docs.docker.com/engine/daemon/jobs

### 6.2 Credential R2 dan AWS CLI

Cloudflare R2 menyediakan S3-compatible API pada endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`. Region bucket untuk S3 API adalah `auto`; nilai kosong dan `us-east-1` dialiaskan ke `auto`. Sumber: https://developers.cloudflare.com/r2/api/s3/api/

Dokumentasi Cloudflare untuk AWS CLI menunjukkan:

- Generate Access Key ID/Secret Access Key R2.
- `Default region name` dapat diisi `auto` karena diperlukan SDK tetapi tidak digunakan oleh R2.
- Operasi CLI memakai `--endpoint-url https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.

Sumber: https://developers.cloudflare.com/r2/examples/aws/aws-cli/

Panduan CLI R2 menunjukkan upload/download/list memakai `aws s3 cp` dan `aws s3 ls`, serta instruksi token: pilih permission **Object Read & Write** dan bucket yang ingin diakses; secret access key tidak dapat dilihat lagi setelah pembuatan. Sumber: https://developers.cloudflare.com/r2/get-started/cli/

Referensi resmi AWS CLI menyatakan `aws s3 cp` menyalin file lokal/object S3 ke lokasi lokal/S3 lain dan mendukung global option `--endpoint-url` untuk mengoverride URL default command. Referensi `head-object` menyatakan operasi HEAD mengambil metadata object tanpa mengembalikan body object. Sumber: https://docs.aws.amazon.com/cli/latest/reference/s3/cp.html dan https://docs.aws.amazon.com/cli/latest/reference/s3api/head-object.html

R2 compatibility matrix menyatakan operasi object-level `PutObject`, `GetObject`, `HeadObject`, `ListObjectsV2`, `DeleteObject`, dan multipart upload diimplementasikan, dengan beberapa fitur AWS yang tidak diimplementasikan. Sumber: https://developers.cloudflare.com/r2/api/s3/api/

Contoh konseptual upload:

```sh
aws s3 cp \
  "/work/${BACKUP_NAME}.dump.age" \
  "s3://${R2_BACKUP_BUCKET}/postgres/${UTC_DATE_PATH}/${BACKUP_NAME}.dump.age" \
  --endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

aws s3api head-object \
  --bucket "$R2_BACKUP_BUCKET" \
  --key "postgres/${UTC_DATE_PATH}/${BACKUP_NAME}.dump.age" \
  --endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
```

**Rekomendasi keamanan R2:**

- Buat bucket backup terpisah dari bucket evidence/storage aplikasi yang sudah ada di `.env.example`.
- Token backup hanya Object Read & Write pada bucket backup, bukan token account-wide.
- Jangan aktifkan public access untuk bucket backup.
- Pertimbangkan lifecycle delete berdasarkan prefix `postgres/` sesuai retensi. Object lifecycle R2 dapat expire object berdasarkan umur/prefix; objek biasanya dihapus dalam 24 jam setelah expiration dan tidak lagi billable setelah deleted. Sumber: https://developers.cloudflare.com/r2/buckets/object-lifecycles/

### 6.3 Retensi

Contoh kebijakan awal yang dapat dipertimbangkan, lalu disesuaikan kebutuhan bisnis/compliance:

- Harian 14 hari.
- Mingguan 8 minggu.
- Bulanan 12 bulan.

R2 lifecycle bekerja berdasarkan prefix/umur dan bukan scheduler logika “pertahankan satu per minggu/bulan” yang kompleks. Untuk retensi berjenjang, implementasi dapat memakai prefix berbeda (`daily/`, `weekly/`, `monthly/`) dengan lifecycle rule berbeda. Ini adalah pola implementasi turunan dari kemampuan prefix+expiration yang didokumentasikan Cloudflare. Saat lifecycle diterapkan dari file JSON, Cloudflare menyatakan operasi itu menggantikan konfigurasi lifecycle penuh bucket, jadi rule lama yang masih diperlukan harus ikut disertakan. Sumber: https://developers.cloudflare.com/r2/buckets/object-lifecycles/

## 7. Enkripsi backup

### 7.1 Rekomendasi utama: age recipient public-key

`age` mendukung enkripsi ke recipient public key dan decrypt memakai identity/private key. Man page `age` menyatakan recipient dapat diberikan berulang, file dapat didekripsi oleh setiap recipient secara independen, output terenkripsi bersifat binary dan non-malleable, serta mode `--passphrase` meminta passphrase secara interaktif dari terminal. Man page `age-keygen` menyatakan tool menghasilkan key pair native age, menulis identity `AGE-SECRET-KEY-...`, dan versi terkini memiliki opsi `-pq` untuk hybrid ML-KEM-768 + X25519. Sumber: https://github.com/FiloSottile/age/blob/main/doc/age.1.html dan https://github.com/FiloSottile/age/blob/main/doc/age-keygen.1.html; spesifikasi format: https://age-encryption.org/v1

**Rekomendasi:**

- Generate identity offline atau di secret manager, bukan di host produksi biasa.
- Pasang hanya public recipient di environment/secret sidecar backup untuk enkripsi.
- Simpan private identity minimal di dua lokasi recovery yang aman dan terpisah dari host maupun bucket backup.
- Pertimbangkan beberapa recipient untuk break-glass/operator recovery.
- Rotasi key terdokumentasi dan uji decrypt setiap perubahan key.

Contoh konseptual:

```sh
# Offline/key management. Untuk age versi terkini yang mendukungnya,
# -pq menghasilkan hybrid ML-KEM-768 + X25519 identity:
age-keygen -pq -o backup-identity.txt
# Fallback untuk versi age yang lebih lama: age-keygen -o backup-identity.txt

# Pada backup job, hanya public recipient yang dipakai:
age -r "$AGE_BACKUP_RECIPIENT" \
  -o "/work/${BACKUP_NAME}.dump.age" \
  "/work/${BACKUP_NAME}.dump"

# Restore:
age -d -i backup-identity.txt \
  -o "/work/${BACKUP_NAME}.dump" \
  "/work/${BACKUP_NAME}.dump.age"
```

### 7.2 Alternatif: GPG symmetric

Manual GnuPG menyatakan opsi `--passphrase-fd`, `--passphrase-file`, dan `--passphrase` untuk passphrase. Sejak GnuPG 2.0 passphrase semacam itu hanya dipakai bila `--batch`; sejak GnuPG 2.1 juga memerlukan `--pinentry-mode loopback`. Dokumentasi memperingatkan passphrase dalam file questionable security bila user lain dapat membacanya, dan passphrase langsung di command line sangat questionable pada sistem multi-user. Sumber: https://www.gnupg.org/documentation/manuals/gnupg/GPG-Esoteric-Options.html

Opsi `--s2k-count` dapat mengoverride iteration count; auto-calibration default menargetkan sekitar 100 ms untuk mangle passphrase. Sumber: https://www.gnupg.org/documentation/manuals/gnupg/Agent-Options.html

Manual juga menyatakan `--symmetric` default memakai AES-256, dapat dipilih dengan `--cipher-algo`; `--use-ocb-sym` memakai OCB untuk symmetric-only encryption, sedangkan defaultnya legacy CFB+MDC. OCB adalah mode authenticated encryption modern dan decryption didukung sejak GnuPG 2.2.21. Sumber: https://gnupg.org/documentation/manuals/gnupg/Operational-GPG-Commands.html dan https://gnupg.org/documentation/manuals/gnupg/OpenPGP-Options.html

Bila GPG dipakai sebagai fallback:

```sh
gpg --batch --yes \
  --pinentry-mode loopback \
  --passphrase-file /run/secrets/backup_passphrase \
  --cipher-algo AES256 \
  --use-ocb-sym \
  --symmetric \
  --output "/work/${BACKUP_NAME}.dump.gpg" \
  "/work/${BACKUP_NAME}.dump"
```

Catatan: gunakan generated passphrase berentropi tinggi, permission secret ketat, dan uji versi GPG target. Versi/build GnuPG memengaruhi dukungan opsi seperti `--use-ocb-sym`; bila opsi itu tidak tersedia, jangan asumsikan command fallback identik lintas host tanpa uji encrypt/decrypt.

### 7.3 Mengapa `openssl enc` bukan rekomendasi utama

Manual OpenSSL `enc` menyatakan:

- `-salt` harus selalu dipakai bila key diturunkan dari password; tanpa salt password yang sama menghasilkan key yang sama dan rentan dictionary attack.
- `-pbkdf2` memakai PBKDF2, default 10000 iterations kecuali `-iter` diberikan; digest default sha-256.
- `-k`/`-kfile` adalah kompatibilitas lama dan digantikan `-pass`.
- Program `enc` tidak mendukung authenticated encryption modes seperti CCM/GCM dan tidak akan mendukungnya; padding dalam mode seperti CBC hanya memberi integrity check sangat lemah. Dokumentasi mengarahkan pemakaian CMS untuk bulk encryption.

Sumber: https://docs.openssl.org/master/man1/openssl-enc/ dan https://docs.openssl.org/master/man1/openssl-cms/

**Kesimpulan:** jangan menjadikan `openssl enc` baseline modern. Jika organisasi mewajibkan OpenSSL/FIPS, evaluasi `openssl cms` berbasis certificate sebagai desain terpisah, bukan command `enc` sederhana.

## 8. Caddy reverse proxy dan TLS manual

### 8.1 Routing internal

Directive `reverse_proxy` mendukung upstream statis/dinamis, load balancing, active/passive health checks, retries, transport config, dan header manipulation. Contoh dasar adalah `reverse_proxy localhost:9005`; untuk Compose gunakan service name seperti `api:3001`, bukan `localhost`. Panduan Docker resmi Caddy memakai `image: caddy:<version>` dan meminta operator mengisi nomor versi, sehingga produksi sebaiknya tidak memakai floating tag `latest`. Sumber: https://caddyserver.com/docs/caddyfile/directives/reverse_proxy dan https://caddyserver.com/docs/running

Directive `handle` bersifat mutually exclusive dan block tanpa matcher menjadi fallback; cocok untuk routing `/api/*` ke API dan sisanya ke web. Sumber: https://caddyserver.com/docs/caddyfile/directives/handle

Sketsa Caddyfile:

```caddyfile
svara.example.org {
    tls /run/secrets/cf_origin_cert.pem /run/secrets/cf_origin_key.pem

    handle /api/* {
        reverse_proxy api:3001
    }

    handle {
        reverse_proxy web:3000
    }
}

http://svara.example.org {
    redir https://svara.example.org{uri} 308
}
```

Catatan implementasi:

- Jangan memakai `handle_path` untuk `/api/*` bila API mengharapkan prefix `/api` tetap ada, karena `handle_path` secara implisit memakai `uri strip_prefix` untuk menghapus prefix yang cocok. Sumber: https://caddyserver.com/docs/caddyfile/directives/handle_path
- Gunakan domain aktual; contoh di atas bukan konfigurasi final.
- `redir` default temporary 302, sedangkan status 3xx eksplisit dapat dipakai. Caddy automatic HTTPS memakai redirect 308. Sumber: https://caddyserver.com/docs/caddyfile/directives/redir

### 8.2 Manual TLS certificate

Directive `tls` menerima certificate/key manual dalam bentuk `tls <cert_file> <key_file>`. Dokumentasi menekankan default TLS Caddy sudah secure dan tidak perlu diubah tanpa alasan. Manual certificate juga masuk certificate automation cache; operator harus memahami interaksi dengan Automatic HTTPS. Sumber: https://caddyserver.com/docs/caddyfile/directives/tls

Automatic HTTPS Caddy default menyajikan HTTPS, merenew sertifikat, dan redirect HTTP ke HTTPS; konfigurasi eksplisit tidak ditimpa tetapi dapat ditambah. Manual certificate dapat mencegah sebagian/semua automatic HTTPS management untuk nama yang dicakup. Sumber: https://caddyserver.com/docs/automatic-https

**Rekomendasi:** karena sertifikat origin Cloudflare tidak diterbitkan lewat ACME Caddy, gunakan `tls <cert> <key>` eksplisit dan explicit HTTP redirect. Simpan key sebagai secret read-only, permission host ketat, dan jangan commit ke repo.

### 8.3 Header client IP dan Cloudflare

Caddy reverse proxy default meneruskan `Host`, serta men-set/augment `X-Forwarded-For`, `X-Forwarded-Proto`, dan `X-Forwarded-Host`. Nilai `X-Forwarded-*` yang masuk dari client diabaikan untuk mencegah spoofing kecuali proxy dipercaya. Dokumentasi Caddy menyatakan konfigurasi trusted proxy sebaiknya global pada `servers`, bukan per-proxy. Sumber: https://caddyserver.com/docs/caddyfile/directives/reverse_proxy

Global option syntax yang relevan:

```caddyfile
{
    servers {
        trusted_proxies static <cloudflare-cidrs...>
        trusted_proxies_strict
    }
}
```

`trusted_proxies static` menerima daftar CIDR; `trusted_proxies_strict` disarankan untuk downstream proxy seperti Cloudflare karena Cloudflare menambah remote address di sisi kanan `X-Forwarded-For`. Sumber: https://caddyserver.com/docs/caddyfile/options

Daftar IP resmi Cloudflare tersedia di https://www.cloudflare.com/ips/ dan merupakan definitive source untuk IPv4/IPv6. Karena daftar dapat berubah, hardcoding CIDR memerlukan proses update; alternatifnya, bila client IP asli tidak dibutuhkan aplikasi, jangan trust header tersebut sampai desain rate-limit/audit diputuskan.

**Implikasi aplikasi:** pengaturan Caddy harus dikoordinasikan dengan `TRUST_PROXY` aplikasi. Jangan mengaktifkan trust proxy luas tanpa verifikasi; kesalahan konfigurasi dapat merusak rate limit, audit IP, dan deteksi abuse.

## 9. Cloudflare Origin Certificate dan mode SSL/TLS

### 9.1 Origin CA

Dokumentasi Cloudflare Origin CA menyatakan:

- Origin CA certificate cocok hanya bila origin hanya menerima trafik dari record yang diproxy Cloudflare; sertifikat tidak dimaksudkan untuk kepercayaan browser langsung.
- Setelah dideploy, kompatibel dengan Strict SSL mode; panduan deployment Cloudflare mengarahkan SSL/TLS mode aplikasi ke Full (strict).
- Dibuat di dashboard SSL/TLS -> Origin Server -> Origin Certificates -> Create Certificate.
- Private key hanya dapat disalin saat pembuatan dan tidak terlihat lagi setelah keluar.
- Hostname/SAN dapat sampai 200; wildcard hanya satu level.
- Beberapa origin server memerlukan Cloudflare Origin CA root certificate/chain; Cloudflare menyediakan root PEM versi ECC dan RSA.
- Cloudflare tidak mengirim notifikasi kedaluwarsa origin CA certificate, sehingga expiry harus dilacak sendiri.

Sumber: https://developers.cloudflare.com/ssl/origin-configuration/origin-ca/

### 9.2 Full (strict)

Mode Full (strict) mengharuskan origin menerima HTTPS di port 443 dan menyajikan certificate unexpired yang diterbitkan public CA atau Cloudflare Origin CA, dengan CN/SAN yang cocok hostname. Jika tidak, pengunjung dapat melihat error 526. Sumber: https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/

**Rekomendasi:** pakai Full (strict), bukan Full/Flexible. Pantau expiry origin certificate dan buat runbook rotasi sebelum expiry.

### 9.3 Hardening tambahan opsional

Cloudflare Authenticated Origin Pulls/mTLS dapat memastikan origin hanya menerima request dari Cloudflare dan tersedia per zone/per hostname; fitur ini tidak kompatibel dengan Cloudflare Tunnel. Sumber: https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/

**Rekomendasi:** evaluasi sebagai hardening tahap berikutnya. Implementasinya memerlukan konfigurasi `client_auth` pada directive `tls` Caddy dan manajemen certificate trust pool; jangan digabungkan ke rollout pertama tanpa uji rollback.

## 10. Risiko/open questions sebelum implementasi

1. **Strategi restructuring Compose.** File utama saat ini berisi port loopback. Perlu diputuskan apakah base diubah menjadi production-safe atau dibuat compose produksi standalone. Validasi merge akhir dengan `docker compose config` wajib.
2. **Credential backup database.** Dokumentasi `pg_dump` menyatakan backup seluruh database hampir selalu butuh superuser. Perlu keputusan: memakai superuser postgres dengan secret ketat, atau merancang role backup khusus lalu membuktikan dump lengkap.
3. **Role/tablespace.** Saat ini role aplikasi dibuat oleh init script. Pastikan semua grants/role custom masa depan tetap terprovisi, atau tambahkan backup `pg_dumpall --globals-only` terenkripsi.
4. **Scheduler/monitoring.** Docker Compose bukan monitoring/backup scheduler penuh. Sidecar loop dapat mengeksekusi backup, tetapi tetap perlu alert eksternal untuk backup gagal/absen dan disk penuh.
5. **Retensi hukum/privacy.** Kebutuhan evidence/privacy Svara dapat memengaruhi retensi backup, akses operator, dan penghapusan. Lifecycle R2 harus disetujui, bukan ditebak dari contoh dokumen ini.
6. **Data non-database.** Backup PostgreSQL tidak mencakup volume evidence/privacy lokal maupun object storage aplikasi. Perlu keputusan apakah produksi wajib memakai S3/R2 aplikasi, atau volume lokal ikut dibackup dengan mekanisme terpisah yang tetap konsisten dengan kebutuhan privacy/evidence.
7. **Client IP trust.** Perlu keputusan terpadu antara Cloudflare, Caddy `trusted_proxies`, dan `TRUST_PROXY` aplikasi. Jangan mengaktifkan broad trust hanya untuk membuat rate limit “bekerja”.
8. **Upgrade PostgreSQL 18+.** Path volume berubah pada image PostgreSQL 18+, sehingga upgrade major harus menjadi project terpisah dengan dump/restore atau prosedur resmi yang diuji.
9. **Authenticated Origin Pulls.** Opsional, tetapi perlu desain certificate dan uji kompatibilitas sebelum diaktifkan.

## 11. Checklist implementasi yang direkomendasikan

### Fase 1 — fondasi Compose

- [ ] Restrukturisasi compose agar hanya reverse proxy yang publish port publik di produksi.
- [ ] Tambahkan network `edge` dan `data`.
- [ ] Tambahkan `logging` rotation pada seluruh long-running service.
- [ ] Pertahankan `depends_on` long syntax `service_healthy`.
- [ ] Validasi merged config dengan `docker compose config` sebelum deploy.

### Fase 2 — Caddy + Cloudflare

- [ ] Buat Origin CA certificate/key; simpan key dengan aman.
- [ ] Pasang manual certificate di Caddy via secret read-only.
- [ ] Routing `/api/*` ke `api:3001`, fallback ke `web:3000`.
- [ ] Publish `80`, `443/tcp`, `443/udp` hanya pada Caddy.
- [ ] Set mode SSL/TLS Cloudflare ke Full (strict).
- [ ] Jadwalkan tracking/rotasi expiry origin certificate.
- [ ] Uji HTTP redirect, HTTPS, endpoint web, endpoint API, dan behavior saat upstream down.

### Fase 3 — backup

- [ ] Buat image sidecar dengan PostgreSQL client 17, AWS CLI v2, age.
- [ ] Buat bucket R2 backup privat dan token scoped Object Read & Write.
- [ ] Implementasikan dump `custom` -> age encrypt -> upload -> head-object verification -> cleanup.
- [ ] Putuskan dan implementasikan backup terpisah untuk evidence/privacy lokal atau validasi bahwa storage aplikasi produksi memang berada di S3/R2 dengan perlindungan retensinya sendiri.
- [ ] Terapkan lifecycle expiration sesuai retensi.
- [ ] Tambahkan monitoring/alert untuk backup gagal/absen.
- [ ] Dokumentasikan rotasi key dan credential.

### Fase 4 — restore drill

- [ ] Download object backup terenkripsi.
- [ ] Decrypt dengan identity offline.
- [ ] Restore ke database kosong dari `template0`.
- [ ] Jalankan `ANALYZE` dan smoke query.
- [ ] Uji aplikasi pada database hasil restore.
- [ ] Catat waktu restore, ukuran dump, failure modes, dan improvement berikutnya.

## 12. Daftar sumber primer utama

### Docker / Compose

- Compose workload spec (`depends_on`, healthcheck): https://docs.docker.com/reference/compose-file/workload-spec/
- Compose service spec (`restart`, logging, ports): https://docs.docker.com/reference/compose-file/services/
- Compose container spec (`cpus`, `mem_limit`): https://docs.docker.com/reference/compose-file/container-spec/
- Compose jobs how-to: https://docs.docker.com/compose/how-tos/jobs/
- Compose jobs reference: https://docs.docker.com/reference/compose-file/jobs/
- Docker Engine jobs extension: https://docs.docker.com/engine/daemon/jobs
- Dockerfile `HEALTHCHECK`: https://docs.docker.com/reference/dockerfile/#healthcheck
- Restart policies engine: https://docs.docker.com/engine/containers/start-containers-automatically/
- Docker `json-file` logging driver: https://docs.docker.com/engine/logging/drivers/json-file/
- Compose networking: https://docs.docker.com/reference/compose-file/networks/
- Docker port publishing security: https://docs.docker.com/engine/network/port-publishing/
- Multiple Compose files/merge: https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/
- Use Compose in production: https://docs.docker.com/compose/how-tos/production/
- Compose secrets: https://docs.docker.com/reference/compose-file/secrets/

### PostgreSQL image dan PostgreSQL 17

- Docker Hub `postgres`: https://hub.docker.com/_/postgres
- README resmi image PostgreSQL: https://github.com/docker-library/docs/blob/master/postgres/README.md
- Entrypoint resmi image PostgreSQL: https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh
- `pg_isready`: https://www.postgresql.org/docs/17/app-pg-isready.html
- PostgreSQL libpq environment variables: https://www.postgresql.org/docs/17/libpq-envars.html
- PostgreSQL password file: https://www.postgresql.org/docs/17/libpq-pgpass.html
- `pg_dump`: https://www.postgresql.org/docs/17/app-pgdump.html
- `pg_restore`: https://www.postgresql.org/docs/17/app-pgrestore.html
- SQL dump backup/restore notes: https://www.postgresql.org/docs/17/backup-dump.html
- File-system level backup restrictions: https://www.postgresql.org/docs/17/backup-file.html

### Cloudflare R2 dan AWS CLI

- R2 CLI getting started: https://developers.cloudflare.com/r2/get-started/cli/
- R2 AWS CLI example: https://developers.cloudflare.com/r2/examples/aws/aws-cli/
- R2 S3 API compatibility: https://developers.cloudflare.com/r2/api/s3/api/
- R2 object lifecycles: https://developers.cloudflare.com/r2/buckets/object-lifecycles/
- AWS CLI `s3 cp`: https://docs.aws.amazon.com/cli/latest/reference/s3/cp.html
- AWS CLI `s3api head-object`: https://docs.aws.amazon.com/cli/latest/reference/s3api/head-object.html

### Enkripsi

- age repository/CLI documentation: https://github.com/FiloSottile/age
- age(1) man page: https://github.com/FiloSottile/age/blob/main/doc/age.1.html
- age-keygen(1) man page: https://github.com/FiloSottile/age/blob/main/doc/age-keygen.1.html
- age v1 specification: https://age-encryption.org/v1
- GnuPG passphrase options: https://www.gnupg.org/documentation/manuals/gnupg/GPG-Esoteric-Options.html
- GnuPG agent/S2K options: https://www.gnupg.org/documentation/manuals/gnupg/Agent-Options.html
- GnuPG operational commands: https://gnupg.org/documentation/manuals/gnupg/Operational-GPG-Commands.html
- GnuPG OpenPGP options/OCB: https://gnupg.org/documentation/manuals/gnupg/OpenPGP-Options.html
- OpenSSL `enc`: https://docs.openssl.org/master/man1/openssl-enc/
- OpenSSL `cms`: https://docs.openssl.org/master/man1/openssl-cms/

### Caddy dan Cloudflare SSL/TLS

- Caddy Docker Compose/running guide: https://caddyserver.com/docs/running
- Caddy `reverse_proxy`: https://caddyserver.com/docs/caddyfile/directives/reverse_proxy
- Caddy `handle`: https://caddyserver.com/docs/caddyfile/directives/handle
- Caddy `handle_path`: https://caddyserver.com/docs/caddyfile/directives/handle_path
- Caddy `redir`: https://caddyserver.com/docs/caddyfile/directives/redir
- Caddy `tls`: https://caddyserver.com/docs/caddyfile/directives/tls
- Caddy Automatic HTTPS: https://caddyserver.com/docs/automatic-https
- Caddy global options/trusted proxies: https://caddyserver.com/docs/caddyfile/options
- Cloudflare Origin CA: https://developers.cloudflare.com/ssl/origin-configuration/origin-ca/
- Cloudflare Full (strict): https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/
- Cloudflare Authenticated Origin Pulls: https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/
- Cloudflare IP ranges: https://www.cloudflare.com/ips/
