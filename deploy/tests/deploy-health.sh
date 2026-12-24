#!/usr/bin/env bash
# Skrip deploy asli dengan Git sungguhan dan `docker`/`sleep` tiruan: kapan deploy dinyatakan berhasil atau gagal.
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
tmp=$(mktemp -d /tmp/svara-health.XXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
fail() { printf 'FAIL: %s\n' "$*" >&2; sed 's/^/  /' "$tmp/out" >&2 || true; exit 1; }

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null STATE="$tmp/state" CALLS="$tmp/calls" SERVICES="$tmp/services" TICK="$tmp/tick"
mkdir -p "$tmp/bin" "$tmp/opt"
for name in svara svara-staging; do
  repo="$tmp/opt/$name"
  git init -q -b main "$repo"
  git -C "$repo" config user.name 'Health fixture'
  git -C "$repo" config user.email health@example.invalid
  mkdir -p "$repo/deploy/scripts"
  cp "$root/deploy/scripts/tunggu-layanan.sh" "$repo/deploy/scripts/"
  git -C "$repo" add deploy
  git -C "$repo" commit -qm fixture
  git -C "$repo" branch staging
done

# Tiap layanan punya satu baris "status restart health"; `naik` di kolom restart berarti bertambah tiap pemeriksaan,
# dan `N:health` berarti baru bernilai health sesudah pemeriksaan ke-N.
cat > "$tmp/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS"
case "$1" in
  compose)
    case " $* " in
      *' config --services '*) cat "$SERVICES" ;;
      *' ps -aq '*) name="${!#}"; [[ ! -e "$STATE/$name" ]] || echo "$name" ;;
    esac ;;
  inspect)
    shift; [[ $1 == --format ]] && shift 2
    [[ $# -eq 1 ]] || echo x >> "$TICK"
    tick=$(wc -l < "$TICK")
    for name in "$@"; do
      read -r status restart health < "$STATE/$name"
      [[ $restart != naik ]] || restart=$tick
      if [[ $health == *:* ]]; then (( tick > ${health%%:*} )) && health=${health#*:} || health=starting; fi
      echo "$status $restart $health"
    done ;;
esac
STUB
printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/sleep"
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH"

for env in production staging; do
  sed -e "s@/opt/svara@$tmp/opt/svara@g" "$root/deploy/scripts/deploy-$env.sh" > "$tmp/deploy-$env.sh"
done
siapkan() { # siapkan <layanan compose...>; semua sehat
  rm -rf "$STATE"; mkdir "$STATE"; : > "$CALLS"; : > "$TICK"
  printf '%s\n' "$@" > "$SERVICES"
  for name in "$@"; do echo 'running 0 healthy' > "$STATE/$name"; done
}
deploy() { # deploy <env>
  local repo="$tmp/opt/svara"; [[ $1 == production ]] || repo="$tmp/opt/svara-staging"
  bash "$tmp/deploy-$1.sh" "$(git -C "$repo" rev-parse HEAD)" > "$tmp/out" 2>&1
}
harus_gagal() { # harus_gagal <env> <teks di keluaran> <keterangan>
  if deploy "$1"; then fail "$3: deploy dinyatakan berhasil"; fi
  grep -qF -- "$2" "$tmp/out" || fail "$3: sebabnya tidak disebut"
  ! grep -q ' live$' "$tmp/out" || fail "$3: tercatat live"
}
PROD=(db api web retention backup)

siapkan "${PROD[@]}"
echo 'running 0 12:healthy' > "$STATE/web"
echo 'running 7 healthy' > "$STATE/db"   # riwayat restart lama yang sudah berhenti tidak menggagalkan
deploy production || fail 'produksi sehat dinyatakan gagal'
grep -q 'layanan sehat: db api web retention backup' "$tmp/out" && grep -q ' live$' "$tmp/out" || fail 'keluaran sukses salah'
[[ $(wc -l < "$TICK") -gt 12 ]] || fail 'deploy tidak menunggu web sehat'

siapkan "${PROD[@]}"; echo 'running 0 unhealthy' > "$STATE/web"
harus_gagal production 'web(unhealthy)' 'web tidak sehat'
grep -q '^logs web --tail 20$' "$CALLS" || fail 'log web tidak disertakan'
siapkan "${PROD[@]}"; echo 'running 0 starting' > "$STATE/api"
harus_gagal production 'api(starting)' 'api tidak pernah sehat'
siapkan "${PROD[@]}"; echo 'exited 0 unhealthy' > "$STATE/retention"
harus_gagal production 'retention(exited)' 'retention berhenti'
siapkan "${PROD[@]}"; echo 'restarting 9 unhealthy' > "$STATE/backup"
harus_gagal production 'backup(restarting)' 'backup crash-loop saat jeda'
siapkan "${PROD[@]}"; echo 'running naik starting' > "$STATE/backup"
harus_gagal production 'terus restart' 'backup crash-loop di antara pemeriksaan'
siapkan "${PROD[@]}"; rm "$STATE/backup"
harus_gagal production 'container backup tidak ada' 'backup tidak dibuat'
echo 'OK: produksi menunggu api dan web, serta gagal bila layanan wajib berhenti, hilang, atau terus restart'

siapkan "${PROD[@]}" proxy; echo 'exited 0 unhealthy' > "$STATE/proxy"
harus_gagal production 'proxy(exited)' 'proxy aktif tetapi berhenti'
siapkan "${PROD[@]}"; : > "$SERVICES"
harus_gagal production 'daftar layanan Compose kosong' 'compose config gagal'
echo 'OK: proxy hanya diwajibkan bila profilnya aktif'

siapkan "${PROD[@]}"; rm "$STATE/backup"   # staging tidak menjalankan backup
deploy staging || fail 'staging sehat dinyatakan gagal'
grep -q -- 'up -d --no-build api web retention db$' "$CALLS" || fail 'layanan staging berubah'
siapkan "${PROD[@]}"; echo 'restarting 3 starting' > "$STATE/retention"
harus_gagal staging 'retention(restarting)' 'retention staging crash-loop'
echo 'OK: staging memakai daftar layanannya sendiri tanpa backup dan proxy'
