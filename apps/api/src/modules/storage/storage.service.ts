import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface PutObjectOptions {
  prefix?: string;
  contentType?: string;
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly driver: 'local' | 's3';
  private readonly baseDir: string;
  private readonly bucket: string | null;
  private readonly region: string | null;
  private readonly s3: S3Client | null;

  constructor(private readonly config: ConfigService) {
    this.driver = this.config.get<'local' | 's3'>('STORAGE_DRIVER', 'local');
    const configuredDir = this.config.get<string>('STORAGE_LOCAL_DIR', './uploads');
    this.baseDir = path.resolve(process.cwd(), configuredDir);

    if (this.driver === 's3') {
      const endpoint = this.config.getOrThrow<string>('S3_ENDPOINT').trim();
      const region = this.config.getOrThrow<string>('S3_REGION').trim();
      const bucket = this.config.getOrThrow<string>('S3_BUCKET').trim();
      const accessKeyId = this.config.getOrThrow<string>('S3_ACCESS_KEY_ID').trim();
      const secretAccessKey = this.config.getOrThrow<string>('S3_SECRET_ACCESS_KEY').trim();
      const forcePathStyle = this.config.get<boolean>('S3_FORCE_PATH_STYLE', true);

      this.bucket = bucket;
      this.region = region;
      this.s3 = new S3Client({
        endpoint,
        region,
        credentials: { accessKeyId, secretAccessKey },
        forcePathStyle,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
      this.logger.log(`StorageService initialized with S3 driver (bucket=${bucket})`);
    } else {
      this.bucket = null;
      this.region = null;
      this.s3 = null;
    }
  }

  getDriver(): 'local' | 's3' {
    return this.driver;
  }

  private normalizeObjectKey(storageKey: string): string {
    const normalized = storageKey.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (
      !normalized ||
      normalized.includes('..') ||
      normalized.includes('\0') ||
      !/^[a-zA-Z0-9/_-]+(\.[a-zA-Z0-9]+)?$/.test(normalized)
    ) {
      throw new NotFoundException('Invalid storage key');
    }
    return normalized;
  }

  private resolveSafeLocalPath(storageKey: string): string {
    const normalized = this.normalizeObjectKey(storageKey);
    const resolved = path.resolve(this.baseDir, normalized);
    const basePrefix = this.baseDir.endsWith(path.sep)
      ? this.baseDir
      : `${this.baseDir}${path.sep}`;
    if (!resolved.startsWith(basePrefix)) {
      throw new NotFoundException('Invalid storage key');
    }
    return resolved;
  }

  private sanitizePrefix(prefix?: string): string {
    if (!prefix) return '';
    return prefix
      .replace(/\\/g, '/')
      .split('/')
      .map((seg) => seg.replace(/[^a-zA-Z0-9_-]/g, ''))
      .filter(Boolean)
      .join('/');
  }

  private handleS3Error(operation: string, err: unknown): never {
    const name = (err as { name?: string })?.name ?? 'UnknownError';
    const statusCode = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata
      ?.httpStatusCode;
    this.logger.error(`S3 ${operation} failed (code=${name}, status=${statusCode ?? 'n/a'})`);
    throw new ServiceUnavailableException({
      code: 'STORAGE_UNAVAILABLE',
      message: 'Object storage operation failed.',
    });
  }

  private isS3NotFound(err: unknown): boolean {
    const name = (err as { name?: string })?.name;
    const statusCode = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata
      ?.httpStatusCode;
    return name === 'NoSuchKey' || name === 'NotFound' || statusCode === 404;
  }

  async putObject(buffer: Buffer, extensionHint = '', options?: PutObjectOptions): Promise<string> {
    const safeExt = extensionHint.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10);
    const cleanPrefix = this.sanitizePrefix(options?.prefix);
    const fileName = `${randomUUID()}${safeExt}`;
    const storageKey = cleanPrefix ? `${cleanPrefix}/${fileName}` : fileName;

    if (this.driver === 's3' && this.s3 && this.bucket) {
      try {
        await this.s3.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: storageKey,
            Body: buffer,
            ContentType: options?.contentType ?? 'application/octet-stream',
          }),
        );
      } catch (err) {
        this.handleS3Error('putObject', err);
      }
      return storageKey;
    }

    const target = this.resolveSafeLocalPath(storageKey);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, buffer);
    return storageKey;
  }

  async getObject(storageKey: string): Promise<Buffer> {
    const key = this.normalizeObjectKey(storageKey);

    if (this.driver === 's3' && this.s3 && this.bucket) {
      try {
        const res = await this.s3.send(
          new GetObjectCommand({
            Bucket: this.bucket,
            Key: key,
          }),
        );
        if (!res.Body) {
          throw new NotFoundException('Stored file not found');
        }
        const bytes = await res.Body.transformToByteArray();
        return Buffer.from(bytes);
      } catch (err) {
        if (err instanceof NotFoundException) {
          throw err;
        }
        if (this.isS3NotFound(err)) {
          throw new NotFoundException('Stored file not found');
        }
        this.handleS3Error('getObject', err);
      }
    }

    const target = this.resolveSafeLocalPath(key);
    try {
      return await readFile(target);
    } catch {
      throw new NotFoundException('Stored file not found');
    }
  }

  async deleteObject(storageKey: string): Promise<void> {
    const key = this.normalizeObjectKey(storageKey);

    if (this.driver === 's3' && this.s3 && this.bucket) {
      try {
        await this.s3.send(
          new DeleteObjectCommand({
            Bucket: this.bucket,
            Key: key,
          }),
        );
      } catch (err) {
        if (!this.isS3NotFound(err)) {
          this.handleS3Error('deleteObject', err);
        }
      }
      return;
    }

    const target = this.resolveSafeLocalPath(key);
    await unlink(target).catch(() => undefined);
  }

  async checkConnectivity(): Promise<{ driver: 'local' | 's3'; bucket?: string; region?: string }> {
    if (this.driver === 's3' && this.s3 && this.bucket) {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return {
        driver: 's3',
        bucket: this.bucket,
        region: this.region ?? undefined,
      };
    }
    await mkdir(this.baseDir, { recursive: true });
    return { driver: 'local' };
  }
}
