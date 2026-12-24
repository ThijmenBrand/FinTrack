#!/usr/bin/env bash
# fintrack-deploy deploy <image@sha256:...> | rollback | status
#
# Installed as /usr/local/sbin/fintrack-deploy. GitHub Actions reaches it over a
# restricted SSH key; it backs up the database and has Coolify run the image.
# /etc/fintrack-deploy.env (root, 0600): COOLIFY_TOKEN=... and APP_UUID=...
set -Eeuo pipefail
CONF=/etc/fintrack-deploy.env
API=http://127.0.0.1:8000/api/v1
STATE_DIR=/var/lib/fintrack-deploy
DB=/srv/fintrack/data/finance.db
BACKUP_DIR=/var/backups/fintrack
APP_UID=1000
WAIT_SECONDS=${WAIT_SECONDS:-300}
IMAGE_RE='^ghcr\.io/thijmenbrand/fintrack@sha256:[a-f0-9]{64}$'

log() { echo "[$(date -u +%H:%M:%S)] $*"; logger -t fintrack-deploy -- "$*" || true; }

# shellcheck source=/dev/null
source "$CONF"
[[ -n "${COOLIFY_TOKEN:-}" && "${APP_UUID:-}" =~ ^[a-z0-9]+$ ]] || { echo "COOLIFY_TOKEN or APP_UUID missing in $CONF"; exit 1; }

exec 9>/run/fintrack-deploy.lock
flock -n 9 || { echo "another deploy is running"; exit 1; }

# The token goes in through a config fd, so it never shows up in `ps`.
api() {
  curl --fail --silent --show-error --max-time 30 --output /dev/null \
    -K <(printf 'header = "Authorization: Bearer %s"\n' "$COOLIFY_TOKEN") \
    -H 'Content-Type: application/json' -H 'Accept: application/json' "$@"
}
# Carry the rollback image over from before the move to Coolify.
install -d -m 700 "$STATE_DIR"
if [[ ! -e "$STATE_DIR/.previous-image" && -e /opt/fintrack/.previous-image ]]; then
  cp /opt/fintrack/.previous-image "$STATE_DIR/.previous-image"
fi

containers() { docker ps -q --filter "name=^$1-$APP_UUID"; }   # containers app|worker
current_image() {
  local id; id="$(containers app | head -n 1)"
  [[ -z "$id" ]] || docker inspect --format '{{.Config.Image}}' "$id"
}

backup_db() {
  [[ -f "$DB" ]] || return 0
  local f
  f="$BACKUP_DIR/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).db"
  # Online, consistent copy; runs as the app uid so no root-owned -wal/-shm appear
  setpriv --reuid="$APP_UID" --regid="$APP_UID" --clear-groups sqlite3 "$DB" ".backup '$f'"
  ls -1t "$BACKUP_DIR"/pre-deploy-*.db 2>/dev/null | tail -n +11 | xargs -r rm -f
  log "database backed up to $f"
}

# Healthy means: exactly one container of the service, on this image, healthy.
healthy() {   # healthy <app|worker> <image>
  local ids; ids="$(containers "$1")"
  [[ -n "$ids" && "$ids" != *$'\n'* ]] || return 1
  [[ "$(docker inspect --format '{{.Config.Image}} {{.State.Health.Status}}' "$ids" 2>/dev/null)" == "$2 healthy" ]]
}

set_image() {
  api -X PATCH "$API/applications/$APP_UUID/envs" --data "{\"key\":\"IMAGE\",\"value\":\"$1\"}"
}

start() {   # start <image>   (explicit returns: set -e is off inside `if start`)
  local image="$1" old_worker deadline
  set_image "$image" || { log "Coolify refused the IMAGE variable"; return 1; }
  # Old worker stops first (finishing in-flight jobs): it must not run old code
  # against the database while the new app applies migrations.
  old_worker="$(containers worker)"
  [[ -z "$old_worker" ]] || docker stop -t 30 $old_worker >/dev/null || return 1
  if ! api -X POST "$API/deploy?uuid=$APP_UUID"; then
    log "Coolify refused the deploy"
    [[ -z "$old_worker" ]] || docker start $old_worker >/dev/null || true
    return 1
  fi
  deadline=$((SECONDS + WAIT_SECONDS))
  while (( SECONDS < deadline )); do
    if healthy app "$image" && healthy worker "$image"; then return 0; fi
    sleep 3
  done
  log "not healthy within ${WAIT_SECONDS}s"
  return 1
}

case "${1:-}" in
  check)   # used by the cutover: proves the token and app id work, changes nothing live
    [[ "${2:-}" =~ $IMAGE_RE ]] || { echo "refusing image: '${2:-}'"; exit 2; }
    set_image "$2"
    ;;
  deploy)
    image="${2:-}"
    [[ "$image" =~ $IMAGE_RE ]] || { echo "refusing image: '$image'"; exit 2; }
    prev="$(current_image)"
    if [[ "$image" == "$prev" ]] && healthy app "$image" && healthy worker "$image"; then log "already running $image"; exit 0; fi
    log "pulling $image"
    docker pull -q "$image" >/dev/null
    backup_db
    log "starting new version through Coolify (migrations run on startup)"
    if start "$image"; then
      if [[ -n "$prev" && "$prev" != "$image" ]]; then printf '%s\n' "$prev" > "$STATE_DIR/.previous-image"; fi
      log "deployed $image"
    else
      log "deploy failed - see the deployment and logs in Coolify"
      if [[ -n "$prev" && "$prev" != "$image" ]]; then
        log "rolling back to $prev"
        start "$prev" || log "ROLLBACK FAILED - check FinTrack in Coolify"
      fi
      log "if a migration broke the data, restore the newest $BACKUP_DIR/pre-deploy-*.db"
      exit 1
    fi
    ;;
  rollback)
    prev="$(cat "$STATE_DIR/.previous-image" 2>/dev/null || true)"
    [[ "$prev" =~ $IMAGE_RE ]] || { echo "no previous image recorded"; exit 1; }
    cur="$(current_image)"
    log "rolling back to $prev"
    start "$prev"
    if [[ -n "$cur" ]]; then printf '%s\n' "$cur" > "$STATE_DIR/.previous-image"; fi
    ;;
  status)
    echo "image: $(current_image)"
    docker ps -a --filter "name=-$APP_UUID" --format 'table {{.Names}}\t{{.Status}}'
    ;;
  *)
    echo "usage: fintrack-deploy deploy <image@sha256:...> | rollback | status"
    exit 2
    ;;
esac
