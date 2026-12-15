import { Injectable } from '@nestjs/common';
import { APP_TIMEZONE, toIstDateString } from '@icms/shared';
import { PrismaService } from '../../prisma/prisma.service';

export interface HealthStatus {
  status: 'ok' | 'degraded';
  service: string;
  timezone: string;
  istDate: string;
  database: 'up' | 'down';
  uptimeSeconds: number;
}

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  async getHealth(): Promise<HealthStatus> {
    const dbUp = await this.prisma.ping();
    return {
      status: dbUp ? 'ok' : 'degraded',
      service: 'icms-api',
      timezone: APP_TIMEZONE,
      istDate: toIstDateString(new Date()),
      database: dbUp ? 'up' : 'down',
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }
}
