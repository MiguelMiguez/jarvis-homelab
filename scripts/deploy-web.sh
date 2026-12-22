#!/usr/bin/env bash
# Deploy apps/web (Vite build) to the Caddy web root on the JARVIS host over SSH.
# Behaviour mirrors scripts/deploy-web.ps1. Run with --help for usage.
set -euo pipefail

readonly EXIT_USAGE=2
readonly EXIT_CHECKS=3
readonly EXIT_REMOTE=4
readonly EXIT_TRANSFER=5
readonly EXIT_VERIFY=6

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
WEB_DIR="${REPO_ROOT}/apps/web"
DIST_DIR="${WEB_DIR}/dist"

HOSTS="${JARVIS_DEPLOY_HOSTS:-jarvis.tail698388.ts.net,192.168.0.200}"
DEPLOY_USER="${JARVIS_DEPLOY_USER:-mkz2}"
REMOTE_DIR="${JARVIS_DEPLOY_REMOTE_DIR:-/var/www/jarvis}"
SSH_PORT="${JARVIS_DEPLOY_PORT:-22}"
SSH_KEY="${JARVIS_DEPLOY_SSH_KEY:-}"
KNOWN_HOSTS="${JARVIS_DEPLOY_KNOWN_HOSTS:-}"
VERIFY_URL="${JARVIS_DEPLOY_URL:-}"
KEEP_BACKUPS="${JARVIS_DEPLOY_KEEP_BACKUPS:-5}"
SKIP_CHECKS=0
SKIP_VERIFY=0
DRY_RUN=0
ASSUME_YES=0
ROLLBACK=0

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_BLUE=$'\033[1;34m'; C_GREEN=$'\033[1;32m'; C_YELLOW=$'\033[1;33m'; C_RED=$'\033[1;31m'; C_DIM=$'\033[2m'; C_OFF=$'\033[0m'
else
  C_BLUE=''; C_GREEN=''; C_YELLOW=''; C_RED=''; C_DIM=''; C_OFF=''
fi

step() { printf '%s==>%s %s\n' "$C_BLUE" "$C_OFF" "$*"; }
ok() { printf '%s  ok%s %s\n' "$C_GREEN" "$C_OFF" "$*"; }
info() { printf '%s    %s%s\n' "$C_DIM" "$*" "$C_OFF"; }
warn() { printf '%sWARN%s %s\n' "$C_YELLOW" "$C_OFF" "$*" >&2; }
die() {
  local code="$1"; shift
  printf '%sFAIL%s %s\n' "$C_RED" "$C_OFF" "$*" >&2
  exit "$code"
}

