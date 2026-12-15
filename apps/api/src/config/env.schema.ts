import { z } from 'zod';

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_ENV: z.enum(['development', 'staging', 'production']).optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    APP_TIMEZONE: z.string().default('Asia/Kolkata'),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    FRONTEND_URL: z.string().url().optional(),
    TRUST_PROXY: z
      .string()
      .optional()
      .transform((val) => (val === undefined ? undefined : val === 'true')),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    DIRECT_URL: z.string().min(1).optional(),
    LOCAL_DATABASE_URL: z.string().min(1).optional(),
    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
    MFA_ENCRYPTION_KEY: z.string().min(32, 'MFA_ENCRYPTION_KEY must be at least 32 characters'),
    SESSION_COOKIE_NAME: z.string().min(1).default('icms_sid'),
    SESSION_COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).optional(),
    SESSION_IDLE_HOURS: z.coerce.number().int().positive().default(12),
    SESSION_MAX_DAYS: z.coerce.number().int().positive().default(7),
    TOTP_WINDOW: z.coerce.number().int().min(1).max(3).default(2),
    MFA_ENFORCEMENT_MODE: z.enum(['optional', 'role_based', 'all_users']).optional(),
    MAIL_PROVIDER: z.enum(['smtp', 'noop']).default('smtp'),
    SMTP_HOST: z.string().default('localhost'),
    SMTP_PORT: z.coerce.number().int().positive().default(1025),
    SMTP_SECURE: z
      .string()
      .optional()
      .transform((val) => val === 'true'),
    SMTP_USER: z.string().optional().default(''),
    SMTP_PASS: z.string().optional().default(''),
    SMTP_FROM: z.string().email().default('no-reply@icms.local'),
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('./uploads'),
    S3_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_FORCE_PATH_STYLE: z
      .string()
      .optional()
      .transform((val) => (val === undefined ? true : val === 'true')),
    MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(10485760),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (env.DATABASE_URL.includes('localhost') || env.DATABASE_URL.includes('127.0.0.1')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message: 'Production DATABASE_URL must not point to localhost',
        });
      }
      if (env.APP_ENV !== 'staging' && env.STORAGE_DRIVER !== 's3') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['STORAGE_DRIVER'],
          message:
            'Production STORAGE_DRIVER must be "s3" (Backblaze B2); ephemeral local storage is not permitted in production',
        });
      }
      if (env.SESSION_SECRET.includes('replace-with')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SESSION_SECRET'],
          message: 'Production SESSION_SECRET must not use placeholder values',
        });
      }
      if (env.MFA_ENCRYPTION_KEY.includes('replace-with')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MFA_ENCRYPTION_KEY'],
          message: 'Production MFA_ENCRYPTION_KEY must not use placeholder values',
        });
      }
    }

    if (env.STORAGE_DRIVER === 's3') {
      const s3Required: Array<[keyof typeof env, string]> = [
        ['S3_ENDPOINT', 'S3_ENDPOINT is required when STORAGE_DRIVER=s3'],
        ['S3_REGION', 'S3_REGION is required when STORAGE_DRIVER=s3'],
        ['S3_BUCKET', 'S3_BUCKET is required when STORAGE_DRIVER=s3'],
        ['S3_ACCESS_KEY_ID', 'S3_ACCESS_KEY_ID is required when STORAGE_DRIVER=s3'],
        ['S3_SECRET_ACCESS_KEY', 'S3_SECRET_ACCESS_KEY is required when STORAGE_DRIVER=s3'],
      ];
      for (const [key, msg] of s3Required) {
        const val = String(env[key] ?? '').trim();
        if (!val || val.includes('YOUR_REGION') || val.includes('replace-with')) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${msg} (placeholder values are not allowed)`,
          });
        }
      }
      if (env.S3_ENDPOINT) {
        try {
          const parsedUrl = new URL(env.S3_ENDPOINT);
          if (env.NODE_ENV === 'production' && parsedUrl.protocol !== 'https:') {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['S3_ENDPOINT'],
              message: 'Production S3_ENDPOINT must use HTTPS',
            });
          }
        } catch {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['S3_ENDPOINT'],
            message: 'S3_ENDPOINT must be a valid URL',
          });
        }
      }
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Environment validation failed: ${formatted}`);
  }
  return parsed.data;
}
