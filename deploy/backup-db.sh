#!/usr/bin/env bash
# Daily database dump, kept for 14 days. Installed by setup-server.sh into /etc/cron.d.
set -euo pipefail

DIR=/opt/backups/channelbase
TARGET="$DIR/db-$(date +%Y%m%d-%H%M%S).sql.gz"

docker exec channelbase-prod-postgres-1 pg_dump -U channelbase channelbase | gzip > "$TARGET.tmp"
mv "$TARGET.tmp" "$TARGET"
find "$DIR" -name 'db-*.sql.gz' -mtime +14 -delete
