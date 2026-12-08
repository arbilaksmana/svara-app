#!/bin/sh
# Pulihkan backup terenkripsi ke basis data yang benar-benar kosong. Menolak DB non-kosong.
set -eu

log() {
  printf '[restore] %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

fail() {
  printf '[restore] ERROR %s\n' "$*" >&2
  exit 1
}

require_env() {
  eval "value=\${$1:-}"
  if [ -z "$value" ]; then fail "$1 wajib diisi."; fi
}

truthy() {
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes) return 0 ;;
    *) return 1 ;;
  esac
}

usage() {
  printf 'Usage: svara-restore <s3://bucket/key.dump.age | /path/file.dump.age>\n' >&2
  exit 2
}

[ "$#" -eq 1 ] || usage
source_ref=$1

require_env DATABASE_URL
require_env BACKUP_AGE_SECRET_KEY

case $BACKUP_AGE_SECRET_KEY in
  AGE-SECRET-KEY-*) ;;
  *) fail "BACKUP_AGE_SECRET_KEY harus identity age yang diawali AGE-SECRET-KEY-." ;;
esac

work=$(mktemp -d /tmp/svara-restore.XXXXXX)
cleanup() {
  rm -rf "$work"
}
trap cleanup EXIT INT TERM

encrypted="$work/backup.dump.age"
case $source_ref in
  s3://*)
    require_env S3_ENDPOINT
    require_env S3_REGION
    backup_access_key=${BACKUP_S3_ACCESS_KEY_ID:-${S3_ACCESS_KEY_ID:-}}
    backup_secret_key=${BACKUP_S3_SECRET_ACCESS_KEY:-${S3_SECRET_ACCESS_KEY:-}}
    if [ -z "$backup_access_key" ]; then fail "S3_ACCESS_KEY_ID atau BACKUP_S3_ACCESS_KEY_ID wajib diisi."; fi
    if [ -z "$backup_secret_key" ]; then fail "S3_SECRET_ACCESS_KEY atau BACKUP_S3_SECRET_ACCESS_KEY wajib diisi."; fi
    rest=${source_ref#s3://}
    bucket=${rest%%/*}
    object_key=${rest#*/}
    if [ -z "$bucket" ] || [ -z "$object_key" ] || [ "$object_key" = "$rest" ]; then
      fail "URI S3 tidak valid: $source_ref"
    fi
    export HOME=/tmp
    export AWS_ACCESS_KEY_ID=$backup_access_key
    export AWS_SECRET_ACCESS_KEY=$backup_secret_key
    export AWS_DEFAULT_REGION=$S3_REGION
    export AWS_CONFIG_FILE="$work/aws-config"
    cat > "$AWS_CONFIG_FILE" <<'AWSEOF'
[default]
AWSEOF
    if truthy "${S3_FORCE_PATH_STYLE:-false}"; then
      cat >> "$AWS_CONFIG_FILE" <<'AWSEOF'
s3 =
  addressing_style = path
AWSEOF
    fi
    log "mengunduh $source_ref"
    aws --endpoint-url "$S3_ENDPOINT" --region "$S3_REGION" \
      s3 cp "$source_ref" "$encrypted" --only-show-errors
    ;;
  /*)
    [ -f "$source_ref" ] || fail "berkas tidak ditemukan di container: $source_ref"
    cp "$source_ref" "$encrypted"
    ;;
  *)
    fail "sumber harus URI s3:// atau path absolut di dalam container"
    ;;
esac

tables=$(psql --dbname="$DATABASE_URL" -Atqc \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'")
if [ "$tables" != "0" ]; then
  fail "basis data target berisi $tables tabel. Restore produksi hanya boleh ke basis data kosong; kosongkan skema lewat prosedur terdokumentasi."
fi

printf '%s\n' "$BACKUP_AGE_SECRET_KEY" > "$work/age-identity.txt"
chmod 600 "$work/age-identity.txt"
log "mendekripsi backup"
age -d -i "$work/age-identity.txt" -o "$work/restore.dump" "$encrypted"
rm -f "$encrypted"

log "memvalidasi arsip pg_dump custom"
pg_restore --list "$work/restore.dump" >/dev/null

log "memulihkan ke basis data kosong"
pg_restore \
  --dbname="$DATABASE_URL" \
  --no-owner \
  --no-privileges \
  --exit-on-error \
  "$work/restore.dump"

summary=$(psql --dbname="$DATABASE_URL" -Atqc \
  "SELECT 'accounts=' || (SELECT count(*) FROM accounts) || ', surveys=' || (SELECT count(*) FROM surveys) || ', responses=' || (SELECT count(*) FROM responses) || ', migrations=' || (SELECT count(*) FROM schema_migrations)")
log "restore selesai: $summary"
