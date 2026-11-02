#!/usr/bin/env bash
# Idempotent VPS preparation; runs on the server, invoked by deploy.sh on every deploy.
set -euo pipefail

BASE=/opt/channelbase
ENV_FILE="$BASE/.env.production"

# next build peaks above 1 GB and this box has 3.8 GB, no swap, and IZIK OS running on it.
if [ -z "$(swapon --show)" ]; then
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if [ ! -f "$ENV_FILE" ]; then
  umask 077
  cp "$BASE/src/deploy/.env.production.example" "$ENV_FILE"
  db_password="$(openssl rand -hex 24)"
  sed -i \
    -e "s/^POSTGRES_PASSWORD=CHANGE_ME/POSTGRES_PASSWORD=$db_password/" \
    -e "s/channelbase:CHANGE_ME@/channelbase:$db_password@/" \
    -e "s/^JWT_SECRET=CHANGE_ME/JWT_SECRET=$(openssl rand -hex 32)/" \
    -e "s/^ENCRYPTION_KEY=CHANGE_ME/ENCRYPTION_KEY=$(openssl rand -hex 32)/" \
    "$ENV_FILE"
fi

mkdir -p /opt/backups/channelbase
echo "30 3 * * * root /bin/bash $BASE/src/deploy/backup-db.sh" > /etc/cron.d/channelbase-backup

ufw allow 443/tcp >/dev/null
