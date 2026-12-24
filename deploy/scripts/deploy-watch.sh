#!/bin/bash
# Watcher auto-deploy Svara (model pull) — jalan tiap menit lewat cron di VPS.
# Memeriksa ref GitHub; bila target bergerak, update repo lalu jalankan script deploy.
#
#   produksi: /opt/svara         mengikuti refs/heads/deploy/production (hanya commit lulus CI)
#   staging:  /opt/svara-staging mengikuti refs/heads/staging
#
# Anti-tumpang-tindih: flock. Anti-hammering: sha yang sama tidak dicoba ulang
# sebelum 15 menit setelah kegagalan terakhirnya. Log: /var/log/svara-deploy-watch.log
#
# Kabar email (opsional): isi DEPLOY_ALERT_TO di /opt/svara/deploy/.env; pengirimnya SMTP_* di berkas yang sama,
# untuk kedua lingkungan. Kosong = watcher bekerja persis seperti tanpa fitur ini. Pengiriman berjalan di latar
# belakang dengan batas waktu dan tidak pernah memengaruhi deploy. Berkas ini disalin lalu dijalankan sendiri oleh
# cron, jadi tidak boleh bergantung pada berkas lain di direktorinya.
set -uo pipefail

exec 9>/var/run/svara-deploy-watch.lock
[ "${1:-}" = --uji-kabar ] || flock -n 9 || exit 0

log() { printf '[watch] %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

# cooldown <sha> <marker>: 0 = boleh coba, 1 = masih masa tenang
cooldown() {
  local marker="/var/run/svara-deploy-fail-$2"
  [ -f "$marker" ] || return 0
  local isi waktu
  isi=$(cat "$marker" 2>/dev/null) || return 0
  [ "${isi%% *}" = "$1" ] || return 0   # sha beda = target baru, langsung coba
  waktu=$(stat -c %Y "$marker" 2>/dev/null || echo 0)
  [ $(( $(date +%s) - waktu )) -ge 900 ] && return 0
  return 1
}

tandai_gagal() { printf '%s\n' "$1" > "/var/run/svara-deploy-fail-$2"; }
bersihkan_gagal() { rm -f "/var/run/svara-deploy-fail-$1"; }

ENV_KABAR=/opt/svara/deploy/.env

# nilai_env <NAMA>: baca satu nilai tanpa men-source berkas (SMTP_FROM memuat < dan >).
nilai_env() {
  [ -r "$ENV_KABAR" ] || return 0
  awk -v nama="$1" '
    { sub(/\r$/, "") }
    index($0, nama "=") == 1 { nilai = substr($0, length(nama) + 2) }
    END {
      if (nilai ~ /^".*"$/ || nilai ~ /^\047.*\047$/) nilai = substr(nilai, 2, length(nilai) - 2)
      else { sub(/^#.*$/, "", nilai); sub(/[ \t]+#.*$/, "", nilai); sub(/[ \t]+$/, "", nilai) }
      print nilai
    }' "$ENV_KABAR"
}
PENERIMA=$(nilai_env DEPLOY_ALERT_TO)

umur() { echo $(( $(date +%s) - $(stat -c %Y "$1" 2>/dev/null || echo 0) )); }
label() { case "$1" in production) echo produksi ;; *) echo "$1" ;; esac; }
# Nilai di dalam tanda kutip berkas konfigurasi curl.
kutip() { local nilai="${1//\\/\\\\}"; printf '%s' "${nilai//\"/\\\"}"; }

# kirim_email <subjek> <isi>: kredensial masuk ke curl lewat stdin, bukan argumen proses. Keluaran curl dibuang;
# hanya kode keluarnya yang dicatat.
kirim_email() {
  local host port user pass from pesan alamat skema=smtp kode
  host=$(nilai_env SMTP_HOST); port=$(nilai_env SMTP_PORT); port=${port:-587}
  user=$(nilai_env SMTP_USER); pass=$(nilai_env SMTP_PASS); from=$(nilai_env SMTP_FROM)
  if [ -z "$host" ] || [ -z "$user" ] || [ -z "$pass" ] || [ -z "$from" ]; then
    log "kabar: SMTP_HOST/USER/PASS/FROM belum lengkap di $ENV_KABAR"
    return 1
  fi
  [ "$port" = 465 ] && skema=smtps
  pesan=$(mktemp /var/run/svara-alert.XXXXXX) || return 1
  {
    printf 'From: %s\nTo: %s\nSubject: %s\nDate: %s\n' "$from" "$PENERIMA" "$1" "$(date -R)"
    printf 'MIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\n%s\n' "$2"
  } | sed 's/$/\r/' > "$pesan"
  alamat=${from##*<}
  {
    printf 'url = "%s://%s:%s"\n' "$skema" "$host" "$port"
    printf 'user = "%s"\n' "$(kutip "$user:$pass")"
    printf 'mail-from = "%s"\n' "$(kutip "${alamat%%>*}")"
    printf '%s\n' "$PENERIMA" | tr ',' '\n' | sed -e 's/[[:space:]"\\]//g' -e '/^$/d' -e 's/.*/mail-rcpt = "&"/'
    printf 'upload-file = "%s"\nssl-reqd\nsilent\nconnect-timeout = 10\nmax-time = 20\n' "$pesan"
  } | timeout -k 5 25 curl -q --config - >/dev/null 2>&1
  kode=$?
  rm -f "$pesan"
  [ "$kode" = 0 ] || log "kabar: email gagal dikirim (kode curl $kode)"
  return "$kode"
}

# kabari <nama> <jalur> <kunci> <subjek> <isi>: satu email per kunci. Kunci yang sudah terkirim dicatat di berkas
# status; kiriman yang gagal dicoba lagi paling cepat 15 menit kemudian. Kunci "pulih..." menutup gangguan. Status ada
# di /var/run (tmpfs) seperti penanda gagal di atas, sehingga disk yang penuh tetap bisa dikabarkan dan tidak berulang.
kabari() {
  [ -n "$PENERIMA" ] || return 0
  local status="/var/run/svara-alert-$1-$2" kunci="$3" subjek="$4" isi="$5"
  grep -qxF -- "$kunci" "$status" 2>/dev/null && return 0
  [ "$(cat "$status.coba" 2>/dev/null)" = "$kunci" ] && [ "$(umur "$status.coba")" -lt 900 ] && return 0
  printf '%s\n' "$kunci" > "$status.coba" || return 0
  (
    kirim_email "$subjek" "$isi" || exit 0
    case "$kunci" in
      pulih*) rm -f "$status" ;;
      *) printf '%s\n' "$kunci" >> "$status" ;;
    esac
    log "kabar terkirim: $subjek"
  ) 9>&- </dev/null >>/var/log/svara-deploy-watch.log 2>&1 &   # fd 9 ditutup: kiriman lambat tidak menahan lock
}

