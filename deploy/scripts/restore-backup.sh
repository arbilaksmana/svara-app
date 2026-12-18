#!/usr/bin/env bash
# Wrapper host Linux: menyalin file backup lokal ke container bila perlu, lalu menjalankan svara-restore.
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
deploy_dir=$(cd -- "$script_dir/.." && pwd)
compose_file="$deploy_dir/compose.prod.yml"
env_file="$deploy_dir/.env"

usage() {
  echo "Usage: $0 <s3://bucket/key.dump.age | /path/local/file.dump.age>" >&2
  exit 2
}

[[ $# -eq 1 ]] || usage
[[ -f $compose_file ]] || { echo "compose file tidak ditemukan: $compose_file" >&2; exit 1; }
[[ -f $env_file ]] || { echo "env file tidak ditemukan: $env_file" >&2; exit 1; }

compose=(docker compose --env-file "$env_file" -f "$compose_file")
source_ref=$1

if [[ $source_ref == s3://* ]]; then
  target=$source_ref
elif [[ $source_ref == /* && -f $source_ref ]]; then
  base=$(basename -- "$source_ref")
  target="/tmp/$base"
  echo "[restore] menyalin backup lokal ke container backup:$target"
  "${compose[@]}" cp "$source_ref" "backup:$target"
else
  echo "Sumber harus URI s3:// atau path absolut file lokal yang ada." >&2
  exit 1
fi

"${compose[@]}" exec backup svara-restore "$target"
