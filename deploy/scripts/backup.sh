#!/bin/sh
# Backup harian PostgreSQL: pg_dump custom terkompresi, enkripsi age, unggah S3/R2, retensi objek lama.
set -eu

log() {
  printf '[backup] %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

fail() {
  printf '[backup] ERROR %s\n' "$*" >&2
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

require_env DATABASE_URL
require_env BACKUP_AGE_PUBLIC_KEY
require_env S3_ENDPOINT
require_env S3_REGION
backup_access_key=${BACKUP_S3_ACCESS_KEY_ID:-${S3_ACCESS_KEY_ID:-}}
backup_secret_key=${BACKUP_S3_SECRET_ACCESS_KEY:-${S3_SECRET_ACCESS_KEY:-}}
if [ -z "$backup_access_key" ]; then fail "S3_ACCESS_KEY_ID atau BACKUP_S3_ACCESS_KEY_ID wajib diisi."; fi
if [ -z "$backup_secret_key" ]; then fail "S3_SECRET_ACCESS_KEY atau BACKUP_S3_SECRET_ACCESS_KEY wajib diisi."; fi

bucket=${BACKUP_S3_BUCKET:-${S3_BUCKET:-}}
if [ -z "$bucket" ]; then fail "BACKUP_S3_BUCKET atau S3_BUCKET wajib diisi."; fi
case $bucket in
  *[!A-Za-z0-9.-]*|'') fail "Nama bucket backup tidak valid." ;;
esac

prefix=${BACKUP_S3_PREFIX:-postgres-backups}
prefix=${prefix#/}
prefix=${prefix%/}
if [ -z "$prefix" ] || printf '%s' "$prefix" | grep -q '\.\.'; then
  fail "BACKUP_S3_PREFIX tidak valid."
fi

retention_days=${BACKUP_RETENTION_DAYS:-30}
case $retention_days in
  *[!0-9]*|'') fail "BACKUP_RETENTION_DAYS harus bilangan bulat >= 1." ;;
esac
if [ "$retention_days" -lt 1 ]; then fail "BACKUP_RETENTION_DAYS harus >= 1."; fi

case $BACKUP_AGE_PUBLIC_KEY in
  age1*) ;;
  *) fail "BACKUP_AGE_PUBLIC_KEY harus recipient age yang diawali age1." ;;
esac

work=$(mktemp -d /tmp/svara-backup.XXXXXX)
cleanup() {
  rm -rf "$work"
}
trap cleanup EXIT INT TERM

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

now_epoch=$(date -u +%s)
stamp=$(date -u -d "@$now_epoch" +%Y%m%dT%H%M%SZ)
day_prefix=$(date -u -d "@$now_epoch" +%Y/%m/%d)
object_key="$prefix/$day_prefix/svara-postgres-$stamp.dump.age"
plain="$work/svara-postgres.dump"
encrypted="$work/svara-postgres.dump.age"

log "membuat pg_dump custom terkompresi"
pg_dump \
  --dbname="$DATABASE_URL" \
  --format=custom \
  --compress=9 \
  --no-owner \
  --no-privileges \
  --file="$plain"

log "mengenkripsi backup dengan recipient age"
age -r "$BACKUP_AGE_PUBLIC_KEY" -o "$encrypted" "$plain"
rm -f "$plain"
checksum=$(sha256sum "$encrypted" | awk '{print $1}')
size=$(wc -c < "$encrypted" | tr -d ' ')

log "mengunggah ke s3://$bucket/$object_key (${size} byte)"
aws --endpoint-url "$S3_ENDPOINT" --region "$S3_REGION" \
  s3 cp "$encrypted" "s3://$bucket/$object_key" \
  --metadata "sha256=$checksum" \
  --only-show-errors

aws --endpoint-url "$S3_ENDPOINT" --region "$S3_REGION" \
  s3api head-object --bucket "$bucket" --key "$object_key" >/dev/null
log "unggahan terverifikasi; sha256=$checksum"

cutoff_epoch=$((now_epoch - retention_days * 86400))
cutoff_iso=$(date -u -d "@$cutoff_epoch" +%Y-%m-%dT%H:%M:%SZ)
objects_json="$work/objects.json"
old_keys="$work/old-keys.txt"
aws --endpoint-url "$S3_ENDPOINT" --region "$S3_REGION" \
  s3api list-objects-v2 --bucket "$bucket" --prefix "$prefix/" --output json > "$objects_json"
jq -r --arg cutoff "$cutoff_iso" '.Contents[]? | select(.LastModified <= $cutoff) | .Key' \
  < "$objects_json" > "$old_keys"

deleted=0
while IFS= read -r old_key; do
  [ -n "$old_key" ] || continue
  aws --endpoint-url "$S3_ENDPOINT" --region "$S3_REGION" \
    s3 rm "s3://$bucket/$old_key" --only-show-errors
  deleted=$((deleted + 1))
done < "$old_keys"

log "retensi selesai: $deleted objek lebih tua dari $retention_days hari dihapus; backup aktif $object_key"
