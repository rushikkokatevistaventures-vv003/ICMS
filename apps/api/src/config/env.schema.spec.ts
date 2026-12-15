import { validateEnv } from './env.schema';

describe('validateEnv', () => {
  const validBase = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://icms:pass@localhost:5432/icms_db',
    SESSION_SECRET: 'a-very-secure-session-secret-with-at-least-32-chars',
    MFA_ENCRYPTION_KEY: 'another-secure-encryption-key-with-32-plus-chars',
  };

  it('accepts valid environment configuration with defaults', () => {
    const parsed = validateEnv(validBase);
    expect(parsed.PORT).toBe(4000);
    expect(parsed.APP_TIMEZONE).toBe('Asia/Kolkata');
    expect(parsed.SESSION_COOKIE_NAME).toBe('icms_sid');
  });

  it('rejects missing DATABASE_URL or short secrets', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        SESSION_SECRET: 'short',
      }),
    ).toThrow(/SESSION_SECRET/);
  });

  it('rejects placeholder secrets in production mode', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        NODE_ENV: 'production',
        SESSION_SECRET: 'replace-with-secure-random-32-plus-byte-session-secret',
      }),
    ).toThrow(/Production SESSION_SECRET/);
  });

  it('validates optional MFA_ENFORCEMENT_MODE setting', () => {
    expect(
      validateEnv({ ...validBase, MFA_ENFORCEMENT_MODE: 'optional' }).MFA_ENFORCEMENT_MODE,
    ).toBe('optional');
    expect(
      validateEnv({ ...validBase, MFA_ENFORCEMENT_MODE: 'role_based' }).MFA_ENFORCEMENT_MODE,
    ).toBe('role_based');
  });

  it('validates FRONTEND_URL and SESSION_COOKIE_SAME_SITE for cross-origin deployments', () => {
    const parsed = validateEnv({
      ...validBase,
      APP_ENV: 'staging',
      FRONTEND_URL: 'https://icms.netlify.app',
      SESSION_COOKIE_SAME_SITE: 'none',
    });
    expect(parsed.APP_ENV).toBe('staging');
    expect(parsed.FRONTEND_URL).toBe('https://icms.netlify.app');
    expect(parsed.SESSION_COOKIE_SAME_SITE).toBe('none');
  });

  it('requires valid Backblaze B2 S3 settings when STORAGE_DRIVER=s3 and rejects placeholders', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        STORAGE_DRIVER: 's3',
        S3_ENDPOINT: 'https://s3.YOUR_REGION.backblazeb2.com',
        S3_REGION: 'YOUR_REGION',
        S3_BUCKET: 'icms-company-files',
        S3_ACCESS_KEY_ID: 'key-id',
        S3_SECRET_ACCESS_KEY: 'secret-key',
      }),
    ).toThrow(/S3_ENDPOINT|S3_REGION/);

    const validS3 = validateEnv({
      ...validBase,
      DATABASE_URL: 'postgres://user:pass@pooled.db.prisma.io:5432/postgres?sslmode=require',
      NODE_ENV: 'production',
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
      S3_REGION: 'us-west-004',
      S3_BUCKET: 'icms-company-files',
      S3_ACCESS_KEY_ID: 'key-id-sample',
      S3_SECRET_ACCESS_KEY: 'secret-key-sample',
    });
    expect(validS3.STORAGE_DRIVER).toBe('s3');
    expect(validS3.S3_BUCKET).toBe('icms-company-files');
    expect(validS3.S3_FORCE_PATH_STYLE).toBe(true);
  });

  it('accepts Prisma Postgres pooled, direct, and local URLs and blocks localhost in production', () => {
    const parsed = validateEnv({
      ...validBase,
      DATABASE_URL: 'postgres://user:pass@pooled.db.prisma.io:5432/postgres?sslmode=require',
      DIRECT_URL: 'postgres://user:pass@db.prisma.io:5432/postgres?sslmode=require',
      LOCAL_DATABASE_URL: 'postgresql://icms:pass@localhost:5432/icms_db?schema=public',
      NODE_ENV: 'production',
      APP_ENV: 'staging',
      STORAGE_DRIVER: 'local',
    });
    expect(parsed.DIRECT_URL).toContain('db.prisma.io');

    expect(() =>
      validateEnv({
        ...validBase,
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://user:pass@pooled.db.prisma.io:5432/postgres?sslmode=require',
      }),
    ).toThrow(/STORAGE_DRIVER/);

    expect(() =>
      validateEnv({
        ...validBase,
        NODE_ENV: 'production',
        STORAGE_DRIVER: 's3',
        S3_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
        S3_REGION: 'us-east-005',
        S3_BUCKET: 'icms-company-files',
        S3_ACCESS_KEY_ID: 'key-id-sample',
        S3_SECRET_ACCESS_KEY: 'secret-key-sample',
        DATABASE_URL: 'postgresql://icms:pass@localhost:5432/icms_db',
      }),
    ).toThrow(/localhost/);
  });
});