usage() {
  cat <<'EOF'
Usage: deploy-web.sh [options]

Build apps/web and publish apps/web/dist to the Caddy web root on the JARVIS host.

Options:
  --hosts <h1,h2>       SSH hosts, tried in order   (env JARVIS_DEPLOY_HOSTS,
                        default jarvis.tail698388.ts.net,192.168.0.200)
  --user <name>         SSH user, no sudo is used   (env JARVIS_DEPLOY_USER, default mkz2)
  --remote-dir <path>   Web root on the server      (env JARVIS_DEPLOY_REMOTE_DIR, default /var/www/jarvis)
  --port <n>            SSH port                    (env JARVIS_DEPLOY_PORT, default 22)
  --identity <file>     SSH private key             (env JARVIS_DEPLOY_SSH_KEY, default: ssh config/agent)
  --known-hosts <file>  Alternate known_hosts file  (env JARVIS_DEPLOY_KNOWN_HOSTS)
  --url <base-url>      URL for post-deploy checks  (env JARVIS_DEPLOY_URL, default https://<first host>)
  --keep <n>            Remote backups to keep      (env JARVIS_DEPLOY_KEEP_BACKUPS, default 5)
  --skip-checks         Skip typecheck/lint/test (the build still runs)
  --skip-verify         Skip the HTTP checks after deploying
  --dry-run             Build and validate locally + remotely (read-only), change nothing
  --rollback            Restore the most recent remote backup (consumes it)
  -y, --yes             Do not ask for confirmation
  -h, --help            Show this help

Exit codes: 0 ok, 1 unexpected error, 2 usage, 3 checks/build, 4 host/remote validation,
            5 transfer/apply, 6 post-deploy verification.
EOF
}

need_value() {
  [[ $# -ge 2 && -n "$2" ]] || die "$EXIT_USAGE" "Option $1 requires a value (see --help)."
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --hosts) need_value "$@"; HOSTS="$2"; shift 2 ;;
    --user) need_value "$@"; DEPLOY_USER="$2"; shift 2 ;;
    --remote-dir) need_value "$@"; REMOTE_DIR="$2"; shift 2 ;;
    --port) need_value "$@"; SSH_PORT="$2"; shift 2 ;;
    --identity) need_value "$@"; SSH_KEY="$2"; shift 2 ;;
    --known-hosts) need_value "$@"; KNOWN_HOSTS="$2"; shift 2 ;;
    --url) need_value "$@"; VERIFY_URL="$2"; shift 2 ;;
    --keep) need_value "$@"; KEEP_BACKUPS="$2"; shift 2 ;;
    --skip-checks) SKIP_CHECKS=1; shift ;;
    --skip-verify) SKIP_VERIFY=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --rollback) ROLLBACK=1; shift ;;
    -y|--yes) ASSUME_YES=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "$EXIT_USAGE" "Unknown option: $1 (see --help)." ;;
  esac
done

