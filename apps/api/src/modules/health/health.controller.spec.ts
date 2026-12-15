import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';

describe('HealthController (Integration)', () => {
  let app: INestApplication;
  const mockPrisma = {
    ping: jest.fn().mockResolvedValue(true),
    $connect: jest.fn(),
    $disconnect: jest.fn(),
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgresql://icms:test@localhost:5432/icms_test';
    process.env.SESSION_SECRET = 'test-session-secret-minimum-32-characters-long';
    process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-minimum-32-characters';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /api/v1/health returns enveloped ok status when DB ping succeeds', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(res.body.data).toMatchObject({
      status: 'ok',
      service: 'icms-api',
      timezone: 'Asia/Kolkata',
      database: 'up',
    });
    expect(res.body.meta.timestamp).toBeDefined();
  });

  it('GET /api/v1/health returns 503 Service Unavailable when DB ping fails', async () => {
    mockPrisma.ping.mockResolvedValueOnce(false);
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(503);

    expect(res.body.error.code).toBe('DATABASE_UNAVAILABLE');
  });

  it('GET /api/v1/health/live returns 200 ok for liveness checks', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);

    expect(res.body.data).toEqual({
      status: 'ok',
      service: 'icms-api',
    });
  });
});
