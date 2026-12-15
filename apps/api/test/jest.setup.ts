process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://icms:test@localhost:5432/icms_test?schema=public';
process.env.DIRECT_URL ??= process.env.DATABASE_URL;
process.env.SESSION_SECRET ??= 'test-session-secret-minimum-32-characters-long';
process.env.MFA_ENCRYPTION_KEY ??= 'test-mfa-encryption-key-minimum-32-characters';
process.env.STORAGE_DRIVER ??= 'local';