# ada_gangguan <nama> <jalur>: 0 bila pernah ada kabar gangguan yang belum ditutup
ada_gangguan() { [ -n "$PENERIMA" ] && [ -s "/var/run/svara-alert-$1-$2" ]; }

# kabari_gagal <nama> <sha> <sha terdeploy> <sebab>
kabari_gagal() {
  kabari "$1" deploy "$2" "[Svara] Deploy $(label "$1") gagal: ${2:0:7}" "Deploy $(label "$1") gagal. $4

Commit yang gagal: $2
Versi terakhir yang berhasil: $3
Waktu: $(date -u '+%Y-%m-%d %H:%M UTC')

Watcher mencoba lagi otomatis. Email ini dikirim sekali untuk commit ini, lalu sekali lagi saat deploy berhasil.
Situs bisa tetap berjalan dengan versi lama, jadi periksa log di VPS:
  tail -n 200 /var/log/svara-deploy-watch.log"
}

kabari_pulih() {
  ada_gangguan "$1" deploy || return 0
  kabari "$1" deploy "pulih:$2" "[Svara] Deploy $(label "$1") berhasil lagi: ${2:0:7}" "Deploy $(label "$1") sudah berhasil setelah kegagalan sebelumnya.

Commit yang terpasang: $2
Waktu: $(date -u '+%Y-%m-%d %H:%M UTC')"
}

