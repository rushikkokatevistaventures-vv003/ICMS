#!/usr/bin/env sh
set -eu

BACKUP_FILE="${1:?Usage: restore-postgres.sh <backup-file.dump> [target-db]}"
CONTAINER="${POSTGRES_CONTAINER:-icms-prod-postgres}"
DB_USER="${POSTGRES_USER:-icms}"
TARGET_DB="${2:-${POSTGRES_DB:-icms_db}}"

if [ ! -f "$BACKUP_FILE" ]; then
  echo "Backup file not found: $BACKUP_FILE" >&2
  exit 1
fi

if [ -f "${BACKUP_FILE}.sha256" ] && command -v sha256sum >/dev/null 2>&1; then
  sha256sum -c "${BACKUP_FILE}.sha256"
fi

docker cp "$BACKUP_FILE" "$CONTAINER:/tmp/icms_restore.dump"
docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "CREATE DATABASE \"$TARGET_DB\";" >/dev/null 2>&1 || true
docker exec "$CONTAINER" pg_restore -U "$DB_USER" -d "$TARGET_DB" --clean --if-exists --no-owner --no-acl /tmp/icms_restore.dump
docker exec "$CONTAINER" rm -f /tmp/icms_restore.dump

echo "Restore completed into database '$TARGET_DB' from $BACKUP_FILE"
