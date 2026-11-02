#!/usr/bin/env bash
# Ships the working tree (tracked + untracked, minus .gitignore) to the VPS and rebuilds.
# Run from Git Bash on the dev machine: bash deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

SSH_TARGET="${SSH_TARGET:-root@191.215.38.220}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/izik_vps_deploy}"
remote() { ssh -i "$SSH_KEY" -o BatchMode=yes "$SSH_TARGET" "$@"; }

echo "==> Uploading source"
comm -23 <(git ls-files -co --exclude-standard | sort) <(git ls-files -d | sort) \
  | tar -czf - --verbatim-files-from -T - \
  | remote 'set -e
      rm -rf /opt/channelbase/src.new
      mkdir -p /opt/channelbase/src.new
      tar -xzf - -C /opt/channelbase/src.new
      rm -rf /opt/channelbase/src
      mv /opt/channelbase/src.new /opt/channelbase/src'

echo "==> Preparing server"
remote 'bash /opt/channelbase/src/deploy/setup-server.sh'

# Built one at a time: the VPS has a single vCPU shared with IZIK OS. The running
# containers keep serving until `up` swaps them. Caddy is recreated because deploying
# replaces the Caddyfile its bind mount points at.
echo "==> Building and starting"
remote 'set -e
  cd /opt/channelbase/src/deploy
  C="docker compose --env-file /opt/channelbase/.env.production"
  $C build api
  $C build web
  $C up -d --remove-orphans --wait --wait-timeout 180 postgres redis api worker web
  $C up -d --force-recreate caddy
  $C ps'