# Gangguan jaringan sesaat tidak dikabarkan: fetch harus gagal terus selama 30 menit.
fetch_gagal() {
  [ -n "$PENERIMA" ] || return 0
  local sejak="/var/run/svara-alert-$1-fetch.sejak"
  [ -e "$sejak" ] || : > "$sejak"
  [ "$(umur "$sejak")" -ge 1800 ] || return 0
  kabari "$1" fetch gagal "[Svara] Watcher $(label "$1") tidak bisa membaca GitHub" "Watcher deploy $(label "$1") gagal mengambil kode dari GitHub selama 30 menit atau lebih. Selama ini berlangsung, rilis baru tidak akan terpasang.

Periksa di VPS: koneksi ke github.com, akses repo, dan sisa ruang disk.
Waktu: $(date -u '+%Y-%m-%d %H:%M UTC')

Email ini dikirim sekali, lalu sekali lagi saat watcher kembali normal."
}

fetch_pulih() {
  [ -n "$PENERIMA" ] || return 0
  rm -f "/var/run/svara-alert-$1-fetch.sejak"
  ada_gangguan "$1" fetch || return 0
  kabari "$1" fetch pulih "[Svara] Watcher $(label "$1") kembali normal" "Watcher deploy $(label "$1") sudah bisa mengambil kode dari GitHub lagi.
Waktu: $(date -u '+%Y-%m-%d %H:%M UTC')"
}

deploy_satu() {
  # $1 nama, $2 dir repo, $3 ref target
  local nama="$1" dir="$2" ref="$3"
  [ -d "$dir/.git" ] || { log "$nama: $dir bukan repo git — dilewati"; return; }
  git -C "$dir" fetch -q origin '+refs/heads/*:refs/remotes/origin/*' 2>/dev/null || { log "$nama: fetch gagal (jaringan?) — coba lagi menit depan"; fetch_gagal "$nama"; return; }
  fetch_pulih "$nama"
  local target deployed
  target=$(git -C "$dir" rev-parse "origin/$ref" 2>/dev/null) || { log "$nama: ref $ref belum ada di origin — dilewati"; return; }
  deployed=$(cat "/var/lib/svara-deployed-$nama" 2>/dev/null || echo none)
  [ "$target" = "$deployed" ] && { kabari_pulih "$nama" "$target"; return 0; }
  cooldown "$target" "$nama" || return 0

  log "$nama: target baru ${target:0:7} (terdeploy: ${deployed:0:7}) — mulai deploy"
  # Script deploy diekstrak dari commit target (git show), bukan working tree:
  # working tree boleh tertinggal jauh, object store selalu punya versi target.
  if ! git -C "$dir" show "$target:deploy/scripts/deploy-$nama.sh" > "/tmp/.deploy-run-$nama.sh" 2>/dev/null || [ ! -s "/tmp/.deploy-run-$nama.sh" ]; then
    log "$nama: script deploy tidak ditemukan di commit ${target:0:7} — deploy dibatalkan"
    kabari_gagal "$nama" "$target" "$deployed" "Skrip deploy/scripts/deploy-$nama.sh tidak ditemukan di commit itu."
    return
  fi
  if bash "/tmp/.deploy-run-$nama.sh" "$target" >>/var/log/svara-deploy-watch.log 2>&1; then
    printf '%s\n' "$target" > "/var/lib/svara-deployed-$nama"
    bersihkan_gagal "$nama"
    log "$nama: ${target:0:7} TERDEPLOY"
    kabari_pulih "$nama" "$target"
  else
    tandai_gagal "$target" "$nama"
    log "$nama: deploy ${target:0:7} GAGAL — detail di /var/log/svara-deploy-watch.log; coba lagi 15 menit atau saat target berubah"
    kabari_gagal "$nama" "$target" "$deployed" "Skrip deploy berhenti dengan galat."
  fi
}

# Uji manual setelan kabar; tidak memeriksa atau menjalankan deploy.
if [ "${1:-}" = --uji-kabar ]; then
  [ -n "$PENERIMA" ] || { log "kabar: DEPLOY_ALERT_TO kosong di $ENV_KABAR"; exit 1; }
  kirim_email '[Svara] Uji kabar deploy' 'Setelan kabar deploy Svara berfungsi. Tidak ada deploy yang gagal.' || exit 1
  log 'kabar: email uji terkirim'
  exit 0
fi

mkdir -p /var/lib
deploy_satu production /opt/svara deploy/production
deploy_satu staging /opt/svara-staging staging
