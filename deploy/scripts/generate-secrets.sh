#!/bin/sh
# Membuat deploy/.env berisi rahasia acak tanpa menampilkan nilainya di terminal.
# Pemakaian: deploy/scripts/generate-secrets.sh [--force] [path-output]
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
deploy_dir=$(CDPATH= cd -- "$script_dir/.." && pwd)
template="$deploy_dir/.env.example"

force=0
if [ "${1:-}" = "--force" ]; then
  force=1
  shift
fi
output=${1:-"$deploy_dir/.env"}

if [ ! -f "$template" ]; then
  echo "Template tidak ditemukan: $template" >&2
  exit 1
fi
if [ -e "$output" ] && [ "$force" != "1" ]; then
  echo "File sudah ada: $output (pakai --force untuk menimpa)" >&2
  exit 1
fi
if ! command -v openssl >/dev/null 2>&1; then
  echo "openssl wajib tersedia untuk membuat rahasia acak." >&2
  exit 1
fi

rand_hex() {
  openssl rand -hex "$1" | tr -d '\r\n'
}

rand_base64() {
  openssl rand -base64 "$1" | tr -d '\r\n'
}

rand_alnum() {
  openssl rand -base64 36 | tr -dc 'A-Za-z0-9' | cut -c1-"$1"
}

postgres_admin_password=$(rand_hex 32)
postgres_password=$(rand_hex 32)
better_auth_secret=$(rand_base64 48)
public_link_token_key=$(rand_base64 32)
health_check_token=$(rand_hex 32)
bootstrap_admin_password="Sv3$(rand_alnum 22)!"

backup_image=$(awk '/^FROM / { print $2; exit }' "$deploy_dir/Dockerfile.backup")
if [ -z "$backup_image" ]; then
  echo "Base image backup tidak ditemukan di Dockerfile.backup." >&2
  exit 1
fi

if command -v age-keygen >/dev/null 2>&1; then
  age_output=$(age-keygen 2>/dev/null)
elif command -v docker >/dev/null 2>&1; then
  age_output=$(docker run --rm --entrypoint sh "$backup_image" -c \
    "apk add --no-cache age=1.2.1-r15 >/dev/null 2>&1 && age-keygen 2>/dev/null")
else
  echo "age-keygen atau Docker wajib tersedia untuk membuat kunci backup." >&2
  exit 1
fi

backup_age_public_key=$(printf '%s\n' "$age_output" | awk '/^# public key:/ { print $4; exit }')
backup_age_secret_key=$(printf '%s\n' "$age_output" | awk '/^AGE-SECRET-KEY-/ { print $1; exit }')
if [ -z "$backup_age_public_key" ] || [ -z "$backup_age_secret_key" ]; then
  echo "Gagal membuat pasangan kunci age untuk backup." >&2
  exit 1
fi

database_url="postgres://svara:${postgres_password}@db:5432/svara"
umask 077
tmp_output="${output}.tmp.$$"
trap 'rm -f "$tmp_output"' EXIT INT TERM

while IFS= read -r line || [ -n "$line" ]; do
  case $line in
    POSTGRES_ADMIN_PASSWORD=*) printf 'POSTGRES_ADMIN_PASSWORD=%s\n' "$postgres_admin_password" ;;
    APP_DB_PASSWORD=*) printf 'APP_DB_PASSWORD=%s\n' "$postgres_password" ;;
    DATABASE_URL=*) printf 'DATABASE_URL=%s\n' "$database_url" ;;
    BETTER_AUTH_SECRET=*) printf 'BETTER_AUTH_SECRET=%s\n' "$better_auth_secret" ;;
    PUBLIC_LINK_TOKEN_KEY=*) printf 'PUBLIC_LINK_TOKEN_KEY=%s\n' "$public_link_token_key" ;;
    HEALTH_CHECK_TOKEN=*) printf 'HEALTH_CHECK_TOKEN=%s\n' "$health_check_token" ;;
    BOOTSTRAP_ADMIN_PASSWORD=*) printf 'BOOTSTRAP_ADMIN_PASSWORD=%s\n' "$bootstrap_admin_password" ;;
    BACKUP_AGE_PUBLIC_KEY=*) printf 'BACKUP_AGE_PUBLIC_KEY=%s\n' "$backup_age_public_key" ;;
    BACKUP_AGE_SECRET_KEY=*) printf 'BACKUP_AGE_SECRET_KEY=%s\n' "$backup_age_secret_key" ;;
    *) printf '%s\n' "$line" ;;
  esac
done < "$template" > "$tmp_output"

mv "$tmp_output" "$output"
chmod 600 "$output" 2>/dev/null || true
trap - EXIT INT TERM

cat <<MSG
Rahasia acak ditulis ke $output; nilainya sengaja tidak ditampilkan.
Lanjutkan dengan mengisi nilai non-acak: DOMAIN, APP_ORIGIN, BETTER_AUTH_URL,
SMTP_PASS/SMTP_FROM, S3_ENDPOINT/S3_BUCKET/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY,
BACKUP_S3_BUCKET, BOOTSTRAP_ADMIN_EMAIL, dan GOOGLE_* bila login Google dipakai.
Simpan BACKUP_AGE_SECRET_KEY juga di password manager/offline; kunci itu wajib saat restore.
MSG
