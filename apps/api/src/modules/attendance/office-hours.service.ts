import { BadRequestException, Injectable } from '@nestjs/common';
import {
  DEFAULT_OFFICE_HOURS_CONFIG,
  isValidHhMmTime,
  isValidIanaTimezone,
  OFFICE_HOURS_SETTING_KEY,
  OfficeHoursConfig,
  parseOfficeHoursConfig,
} from '@icms/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class OfficeHoursService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getOfficeHours(): Promise<OfficeHoursConfig> {
    if (!this.prisma.companySetting) {
      return { ...DEFAULT_OFFICE_HOURS_CONFIG };
    }
    const row = await this.prisma.companySetting.findUnique({
      where: { key: OFFICE_HOURS_SETTING_KEY },
    });
    return parseOfficeHoursConfig(row?.value);
  }

  async updateOfficeHours(
    actorUserId: string,
    input: OfficeHoursConfig,
  ): Promise<OfficeHoursConfig> {
    const start = input.officeStartTime.trim();
    const end = input.officeEndTime.trim();
    const timezone = input.timezone.trim();

    if (!isValidHhMmTime(start) || !isValidHhMmTime(end)) {
      throw new BadRequestException({
        code: 'INVALID_OFFICE_HOURS_FORMAT',
        message: 'Office start and end times must use 24-hour HH:mm format.',
      });
    }
    if (end <= start) {
      throw new BadRequestException({
        code: 'INVALID_OFFICE_HOURS_RANGE',
        message: 'Office end time must be later than office start time.',
      });
    }
    if (!isValidIanaTimezone(timezone)) {
      throw new BadRequestException({
        code: 'INVALID_TIMEZONE',
        message: `"${timezone}" is not a valid IANA timezone (e.g. Asia/Kolkata).`,
      });
    }

    const nextConfig: OfficeHoursConfig = {
      officeStartTime: start,
      officeEndTime: end,
      timezone,
      enforceEarlyCheckInRestriction: Boolean(input.enforceEarlyCheckInRestriction),
      officeEndNotificationsEnabled: Boolean(input.officeEndNotificationsEnabled),
    };

    const existing = await this.prisma.companySetting.findUnique({
      where: { key: OFFICE_HOURS_SETTING_KEY },
    });
    const before = parseOfficeHoursConfig(existing?.value);

    await this.prisma.companySetting.upsert({
      where: { key: OFFICE_HOURS_SETTING_KEY },
      update: {
        value: nextConfig as unknown as Prisma.InputJsonValue,
        updatedById: actorUserId,
      },
      create: {
        key: OFFICE_HOURS_SETTING_KEY,
        value: nextConfig as unknown as Prisma.InputJsonValue,
        description:
          'Company office hours, timezone, early check-in rule, and end-of-day reminder policy',
        updatedById: actorUserId,
      },
    });

    await this.audit.log({
      actorUserId,
      action: 'COMPANY_OFFICE_HOURS_UPDATED',
      entityType: 'CompanySetting',
      entityId: OFFICE_HOURS_SETTING_KEY,
      beforeState: before,
      afterState: nextConfig,
    });

    return nextConfig;
  }
}
