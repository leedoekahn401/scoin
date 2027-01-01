#!/usr/bin/env bash
# Nightly pg_dump (NFR-REL-04). Run from cron, e.g.:
#   0 2 * * * /opt/schoolcoin/infra/scripts/backup-db.sh
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must be set}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/schoolcoin}"
KEEP_DAYS="${KEEP_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
file="$BACKUP_DIR/schoolcoin-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
# Prisma's ?schema=public is not a PostgreSQL setting: pg_dump refuses a URL that has it.
url=$(sed -E 's/([?&])schema=[^&]*(&|$)/\1/; s/[?&]$//' <<< "$DATABASE_URL")
# Written under another name first, so a failed dump never looks like a backup.
trap 'rm -f "$file.part"' EXIT
pg_dump --no-owner --no-acl "$url" | gzip > "$file.part"
mv "$file.part" "$file"
find "$BACKUP_DIR" -name 'schoolcoin-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
echo "Backup written to $file"
