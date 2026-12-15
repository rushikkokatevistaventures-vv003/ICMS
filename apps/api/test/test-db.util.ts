export function resolveIntegrationDbUrl(): string {
  const explicit = process.env.TEST_DATABASE_URL?.trim();
  if (explicit) {
    return explicit;
  }
  const local = process.env.LOCAL_DATABASE_URL?.trim();
  if (local) {
    return local;
  }
  const envDb = process.env.DATABASE_URL?.trim();
  if (envDb && !envDb.includes(':test@')) {
    return envDb;
  }
  return 'postgresql://icms:icms_local_dev_password@localhost:5432/icms_db?schema=public';
}
