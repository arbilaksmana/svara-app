#!/bin/bash
# Deploy produksi Svara — dipicu otomatis oleh GitHub Actions setelah CI main hijau,
# atau bisa dijalankan manual di VPS. Prosedur sama dengan docs/deploy.md bagian 14:
# backup -> pull -> build -> up -d -> verifikasi kesehatan.
#
# Script ini sengaja menyalin dirinya ke /tmp sebelum jalan (lewat deploy-dispatch.sh)
# karena `git pull` bisa mengubah isi script ini sendiri saat sedang dieksekusi.
set -euo pipefail
cd /opt/svara

DC=(docker compose --env-file deploy/.env -f deploy/compose.prod.yml -f deploy/compose.esalab.yaml)

echo "[deploy-prod] $(date -u +%Y-%m-%dT%H:%M:%SZ) mulai — backup pra-update"
"${DC[@]}" exec -T backup svara-backup

echo "[deploy-prod] menarik kode main terbaru"
git fetch --all --prune
git checkout main
git pull --ff-only
HEAD_NOW=$(git log -1 --format='%h')
echo "[deploy-prod] HEAD: $HEAD_NOW"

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
  echo "[deploy-prod] ERROR: api tidak sehat dalam 90 detik — periksa: docker logs svara-prod-api-1" >&2
  docker logs svara-prod-api-1 --tail 20 >&2 || true
  exit 1
fi

echo "[deploy-prod] log api terakhir:"
docker logs svara-prod-api-1 --tail 5 2>&1 || true
echo "[deploy-prod] $(date -u +%Y-%m-%dT%H:%M:%SZ) selesai — $HEAD_NOW live"
