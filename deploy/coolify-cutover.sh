#!/usr/bin/env bash
# One-off: move FinTrack from /opt/fintrack (plain compose) into Coolify.
#   sudo bash coolify-cutover.sh go     needs fintrack-deploy.sh next to it
#   sudo bash coolify-cutover.sh back   return to the old containers
# `go` returns to the old setup by itself when Coolify's containers don't get healthy.
set -Eeuo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONF=/etc/fintrack-deploy.env
API=http://127.0.0.1:8000/api/v1
OLD=/opt/fintrack
SBIN=/usr/local/sbin/fintrack-deploy
ROUTES=/data/coolify/proxy/dynamic/legacy.yaml
DATA=/srv/fintrack/data
KEEP=/var/backups/fintrack/cutover     # never touched by the deploy script's cleanup
LOCK=/run/fintrack-deploy.lock         # shared with both versions of fintrack-deploy
SETTLE_SECONDS=${SETTLE_SECONDS:-45}

[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
# shellcheck source=/dev/null
source "$CONF"
[[ "${APP_UUID:-}" =~ ^[a-z0-9]+$ ]] || { echo "APP_UUID missing in $CONF"; exit 1; }
new_ids() { docker ps -q --filter "name=^app-$APP_UUID" --filter "name=^worker-$APP_UUID"; }
old() { docker compose --project-directory "$OLD" "$@"; }

back() {
  [[ -f "$KEEP/legacy.yaml" && -f "$KEEP/fintrack-deploy" ]] || { echo "no cutover to undo"; exit 1; }
  echo "== returning to the old containers"
  local ids image deadline
  # A deploy that is still waiting on Coolify must finish first.
  exec 8>"$LOCK"
  flock -w 900 8 || { echo "a deploy is still running; try again later"; exit 1; }
  ids="$(new_ids)"
  if [[ -n "$ids" ]]; then
    # Later deploys may have migrated the data: keep the version that is running.
    image="$(docker inspect --format '{{.Config.Image}}' $ids | head -n 1)"
    printf 'IMAGE=%s\n' "$image" > "$OLD/.env"
  fi
  # Tell Coolify it is stopped, then catch containers that a queued deploy still
  # starts: two sets must never write to the same database.
  curl --silent --show-error --max-time 60 --output /dev/null -X POST \
    -K <(printf 'header = "Authorization: Bearer %s"\n' "$COOLIFY_TOKEN") \
    "$API/applications/$APP_UUID/stop" || true
  deadline=$((SECONDS + SETTLE_SECONDS))
  while :; do
    ids="$(new_ids)"
    [[ -z "$ids" ]] || docker stop -t 30 $ids >/dev/null
    (( SECONDS < deadline )) || break
    sleep 3
  done
  cat "$KEEP/legacy.yaml" > "$ROUTES"
  install -m 755 "$KEEP/fintrack-deploy" "$SBIN"
  old up -d --wait --wait-timeout 180
  echo "== old setup is running again. Check that FinTrack shows as stopped in Coolify."
}

go() {
  local image
  image="$(sed -n 's/^IMAGE=//p' "$OLD/.env")"
  [[ -s "$HERE/fintrack-deploy.sh" ]] || { echo "fintrack-deploy.sh is not next to this script"; exit 1; }
  [[ -n "$(old ps -q --status running app)" ]] || { echo "the old app is not running; nothing to move"; exit 1; }
  [[ -s /srv/fintrack/secrets/bank_kek ]] || { echo "bank key file missing"; exit 1; }

  echo "== checking Coolify's API (nothing is stopped yet)"
  bash "$HERE/fintrack-deploy.sh" check "$image"

  install -d -m 700 "$KEEP"
  # A dropped SSH session must not leave this half done: ignore signals (children
  # inherit that) and keep a log. Every step below is bounded in time.
  trap '' HUP INT TERM
  exec > >(tee -a "$KEEP/cutover.log") 2>&1
  exec 8>"$LOCK"
  flock -n 8 || { echo "a deploy is running; try again later"; exit 1; }
  cp -p "$ROUTES" "$KEEP/legacy.yaml"
  cp -p "$SBIN" "$KEEP/fintrack-deploy"
  # Prepare the new routes now, so an unexpected file stops us before downtime.
  python3 - "$KEEP/legacy.yaml" "$KEEP/legacy.new.yaml" <<'PY'
import sys
s = open(sys.argv[1]).read()
for part in (
    "Host(`finance.thijmenbrand.nl`) || ",
    "    finance:\n      rule: Host(`finance.thijmenbrand.nl`)\n      entryPoints:\n        - https\n"
    "      service: finance\n      tls:\n        certResolver: letsencrypt\n",
    "    finance:\n      loadBalancer:\n        servers:\n          -\n            url: 'http://fintrack-app-1:3000'\n",
):
    if s.count(part) != 1:
        sys.exit("legacy.yaml is not what this script expects; nothing changed")
    s = s.replace(part, "")
if "finance" in s:
    sys.exit("legacy.yaml still mentions finance; nothing changed")
open(sys.argv[2], "w").write(s)
PY

  echo "== stopping the old containers"
  trap 'echo "== something failed"; trap - ERR; back; exit 1' ERR
  old stop -t 30 worker
  old stop app

  echo "== backing up database, receipts and avatars"
  tar -C "$(dirname "$DATA")" -czf "$KEEP/data.tar.gz" "$(basename "$DATA")"
  rm -rf "$KEEP/verify"; mkdir "$KEEP/verify"
  tar -C "$KEEP/verify" -xzf "$KEEP/data.tar.gz"
  [[ "$(sqlite3 "$KEEP/verify/data/finance.db" 'PRAGMA integrity_check;')" == ok ]]
  rm -rf "$KEEP/verify"
  echo "   $KEEP/data.tar.gz restores and passes its integrity check"

  echo "== switching the domain and starting in Coolify"
  cat "$KEEP/legacy.new.yaml" > "$ROUTES"
  install -m 755 "$HERE/fintrack-deploy.sh" "$SBIN"
  exec 8>&-     # the deploy script takes the lock itself
  "$SBIN" deploy "$image"
  trap - ERR
  echo "== done. Undo with: sudo bash $HERE/coolify-cutover.sh back"
}

case "${1:-}" in go) go ;; back) back ;; *) echo "usage: coolify-cutover.sh go | back"; exit 2 ;; esac