# ---------------------------------------------------------------- validation
# Every value that reaches a remote command is validated against a strict charset
# and then single-quoted, so nothing can be interpreted by the remote shell.
HOST_LIST=()
validate_config() {
  [[ "$DEPLOY_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "$EXIT_USAGE" "Invalid user name: '$DEPLOY_USER'."
  { [[ "$SSH_PORT" =~ ^[0-9]{1,5}$ ]] && ((SSH_PORT >= 1 && SSH_PORT <= 65535)); } || die "$EXIT_USAGE" "Invalid port: '$SSH_PORT'."
  { [[ "$KEEP_BACKUPS" =~ ^[0-9]{1,3}$ ]] && ((KEEP_BACKUPS >= 1)); } || die "$EXIT_USAGE" "--keep must be an integer >= 1."

  REMOTE_DIR="${REMOTE_DIR%/}"
  [[ -n "$REMOTE_DIR" ]] || die "$EXIT_USAGE" "Remote dir must not be empty or '/'."
  [[ "$REMOTE_DIR" == /* ]] || die "$EXIT_USAGE" "Remote dir must be an absolute path: '$REMOTE_DIR'."
  [[ "$REMOTE_DIR" =~ ^(/[A-Za-z0-9._-]+)+$ ]] || die "$EXIT_USAGE" "Remote dir has unsupported characters: '$REMOTE_DIR'."
  [[ "$REMOTE_DIR/" != *"/../"* && "$REMOTE_DIR/" != *"/./"* ]] || die "$EXIT_USAGE" "Remote dir must not contain '.' or '..' segments."
  [[ "$REMOTE_DIR" =~ ^/[^/]+/.+ ]] || die "$EXIT_USAGE" "Refusing top-level remote dir '$REMOTE_DIR' (need at least two levels, e.g. /var/www/jarvis)."

  local h raw_hosts=()
  IFS=',' read -r -a raw_hosts <<<"$HOSTS" || true
  for h in ${raw_hosts[@]+"${raw_hosts[@]}"}; do
    h="${h//[[:space:]]/}"
    [[ -z "$h" ]] && continue
    [[ "$h" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || die "$EXIT_USAGE" "Invalid host: '$h'."
    HOST_LIST+=("$h")
  done
  [[ ${#HOST_LIST[@]} -gt 0 ]] || die "$EXIT_USAGE" "Host list is empty."

  if [[ -n "$SSH_KEY" && ! -f "$SSH_KEY" ]]; then die "$EXIT_USAGE" "SSH key not found: $SSH_KEY"; fi
  if [[ -n "$KNOWN_HOSTS" && ! -f "$KNOWN_HOSTS" ]]; then die "$EXIT_USAGE" "known_hosts file not found: $KNOWN_HOSTS"; fi
  [[ -n "$VERIFY_URL" ]] || VERIFY_URL="https://${HOST_LIST[0]}"
  VERIFY_URL="${VERIFY_URL%/}"
  [[ "$VERIFY_URL" =~ ^https?://[A-Za-z0-9.:-]+$ ]] || die "$EXIT_USAGE" "Invalid --url: '$VERIFY_URL' (scheme://host[:port] only)."
}

# ---------------------------------------------------------------- ssh helpers
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=15 -o ServerAliveCountMax=4)
build_ssh_opts() {
  if [[ -n "$SSH_KEY" ]]; then SSH_OPTS+=(-i "$SSH_KEY" -o IdentitiesOnly=yes); fi
  if [[ -n "$KNOWN_HOSTS" ]]; then SSH_OPTS+=(-o "UserKnownHostsFile=$KNOWN_HOSTS"); fi
}

sh_quote() { printf "'%s'" "${1//\'/\'\\\'\'}"; }

# remote_script <host> <script> [args...]: runs the script with `bash -s` on the host,
# passing the args as single-quoted positional parameters.
remote_script() {
  local host="$1" script="$2"; shift 2
  local cmd="bash -s --" a
  for a in "$@"; do cmd+=" $(sh_quote "$a")"; done
  ssh "${SSH_OPTS[@]}" -p "$SSH_PORT" -- "${DEPLOY_USER}@${host}" "$cmd" <<<"$script"
}

# Shared remote code: validate the web root, locate the deploy cache, publish.
read -r -d '' REMOTE_COMMON <<'REMOTE' || true
set -euo pipefail
fail() { printf 'remote: %s\n' "$*" >&2; exit 4; }
check_web_root() {
  local dir="$1"
  case "$dir" in ''|/|*/../*|*/..|*/./*) fail "unsafe remote dir '$dir'" ;; esac
  [ "${dir#/}" != "$dir" ] || fail "remote dir must be absolute"
  [ -d "$dir" ] || fail "remote dir '$dir' does not exist (apply the caddy playbook first)"
  [ -w "$dir" ] || fail "remote dir '$dir' is not writable by $(id -un) (expected owner: jarvis_admin_user)"
  local bad tool
  bad="$(find "$dir" -mindepth 1 -maxdepth 4 -type d ! -writable -print -quit 2>/dev/null || true)"
  [ -z "$bad" ] || fail "subdirectory '$bad' is not writable by $(id -un)"
  for tool in rsync tar mktemp find; do
    command -v "$tool" >/dev/null 2>&1 || fail "'$tool' is not installed on the server"
  done
}
CACHE_DIR="${HOME}/.cache/jarvis-deploy"
BACKUP_DIR="${CACHE_DIR}/backups"
RSYNC_OPTS=(-a --no-owner --no-group '--chmod=D755,F644')
entry_asset() {
  grep -o 'src="/assets/[^"]*\.js"' "$1" | head -n 1 | sed 's/^src="//; s/"$//' || true
}
# Publish in passes: new hashed assets first (old ones stay, so open tabs keep working),
# index.html last for a near-atomic switch, then delete what is no longer in the source.
publish() {
  local src="$1" dst="$2"
  [ -f "$src/index.html" ] || fail "source '$src' has no index.html"
  rsync "${RSYNC_OPTS[@]}" --exclude=/index.html "$src/" "$dst/" </dev/null
  rsync "${RSYNC_OPTS[@]}" "$src/index.html" "$dst/index.html" </dev/null
  rsync "${RSYNC_OPTS[@]}" --delete "$src/" "$dst/" </dev/null
  printf 'JARVIS_ASSET=%s\n' "$(entry_asset "$dst/index.html")"
}
list_backups() {
  [ -d "$BACKUP_DIR" ] || return 0
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -print | sed 's|.*/||' \
    | { grep -E '^[0-9]{8}-[0-9]{6}(-[0-9]+)?$' || true; } | sort
}
REMOTE

read -r -d '' REMOTE_PREPARE <<'REMOTE' || true
main() {
  local dir="$1" dry="$2"
  check_web_root "$dir"
  printf 'JARVIS_BACKUPS=%s\n' "$(list_backups | wc -l | tr -d ' ')"
  if [ "$dry" = "1" ]; then return 0; fi
  mkdir -p "$CACHE_DIR"
  chmod 700 "$CACHE_DIR"
  printf 'JARVIS_STAGE=%s\n' "$(mktemp -d "$CACHE_DIR/stage.XXXXXXXX")"
}
main "$@"
exit 0
REMOTE

read -r -d '' REMOTE_APPLY <<'REMOTE' || true
STAGE=""
trap '[ -n "$STAGE" ] && rm -rf -- "$STAGE"' EXIT
main() {
  local dir="$1" stage="$2" keep="$3"
  case "$stage" in "$CACHE_DIR"/stage.*) ;; *) fail "unexpected staging dir '$stage'" ;; esac
  [ -d "$stage" ] || fail "staging dir '$stage' not found"
  STAGE="$stage"
  check_web_root "$dir"
  mkdir -p "$stage/site"
  tar -xzf "$stage/web.tar.gz" -C "$stage/site" --no-same-owner --no-same-permissions </dev/null
  [ -f "$stage/site/index.html" ] || fail "uploaded archive has no index.html"

  mkdir -p "$BACKUP_DIR"
  local ts backup n=1 old
  ts="$(date -u +%Y%m%d-%H%M%S)"
  backup="$BACKUP_DIR/$ts"
  while [ -e "$backup" ]; do backup="$BACKUP_DIR/$ts-$n"; n=$((n + 1)); done
  if [ -f "$dir/index.html" ]; then
    rsync -a "$dir/" "$backup/" </dev/null
    printf 'remote: backup of current web root -> %s\n' "$backup" >&2
  else
    printf 'remote: web root has no index.html, nothing to back up\n' >&2
  fi

  publish "$stage/site" "$dir"

  for old in $(list_backups | head -n "-$keep"); do
    rm -rf -- "${BACKUP_DIR:?}/$old"
    printf 'remote: pruned old backup %s\n' "$old" >&2
  done
}
main "$@"
exit 0
REMOTE

read -r -d '' REMOTE_ROLLBACK <<'REMOTE' || true
main() {
  local dir="$1" dry="$2" latest
  check_web_root "$dir"
  latest="$(list_backups | tail -n 1)"
  [ -n "$latest" ] || fail "no backups found in $BACKUP_DIR"
  [ -f "$BACKUP_DIR/$latest/index.html" ] || fail "backup $latest has no index.html"
  printf 'remote: restoring backup %s (%s backup(s) stored)\n' "$latest" "$(list_backups | wc -l | tr -d ' ')" >&2
  if [ "$dry" = "1" ]; then
    printf 'JARVIS_ASSET=%s\n' "$(entry_asset "$BACKUP_DIR/$latest/index.html")"
    return 0
  fi
  publish "$BACKUP_DIR/$latest" "$dir"
  rm -rf -- "${BACKUP_DIR:?}/$latest"
  printf 'remote: backup %s consumed\n' "$latest" >&2
}
main "$@"
exit 0
REMOTE

read -r -d '' REMOTE_CLEANUP <<'REMOTE' || true
case "$1" in "$HOME"/.cache/jarvis-deploy/stage.*) rm -rf -- "$1" ;; esac
exit 0
REMOTE

# ---------------------------------------------------------------- local steps
LOCAL_TMP=""
SELECTED_HOST=""
REMOTE_STAGE=""
cleanup() {
  local rc=$?
  if [[ -n "$REMOTE_STAGE" && -n "$SELECTED_HOST" ]]; then
    remote_script "$SELECTED_HOST" "$REMOTE_CLEANUP" "$REMOTE_STAGE" >/dev/null 2>&1 \
      || warn "Could not clean remote staging dir $REMOTE_STAGE"
  fi
  if [[ -n "$LOCAL_TMP" && -d "$LOCAL_TMP" ]]; then rm -rf -- "$LOCAL_TMP"; fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

run_pnpm() {
  if command -v pnpm >/dev/null 2>&1; then
    pnpm "$@"
  else
    local pm
    pm="$(cd "$REPO_ROOT" && node -p "require('./package.json').packageManager || ''" 2>/dev/null || true)"
    [[ "$pm" =~ ^pnpm@[0-9.]+$ ]] || pm="pnpm"
    npx --yes "$pm" "$@"
  fi
}

git_state_warning() {
  step "Git state of apps/web"
  if ! command -v git >/dev/null 2>&1; then warn "git not found; cannot check for uncommitted changes."; return 0; fi
  local changes
  changes="$(git -C "$REPO_ROOT" status --porcelain -- apps/web 2>/dev/null || true)"
  if [[ -n "$changes" ]]; then
    warn "apps/web has uncommitted changes ($(printf '%s\n' "$changes" | wc -l | tr -d ' ') paths): the deployed build will not match any commit."
  else
    ok "apps/web is clean ($(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo 'unknown commit'))"
  fi
}

run_checks_and_build() {
  [[ -d "$WEB_DIR" ]] || die 1 "apps/web not found at $WEB_DIR"
  local task
  if [[ "$SKIP_CHECKS" -eq 1 ]]; then
    warn "--skip-checks: skipping typecheck, lint and test."
  else
    for task in typecheck lint test; do
      step "pnpm $task (apps/web)"
      (cd "$WEB_DIR" && run_pnpm run "$task") || die "$EXIT_CHECKS" "'$task' failed; nothing was deployed."
      ok "$task"
    done
  fi
  step "pnpm build (apps/web)"
  (cd "$WEB_DIR" && run_pnpm run build) || die "$EXIT_CHECKS" "build failed; nothing was deployed."
  ok "build"
}

BUILD_ASSET=""
verify_dist() {
  step "Verifying dist/"
  local index="$DIST_DIR/index.html" tags inline handlers maps count size
  [[ -f "$index" ]] || die "$EXIT_CHECKS" "dist/index.html not found."
  tags="$(tr '\n' ' ' <"$index" | grep -oiE '<script[^>]*>' || true)"
  inline="$(printf '%s\n' "$tags" | grep -viE '[[:space:]]src=' | grep -iE '<script' || true)"
  [[ -z "$inline" ]] || die "$EXIT_CHECKS" "dist/index.html has an inline <script> (blocked by CSP script-src 'self'): $inline"
  handlers="$(grep -oiE '<[^>]+[[:space:]]on[a-z]+=' "$index" || true)"
  [[ -z "$handlers" ]] || die "$EXIT_CHECKS" "dist/index.html has inline event handlers (blocked by CSP)."
  maps="$(find "$DIST_DIR" -type f -name '*.map' | head -n 5)"
  [[ -z "$maps" ]] || die "$EXIT_CHECKS" "Source maps found in dist (must not be published): ${maps//$'\n'/, }"
  BUILD_ASSET="$(grep -o 'src="/assets/[^"]*\.js"' "$index" | head -n 1 | sed 's/^src="//; s/"$//' || true)"
  [[ -n "$BUILD_ASSET" ]] || die "$EXIT_CHECKS" "Could not find the entry script (/assets/*.js) in dist/index.html."
  count="$(find "$DIST_DIR" -type f | wc -l | tr -d ' ')"
  size="$(du -sk "$DIST_DIR" | cut -f1)"
  ok "index.html ok, no inline scripts, no source maps ($count files, ${size} KiB, entry $BUILD_ASSET)"
}

select_host() {
  step "Selecting SSH host (${HOST_LIST[*]})"
  local h err
  for h in "${HOST_LIST[@]}"; do
    if err="$(ssh "${SSH_OPTS[@]}" -n -p "$SSH_PORT" -- "${DEPLOY_USER}@${h}" true 2>&1)"; then
      SELECTED_HOST="$h"
      ok "using ${DEPLOY_USER}@${h}:${SSH_PORT}"
      return 0
    fi
    warn "$h unreachable: $(printf '%s' "$err" | tr -d '\r' | tail -n 1)"
  done
  die "$EXIT_REMOTE" "No host reachable via key-based SSH (${HOST_LIST[*]}). Check Tailscale/LAN, the key and known_hosts (connect once with: ssh ${DEPLOY_USER}@<host>)."
}

# kv <KEY> <text>: value of the last KEY=value line in captured remote output.
kv() { printf '%s\n' "$2" | tr -d '\r' | sed -n "s/^$1=//p" | tail -n 1; }

confirm() {
  if [[ "$ASSUME_YES" -eq 1 ]]; then return 0; fi
  [[ -t 0 ]] || die "$EXIT_USAGE" "No TTY to confirm; re-run with --yes."
  local answer
  read -r -p "$1 [y/N] " answer
  [[ "$answer" =~ ^[yYsS]$ ]] || die 1 "Aborted by user."
}

http_verify() {
  local expected="$1" body code headers csp h
  if [[ "$SKIP_VERIFY" -eq 1 ]]; then warn "--skip-verify: HTTP checks skipped."; return 0; fi
  if ! command -v curl >/dev/null 2>&1; then warn "curl not found; skipping HTTP checks."; return 0; fi
  step "Verifying ${VERIFY_URL}"
  if ! body="$(curl -fsS --max-time 15 "${VERIFY_URL}/" 2>&1)"; then
    warn "Could not fetch ${VERIFY_URL}/ ($(printf '%s' "$body" | tail -n 1)). Verify manually."
  elif [[ -n "$expected" && "$body" != *"$expected"* ]]; then
    die "$EXIT_VERIFY" "${VERIFY_URL}/ does not reference $expected (stale cache or wrong web root?)."
  else
    ok "index.html served with ${expected:-expected content}"
  fi

  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "${VERIFY_URL}/api/health" 2>/dev/null || true)"
  if [[ "$code" == "200" ]]; then ok "/api/health -> 200"; else warn "/api/health -> ${code:-no response} (API down? the static deploy is unaffected)."; fi

  headers="$(curl -fsSI --max-time 10 "${VERIFY_URL}/" 2>/dev/null | tr -d '\r' || true)"
  csp="$(printf '%s\n' "$headers" | grep -i '^content-security-policy:' || true)"
  if [[ -z "$csp" ]]; then
    warn "Content-Security-Policy header missing on ${VERIFY_URL}/ (check the Caddyfile)."
  elif [[ "$csp" != *"script-src 'self'"* ]]; then
    warn "CSP present but without \"script-src 'self'\": $csp"
  else
    ok "CSP header present (script-src 'self')"
  fi
  for h in strict-transport-security x-content-type-options; do
    grep -qi "^$h:" <<<"$headers" || warn "Header $h missing."
  done
  info "Open ${VERIFY_URL} and check the browser console for CSP violations."
}

do_rollback() {
  local out asset
  select_host
  step "Rollback on ${SELECTED_HOST}:${REMOTE_DIR}"
  if [[ "$DRY_RUN" -eq 0 ]]; then confirm "Restore the latest backup into ${REMOTE_DIR} on ${SELECTED_HOST}?"; fi
  out="$(remote_script "$SELECTED_HOST" "${REMOTE_COMMON}"$'\n'"${REMOTE_ROLLBACK}" "$REMOTE_DIR" "$DRY_RUN")" \
    || die "$EXIT_TRANSFER" "Rollback failed (see remote messages above)."
  asset="$(kv JARVIS_ASSET "$out")"
  if [[ "$DRY_RUN" -eq 1 ]]; then ok "dry run: would restore a backup with entry ${asset:-unknown}"; return 0; fi
  ok "restored (entry ${asset:-unknown})"
  http_verify "$asset"
  ok "Rollback finished."
}

do_deploy() {
  local prep out deployed tool
  git_state_warning
  run_checks_and_build
  verify_dist
  select_host

  step "Validating ${REMOTE_DIR} on ${SELECTED_HOST}"
  prep="$(remote_script "$SELECTED_HOST" "${REMOTE_COMMON}"$'\n'"${REMOTE_PREPARE}" "$REMOTE_DIR" "$DRY_RUN")" \
    || die "$EXIT_REMOTE" "Remote validation failed (see messages above)."
  ok "writable by ${DEPLOY_USER}, rsync/tar present, $(kv JARVIS_BACKUPS "$prep") backup(s) stored"

  if [[ "$DRY_RUN" -eq 1 ]]; then
    ok "dry run: would upload dist/ ($BUILD_ASSET) to ${DEPLOY_USER}@${SELECTED_HOST}:${REMOTE_DIR}, back up the current site and keep ${KEEP_BACKUPS} backups."
    return 0
  fi
  REMOTE_STAGE="$(kv JARVIS_STAGE "$prep")"
  if ! [[ "$REMOTE_STAGE" =~ ^/[A-Za-z0-9._/-]+/\.cache/jarvis-deploy/stage\.[A-Za-z0-9]+$ ]]; then
    REMOTE_STAGE=""
    die "$EXIT_REMOTE" "Unexpected remote staging path."
  fi
  confirm "Deploy ${BUILD_ASSET} to ${DEPLOY_USER}@${SELECTED_HOST}:${REMOTE_DIR}?"

  step "Packing dist/"
  LOCAL_TMP="$(mktemp -d "${TMPDIR:-/tmp}/jarvis-deploy.XXXXXXXX")"
  COPYFILE_DISABLE=1 tar -czf "$LOCAL_TMP/web.tar.gz" -C "$DIST_DIR" . || die "$EXIT_TRANSFER" "tar failed."
  ok "$(du -k "$LOCAL_TMP/web.tar.gz" | cut -f1) KiB archive"

  step "Uploading to ${SELECTED_HOST}"
  scp -q "${SSH_OPTS[@]}" -P "$SSH_PORT" -- "$LOCAL_TMP/web.tar.gz" "${DEPLOY_USER}@${SELECTED_HOST}:${REMOTE_STAGE}/web.tar.gz" \
    || die "$EXIT_TRANSFER" "scp failed."
  ok "uploaded"

  step "Publishing (backup, assets, index.html, cleanup)"
  out="$(remote_script "$SELECTED_HOST" "${REMOTE_COMMON}"$'\n'"${REMOTE_APPLY}" "$REMOTE_DIR" "$REMOTE_STAGE" "$KEEP_BACKUPS")" \
    || die "$EXIT_TRANSFER" "Remote publish failed (see messages above). Use --rollback if the site is broken."
  REMOTE_STAGE=""
  deployed="$(kv JARVIS_ASSET "$out")"
  [[ "$deployed" == "$BUILD_ASSET" ]] || die "$EXIT_VERIFY" "Web root references '${deployed}', expected '${BUILD_ASSET}'."
  ok "published ${BUILD_ASSET}"

  http_verify "$BUILD_ASSET"
  ok "Deploy finished."
}

main() {
  local tool
  validate_config
  build_ssh_opts
  for tool in ssh scp tar; do command -v "$tool" >/dev/null 2>&1 || die 1 "'$tool' not found in PATH."; done
  if [[ "$DRY_RUN" -eq 1 ]]; then warn "DRY RUN: nothing will be changed on the server."; fi
  if [[ "$ROLLBACK" -eq 1 ]]; then do_rollback; else do_deploy; fi
}

main
