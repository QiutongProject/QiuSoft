#!/usr/bin/env bash
# QiuSoft release deployer (application-only updates).
#
# Builds locally, uploads an immutable release to <base>/releases/<UTC stamp>,
# atomically switches <base>/current, restarts the systemd service, waits for
# /api/health and reloads nginx. Keeps the last 5 releases for rollback.
#
# Prerequisites: one-time server bootstrap (see docs/DEPLOYMENT.md), SSH access
# as root (key or ssh-agent; never hard-code a password here), pnpm + node locally.
#
# NOTE: if your domain is behind Cloudflare (or another proxy), SSH/SCP must
# target the origin IP/host directly; the proxied domain name cannot be used
# for SSH. Set SOFTDOCK_REMOTE to that address (required).
#
# Optional Cloudflare cache purge (needed when HTML/API are edge-cached by
# Cache Rules; see docs/CLOUDFLARE.md): set CLOUDFLARE_ZONE_ID and
# CLOUDFLARE_API_TOKEN (scoped token with Zone:Cache Purge). If unset, the
# script skips the purge and reminds you to purge manually. Use
# CLOUDFLARE_API_BASE only for tests/mirrors.
#
# Usage:
#   SOFTDOCK_REMOTE=root@YOUR_SERVER_IP scripts/deploy-release.sh
#   SOFTDOCK_REMOTE=root@YOUR_SERVER_IP SOFTDOCK_REMOTE_BASE=/opt/softdock scripts/deploy-release.sh
#   SOFTDOCK_REMOTE=root@YOUR_SERVER_IP CLOUDFLARE_ZONE_ID=... CLOUDFLARE_API_TOKEN=... scripts/deploy-release.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# SSH target of the origin server (e.g. root@203.0.113.10); never commit real IPs.
REMOTE="${SOFTDOCK_REMOTE:-}"
if [ -z "$REMOTE" ]; then
  echo "error: SOFTDOCK_REMOTE is required, e.g. SOFTDOCK_REMOTE=root@YOUR_SERVER_IP" >&2
  exit 1
fi
SSH_BIN="${SOFTDOCK_SSH:-ssh}"
SCP_BIN="${SOFTDOCK_SCP:-scp}"
BASE="${SOFTDOCK_REMOTE_BASE:-/opt/softdock}"
NGINX_BIN="${SOFTDOCK_NGINX:-/www/server/nginx/sbin/nginx}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
REL="$BASE/releases/$STAMP"
SSH_OPTS=(-o StrictHostKeyChecking=accept-new -o ConnectTimeout=20)

cd "$ROOT"

echo "[deploy] building server bundle + web assets..."
pnpm build >/dev/null

STAGE="$(mktemp -d)"
cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT

mkdir -p "$STAGE/server" "$STAGE/web" "$STAGE/deploy"
cp server/dist/index.mjs "$STAGE/server/index.mjs"
cp -R web/dist/. "$STAGE/web/"
cp deploy/nginx/softdock-security.inc "$STAGE/deploy/softdock-security.inc"
tar -czf "$STAGE/release.tar.gz" -C "$STAGE" server web deploy

echo "[deploy] uploading release $STAMP to $REMOTE:$REL ..."
"$SSH_BIN" "${SSH_OPTS[@]}" "$REMOTE" "mkdir -p '$REL'"
"$SCP_BIN" "${SSH_OPTS[@]}" "$STAGE/release.tar.gz" "$REMOTE:$REL/release.tar.gz"

echo "[deploy] activating release ..."
"$SSH_BIN" "${SSH_OPTS[@]}" "$REMOTE" "bash -s" <<REMOTE_SCRIPT
set -euo pipefail
REL='$REL'
BASE='$BASE'
NGINX='$NGINX_BIN'

cd "\$REL"
tar -xzf release.tar.gz
rm -f release.tar.gz

# Root-owned, readable by nginx (www) and the service user; never writable by them.
chown -R root:www "\$REL"
find "\$REL" -type d -exec chmod 750 {} +
find "\$REL" -type f -exec chmod 640 {} +

ln -sfn "\$REL" "\$BASE/current"

if systemctl is-active --quiet softdock; then
  systemctl restart softdock
else
  systemctl start softdock
fi

ready=0
for _ in \$(seq 1 30); do
  if curl -fsS -m 2 http://127.0.0.1:3210/api/health >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 0.5
done
if [ "\$ready" != "1" ]; then
  echo "[deploy] service did not become healthy; recent logs:" >&2
  journalctl -u softdock -n 40 --no-pager >&2 || true
  exit 1
fi
curl -fsS -m 3 http://127.0.0.1:3210/api/health >/dev/null

if [ -x "\$NGINX" ]; then
  "\$NGINX" -t
  "\$NGINX" -s reload
fi

# Keep the five newest releases; never remove the active one.
active="\$(readlink -f "\$BASE/current")"
ls -1dt "\$BASE"/releases/* 2>/dev/null | tail -n +6 | while read -r old; do
  if [ "\$old" != "\$active" ]; then
    rm -rf -- "\$old"
  fi
done

echo "[deploy] release active: \$REL"
REMOTE_SCRIPT

# Purge the edge cache after activation so a cached index.html can never point
# at hashed assets that the new release no longer serves.
CF_TOKEN="${CLOUDFLARE_API_TOKEN:-}"
CF_ZONE="${CLOUDFLARE_ZONE_ID:-}"
CF_API_BASE="${CLOUDFLARE_API_BASE:-https://api.cloudflare.com/client/v4}"
if [ -n "$CF_TOKEN" ] && [ -n "$CF_ZONE" ]; then
  echo "[deploy] purging Cloudflare cache for zone $CF_ZONE ..."
  if curl -fsS -m 25 -X POST "$CF_API_BASE/zones/$CF_ZONE/purge_cache" \
      -H "Authorization: Bearer $CF_TOKEN" \
      -H 'Content-Type: application/json' \
      --data '{"purge_everything":true}' >/dev/null; then
    echo "[deploy] Cloudflare cache purged."
  else
    echo "[deploy] WARNING: Cloudflare purge failed; purge manually (Caching > Configuration > Purge Everything)." >&2
  fi
else
  echo "[deploy] Cloudflare purge skipped (set CLOUDFLARE_ZONE_ID + CLOUDFLARE_API_TOKEN to auto-purge after deploy)."
fi

echo "[deploy] done. Verify: https://fly117.top/api/health"
