import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { StorageService } from './storage.service';

describe('StorageService (local & Backblaze B2 S3 drivers)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('stores, reads, prefixes, deletes, and prevents traversal on local driver', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'icms-storage-test-'));
    try {
      const config = new ConfigService({
        STORAGE_DRIVER: 'local',
        STORAGE_LOCAL_DIR: dir,
      });
      const svc = new StorageService(config);
      expect(svc.getDriver()).toBe('local');

      const payload = Buffer.from('%PDF-1.7 local test');
      const key = await svc.putObject(payload, '.pdf', {
        prefix: 'employees/emp-1',
        contentType: 'application/pdf',
      });
      expect(key).toMatch(/^employees\/emp-1\/[0-9a-f-]+\.pdf$/);

      const loaded = await svc.getObject(key);
      expect(loaded.equals(payload)).toBe(true);

      await expect(svc.getObject('../../etc/passwd')).rejects.toThrow(NotFoundException);

      await svc.deleteObject(key);
      await expect(svc.getObject(key)).rejects.toThrow(NotFoundException);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uploads private objects, downloads buffers, checks connectivity, and deletes via S3Client', async () => {
    const sendSpy = jest.spyOn(S3Client.prototype, 'send');
    const config = new ConfigService({
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
      S3_REGION: 'us-west-004',
      S3_BUCKET: 'icms-company-files',
      S3_ACCESS_KEY_ID: 'test-key-id',
      S3_SECRET_ACCESS_KEY: 'test-secret-key',
      S3_FORCE_PATH_STYLE: true,
    });
    const svc = new StorageService(config);
    expect(svc.getDriver()).toBe('s3');

    const payload = Buffer.from('%PDF-1.7 b2 object');
    sendSpy.mockResolvedValueOnce({} as never);
    const key = await svc.putObject(payload, '.pdf', {
      prefix: 'finance/expenses/exp-1',
      contentType: 'application/pdf',
    });
    expect(key).toMatch(/^finance\/expenses\/exp-1\/[0-9a-f-]+\.pdf$/);

    const putCmd = sendSpy.mock.calls[0]?.[0] as PutObjectCommand;
    expect(putCmd).toBeInstanceOf(PutObjectCommand);
    expect(putCmd.input.Bucket).toBe('icms-company-files');
    expect(putCmd.input.Key).toBe(key);
    expect(putCmd.input.ContentType).toBe('application/pdf');
    expect(putCmd.input.ACL).toBeUndefined();

    sendSpy.mockResolvedValueOnce({
      Body: { transformToByteArray: async () => new Uint8Array(payload) },
    } as never);
    const downloaded = await svc.getObject(key);
    expect(downloaded.equals(payload)).toBe(true);
    expect(sendSpy.mock.calls[1]?.[0]).toBeInstanceOf(GetObjectCommand);

    sendSpy.mockRejectedValueOnce(
      Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' }) as never,
    );
    await expect(svc.getObject(key)).rejects.toThrow(NotFoundException);

    sendSpy.mockResolvedValueOnce({} as never);
    const diag = await svc.checkConnectivity();
    expect(diag).toEqual({
      driver: 's3',
      bucket: 'icms-company-files',
      region: 'us-west-004',
    });
    expect(sendSpy.mock.calls[3]?.[0]).toBeInstanceOf(HeadBucketCommand);

    sendSpy.mockResolvedValueOnce({} as never);
    await svc.deleteObject(key);
    const delCmd = sendSpy.mock.calls[4]?.[0] as DeleteObjectCommand;
    expect(delCmd).toBeInstanceOf(DeleteObjectCommand);
    expect(delCmd.input.Bucket).toBe('icms-company-files');
    expect(delCmd.input.Key).toBe(key);

    sendSpy.mockRejectedValueOnce(
      Object.assign(new Error('Upstream B2 503'), { name: 'ServiceUnavailable' }) as never,
    );
    await expect(svc.putObject(payload, '.pdf')).rejects.toThrow(ServiceUnavailableException);
  });
});
