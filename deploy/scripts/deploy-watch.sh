#!/bin/bash
# Watcher auto-deploy Svara (model pull) — jalan tiap menit lewat cron di VPS.
# Memeriksa ref GitHub; bila target bergerak, update repo lalu jalankan script deploy.
#
#   produksi: /opt/svara         mengikuti refs/heads/deploy/production (hanya commit lulus CI)
#   staging:  /opt/svara-staging mengikuti refs/heads/staging
#
# Anti-tumpang-tindih: flock. Anti-hammering: sha yang sama tidak dicoba ulang
# sebelum 15 menit setelah kegagalan terakhirnya. Log: /var/log/svara-deploy-watch.log
set -uo pipefail

exec 9>/var/run/svara-deploy-watch.lock
flock -n 9 || exit 0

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

deploy_satu() {
  # $1 nama, $2 dir repo, $3 ref target
  local nama="$1" dir="$2" ref="$3"
  [ -d "$dir/.git" ] || { log "$nama: $dir bukan repo git — dilewati"; return; }
  git -C "$dir" fetch -q origin '+refs/heads/*:refs/remotes/origin/*' 2>/dev/null || { log "$nama: fetch gagal (jaringan?) — coba lagi menit depan"; return; }
  local target deployed
  target=$(git -C "$dir" rev-parse "origin/$ref" 2>/dev/null) || { log "$nama: ref $ref belum ada di origin — dilewati"; return; }
  deployed=$(cat "/var/lib/svara-deployed-$nama" 2>/dev/null || echo none)
  [ "$target" = "$deployed" ] && return 0
  cooldown "$target" "$nama" || return 0

  log "$nama: target baru ${target:0:7} (terdeploy: ${deployed:0:7}) — mulai deploy"
  # Script deploy diekstrak dari commit target (git show), bukan working tree:
  # working tree boleh tertinggal jauh, object store selalu punya versi target.
  if ! git -C "$dir" show "$target:deploy/scripts/deploy-$nama.sh" > "/tmp/.deploy-run-$nama.sh" 2>/dev/null || [ ! -s "/tmp/.deploy-run-$nama.sh" ]; then
    log "$nama: script deploy tidak ditemukan di commit ${target:0:7} — deploy dibatalkan"
    return
  fi
  if bash "/tmp/.deploy-run-$nama.sh" "$target" >>/var/log/svara-deploy-watch.log 2>&1; then
    printf '%s\n' "$target" > "/var/lib/svara-deployed-$nama"
    bersihkan_gagal "$nama"
    log "$nama: ${target:0:7} TERDEPLOY"
  else
    tandai_gagal "$target" "$nama"
    log "$nama: deploy ${target:0:7} GAGAL — detail di /var/log/svara-deploy-watch.log; coba lagi 15 menit atau saat target berubah"
  fi
}

mkdir -p /var/lib
deploy_satu production /opt/svara deploy/production
deploy_satu staging /opt/svara-staging staging
