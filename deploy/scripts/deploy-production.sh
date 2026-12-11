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

echo "[deploy-prod] menunggu api sehat"
SEHAT=0
for i in $(seq 1 45); do
  STATUS=$(docker inspect svara-prod-api-1 --format '{{.State.Health.Status}}' 2>/dev/null || echo hilang)
  if [ "$STATUS" = "healthy" ]; then SEHAT=1; break; fi
  sleep 2
done

if [ "$SEHAT" != "1" ]; then
  echo "[deploy-prod] ERROR: api tidak sehat dalam 90 detik" >&2
  docker logs svara-prod-api-1 --tail 20 >&2 || true
  exit 1
fi

echo "[deploy-prod] $(date -u +%Y-%m-%dT%H:%M:%SZ) selesai — ${TARGET:0:7} live"
