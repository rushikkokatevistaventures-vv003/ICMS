#!/usr/bin/env sh
set -eu

CONTAINER="${POSTGRES_CONTAINER:-icms-prod-postgres}"
DB_USER="${POSTGRES_USER:-icms}"
DB_NAME="${POSTGRES_DB:-icms_db}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP_FILE="$BACKUP_DIR/${DB_NAME}-${TS}.dump"

docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner --no-acl -f /tmp/icms_backup.dump
docker cp "$CONTAINER:/tmp/icms_backup.dump" "$DUMP_FILE"
docker exec "$CONTAINER" rm -f /tmp/icms_backup.dump

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$DUMP_FILE" > "${DUMP_FILE}.sha256"
fi

if [ "$RETENTION_DAYS" -gt 0 ]; then
  find "$BACKUP_DIR" -name "${DB_NAME}-*.dump*" -mtime +"$RETENTION_DAYS" -delete
fi

echo "Backup created: $DUMP_FILE"
