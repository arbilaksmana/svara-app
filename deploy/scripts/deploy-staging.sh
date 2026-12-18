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
"${DC[@]}" up -d --no-build api web retention db

echo "[deploy-staging] menunggu api sehat"
SEHAT=0
for i in $(seq 1 45); do
  STATUS=$(docker inspect svara-staging-api-1 --format '{{.State.Health.Status}}' 2>/dev/null || echo hilang)
  if [ "$STATUS" = "healthy" ]; then SEHAT=1; break; fi
  sleep 2
done

if [ "$SEHAT" != "1" ]; then
  echo "[deploy-staging] ERROR: api tidak sehat dalam 90 detik" >&2
  docker logs svara-staging-api-1 --tail 20 >&2 || true
  exit 1
fi

echo "[deploy-staging] $(date -u +%Y-%m-%dT%H:%M:%SZ) selesai — ${TARGET:0:7} live"
