#!/usr/bin/env bash
# Linux: real Git and flock, with local fixture commits in place of Docker deploys.
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
tmp=$(mktemp -d /tmp/svara-rollback.XXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

export GIT_ALLOW_PROTOCOL=file GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export LIVE="$tmp/live" ATTEMPTS="$tmp/attempts"
repo="$tmp/opt/svara"
origin="$tmp/origin.git"
marker="$tmp/var/lib/svara-deployed-production"
failure="$tmp/var/run/svara-deploy-fail-production"
lock="$tmp/var/run/svara-deploy-watch.lock"
ref=refs/heads/deploy/production

mkdir -p "$repo/deploy/scripts" "$tmp/var/"{lib,log,run}
git init -q -b main "$repo"
git -C "$repo" config user.name 'Rollback fixture'
git -C "$repo" config user.email rollback@example.invalid
fixture="$repo/deploy/scripts/deploy-production.sh"
printf 'printf "%%s\\n" "$1" > "$LIVE"\n' > "$fixture"
git -C "$repo" add deploy
git -C "$repo" commit -qm 'Known-good release'
export GOOD_SHA
GOOD_SHA=$(git -C "$repo" rev-parse HEAD)
printf 'printf "%%s\\n" "$1" >> "$ATTEMPTS"\nprintf "%%s\\n" "$1" > "$LIVE"\nexit 1\n' > "$fixture"
git -C "$repo" commit -qam 'Starts but fails health check'
bad=$(git -C "$repo" rev-parse HEAD)
git clone -q --bare "$repo" "$origin"
git -C "$origin" update-ref "$ref" "$bad"
git -C "$repo" remote add origin "$origin"

# Redirect host paths only in the copies; never run the watcher against a host installation.
relocate() { sed -e "s@/opt/svara@$tmp/opt/svara@g" -e "s@/var/@$tmp/var/@g" -e "s@/tmp/\\.deploy-run@$tmp/.deploy-run@g"; }
relocate < "$root/deploy/scripts/deploy-watch.sh" > "$tmp/watch.sh"
tick() { bash "$tmp/watch.sh" 8>&-; }

printf '%s\n' "$GOOD_SHA" > "$marker"
tick
[[ $(cat "$failure") == "$bad" ]] || fail 'candidate failure was not recorded'

# Old runbook: restore the app but leave the watcher target unchanged. Age the real cooldown.
git -C "$repo" checkout -q --detach "$GOOD_SHA"
bash "$fixture" "$GOOD_SHA"
touch -d '20 minutes ago' "$failure"
tick
[[ $(cat "$LIVE") == "$bad" && $(wc -l < "$ATTEMPTS") -eq 2 ]] ||
  fail 'app-only rollback did not reproduce the candidate being redeployed'
echo 'OK: application-only rollback redeploys the failed candidate after cooldown'

# Exercise the actual resume commands in the runbook, not a duplicate implementation.
awk '{ sub(/\r$/, "") }
     /^<!-- rollback-resume-gate -->$/ { active=1; next }
     active && /^```bash$/ { next }
     active && /^```$/ { exit }
     active { print }' "$root/docs/deploy.md" | relocate > "$tmp/resume.sh"
[[ -s "$tmp/resume.sh" ]] || fail 'runbook resume gate is missing'

(
  exec 8>>"$lock"
  flock -xn 8
  git -C "$repo" checkout -q --detach "$GOOD_SHA"
  bash "$fixture" "$GOOD_SHA"
  touch -d '20 minutes ago' "$failure"
  tick
  [[ $(cat "$LIVE") == "$GOOD_SHA" && $(wc -l < "$ATTEMPTS") -eq 2 ]] ||
    fail 'watcher ran while rollback held the shared lock'

  # A candidate can pass initial health yet still require rollback; its marker may be stale.
  printf '%s\n' "$bad" > "$marker"
  if bash "$tmp/resume.sh"; then fail 'resume gate accepted the failed SHA on origin'; fi
  [[ $(cat "$marker") == "$bad" && $(cat "$failure") == "$bad" ]] ||
    fail 'resume gate changed watcher state before origin matched'
  echo 'OK: held lock blocks deploy and the gate refuses a mismatched ref'

  git -C "$origin" update-ref "$ref" "$GOOD_SHA" "$bad"
  bash "$tmp/resume.sh"
  [[ $(cat "$marker") == "$GOOD_SHA" && ! -e "$failure" ]] ||
    fail 'successful gate did not reconcile watcher state'
)

tick
tick
[[ $(cat "$LIVE") == "$GOOD_SHA" && $(wc -l < "$ATTEMPTS") -eq 2 ]] ||
  fail 'watcher redeployed the failed candidate after resume'
echo 'OK: after ref/state reconciliation, two watcher ticks leave the recovered release live'
