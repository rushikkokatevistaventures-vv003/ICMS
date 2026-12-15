# ICMS Database Migration, Backup & Restore Guide (Render PostgreSQL)

## 1. Non-Destructive Migration Strategy

ICMS manages PostgreSQL schema and database-level integrity constraints through versioned Prisma migrations in [apps/api/prisma/migrations](../apps/api/prisma/migrations) (`20261214075443_init`).

### Production Rules

1. **Always** apply migrations via Prisma's non-destructive deployment command:
   ```sh
   pnpm --filter @icms/api db:migrate:deploy
   ```
   This is built into the Render `startCommand` in [render.yaml](../render.yaml) so every deployment applies pending migrations safely before traffic starts.
2. **Never** run destructive or schema-drift commands against production PostgreSQL:
   - Forbidden: `prisma migrate reset`
   - Forbidden: `prisma migrate dev`
   - Forbidden: `prisma db push --force-reset`
   - Forbidden: `SEED_DEV_DATA=true pnpm db:seed` (blocked by `NODE_ENV=production` in [seed.ts](../apps/api/prisma/seed.ts))
3. Before deploying any release with new migrations, take an on-demand backup/snapshot first.

---

## 2. Automated Render PostgreSQL Backups

1. **Render Managed Backups:** Paid Render PostgreSQL plans include automated daily snapshots (retention depends on tier: Starter/Basic plans retain limited snapshots; upgrading plan increases retention & PITR availability). Enable automated backups in the Render Postgres dashboard.
2. **Logical External Backups (`pg_dump --format=custom`):**
   Use Render's **External Database URL** (includes TLS `sslmode=require`) to take encrypted off-platform custom-format logical backups with SHA-256 checksums:
   - Linux / CI / macOS: [scripts/backup-postgres.sh](../scripts/backup-postgres.sh)
   - Windows PowerShell: [scripts/backup-postgres.ps1](../scripts/backup-postgres.ps1)

   Example using PostgreSQL client (`pg_dump` v16 matching Render Postgres):

   ```sh
   pg_dump "$RENDER_EXTERNAL_DATABASE_URL" --format=custom --no-owner --no-privileges --file="./backups/icms_db-$(date -u +%Y%m%dT%H%M%SZ).dump"
   sha256sum ./backups/icms_db-*.dump > ./backups/icms_db.sha256
   ```

---

## 3. Verified Restore Procedure

Never run `pg_restore` directly onto the live production database without first testing into a temporary verification database.

### Step 1 — Verify Dump Integrity

```sh
sha256sum -c <backup-file>.dump.sha256
```

### Step 2 — Restore to a Staging / Verification Database

- For Docker / local PostgreSQL drills, use [scripts/restore-postgres.sh](../scripts/restore-postgres.sh) or [scripts/restore-postgres.ps1](../scripts/restore-postgres.ps1).
- For Render staging/recovery PostgreSQL:
  ```sh
  pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$RENDER_TARGET_DATABASE_URL" ./backups/<backup-file>.dump
  ```

### Step 3 — Verify Restored Integrity & Migrations

Run verification checks on the restored target:

```sh
DATABASE_URL="$RENDER_TARGET_DATABASE_URL" npx prisma migrate status --schema=apps/api/prisma/schema.prisma
psql "$RENDER_TARGET_DATABASE_URL" -c "SELECT count(*) AS users FROM users; SELECT count(*) AS employees FROM employees; SELECT count(*) AS projects FROM projects; SELECT count(*) AS audit_logs FROM audit_logs;"
```

### Local Drill Record (Observed 2026-12-14)

- Custom dump `icms_db-20261214T114229Z.dump` verified by SHA-256 and restored via `pg_restore` into `icms_restore_verify`, confirming identical row counts (`users=7`, `employees=7`, `projects=2`, `audit_logs=159`), then dropped cleanly.
