#!/bin/bash
# Deploy produksi Svara — dipanggil deploy-watch.sh dengan sha target ($1),
# atau manual: bash deploy-production.sh [sha]  (tanpa sha = origin/main terbaru).
# Urutan: posisikan repo di sha -> backup -> build -> up -d -> verifikasi kesehatan.
set -euo pipefail
cd /opt/svara

TARGET="${1:-$(git rev-parse origin/main)}"
echo "[deploy-prod] $(date -u +%Y-%m-%dT%H:%M:%SZ) mulai — target ${TARGET:0:7}"

git fetch -q origin || true
git checkout -q main
git reset --hard -q "$TARGET"
echo "[deploy-prod] repo di $(git log -1 --format=%h) — backup pra-update"

DC=(docker compose --env-file deploy/.env -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml)
"${DC[@]}" exec -T backup svara-backup

echo "[deploy-prod] build image"
"${DC[@]}" build

echo "[deploy-prod] restart layanan"
"${DC[@]}" up -d

echo "[deploy-prod] menunggu layanan sehat"
# Daftar mengikuti profil Compose yang aktif: proxy hanya ikut bila memang dijalankan di lingkungan ini.
mapfile -t WAJIB < <("${DC[@]}" config --services)
[ "${#WAJIB[@]}" -gt 0 ] || { echo "[deploy-prod] ERROR: daftar layanan Compose kosong" >&2; exit 1; }
source deploy/scripts/tunggu-layanan.sh
tunggu_layanan "[deploy-prod]" "${WAJIB[@]}"

echo "[deploy-prod] $(date -u +%Y-%m-%dT%H:%M:%SZ) selesai — ${TARGET:0:7} live"
