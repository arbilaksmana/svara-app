#!/bin/bash
# Deploy staging Svara — dipicu otomatis oleh GitHub Actions pada tiap push ke branch staging,
# atau bisa dijalankan manual di VPS. Tidak ada backup (staging); selalu pull -> build -> up -> verifikasi.
set -euo pipefail
cd /opt/svara-staging

DC=(docker compose -p svara-staging --env-file deploy/.env.staging
    -f deploy/compose.prod.yml
    -f deploy/compose.esalab.yaml
    -f deploy/compose.staging.yaml)

echo "[deploy-staging] $(date -u +%Y-%m-%dT%H:%M:%SZ) menarik kode staging terbaru"
git pull --ff-only
HEAD_NOW=$(git log -1 --format='%h')
echo "[deploy-staging] HEAD: $HEAD_NOW"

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
  echo "[deploy-staging] ERROR: api tidak sehat dalam 90 detik — periksa: docker logs svara-staging-api-1" >&2
  docker logs svara-staging-api-1 --tail 20 >&2 || true
  exit 1
fi

echo "[deploy-staging] $(date -u +%Y-%m-%dT%H:%M:%SZ) selesai — $HEAD_NOW live"
