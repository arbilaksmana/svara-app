#!/bin/bash
# Deploy staging Svara — dipanggil deploy-watch.sh dengan sha target ($1),
# atau manual: bash deploy-staging.sh [sha]. Tanpa backup (staging).
set -euo pipefail
cd /opt/svara-staging

TARGET="${1:-$(git rev-parse origin/staging)}"
echo "[deploy-staging] $(date -u +%Y-%m-%dT%H:%M:%SZ) mulai — target ${TARGET:0:7}"

git fetch -q origin || true
git checkout -q staging
git reset --hard -q "$TARGET"
echo "[deploy-staging] repo di $(git log -1 --format=%h)"

DC=(docker compose -p svara-staging --env-file deploy/.env.staging
    -f deploy/compose.prod.yml
    -f deploy/compose.esalab.yaml
    -f deploy/compose.staging.yaml)

echo "[deploy-staging] build image"
"${DC[@]}" build api web

echo "[deploy-staging] restart layanan"
WAJIB=(api web retention db)   # staging tidak menjalankan backup dan proxy
"${DC[@]}" up -d --no-build "${WAJIB[@]}"

echo "[deploy-staging] menunggu layanan sehat"
source deploy/scripts/tunggu-layanan.sh
tunggu_layanan "[deploy-staging]" "${WAJIB[@]}"

echo "[deploy-staging] $(date -u +%Y-%m-%dT%H:%M:%SZ) selesai — ${TARGET:0:7} live"
