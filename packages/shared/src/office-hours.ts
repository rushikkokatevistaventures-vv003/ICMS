import { APP_TIMEZONE, isValidIanaTimezone } from './timezone';

export const OFFICE_HOURS_SETTING_KEY = 'attendance.office_hours';

export interface OfficeHoursConfig {
  officeStartTime: string;
  officeEndTime: string;
  timezone: string;
  enforceEarlyCheckInRestriction: boolean;
  officeEndNotificationsEnabled: boolean;
}

export const DEFAULT_OFFICE_HOURS_CONFIG: OfficeHoursConfig = {
  officeStartTime: '10:00',
  officeEndTime: '19:00',
  timezone: APP_TIMEZONE,
  enforceEarlyCheckInRestriction: false,
  officeEndNotificationsEnabled: true,
};

const HH_MM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidHhMmTime(value: string): boolean {
  return HH_MM_REGEX.test(value.trim());
}

/**
 * Normalizes a persisted CompanySetting JSON value into a valid OfficeHoursConfig.
 */
export function parseOfficeHoursConfig(raw: unknown): OfficeHoursConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_OFFICE_HOURS_CONFIG };
  }
  const obj = raw as Partial<OfficeHoursConfig>;
  const start =
    typeof obj.officeStartTime === 'string' && isValidHhMmTime(obj.officeStartTime)
      ? obj.officeStartTime.trim()
      : DEFAULT_OFFICE_HOURS_CONFIG.officeStartTime;
  const end =
    typeof obj.officeEndTime === 'string' &&
    isValidHhMmTime(obj.officeEndTime) &&
    obj.officeEndTime.trim() > start
      ? obj.officeEndTime.trim()
      : DEFAULT_OFFICE_HOURS_CONFIG.officeEndTime > start
        ? DEFAULT_OFFICE_HOURS_CONFIG.officeEndTime
        : '23:59';
  const timezone =
    typeof obj.timezone === 'string' && isValidIanaTimezone(obj.timezone)
      ? obj.timezone.trim()
      : DEFAULT_OFFICE_HOURS_CONFIG.timezone;

  return {
    officeStartTime: start,
    officeEndTime: end,
    timezone,
    enforceEarlyCheckInRestriction:
      typeof obj.enforceEarlyCheckInRestriction === 'boolean'
        ? obj.enforceEarlyCheckInRestriction
        : DEFAULT_OFFICE_HOURS_CONFIG.enforceEarlyCheckInRestriction,
    officeEndNotificationsEnabled:
      typeof obj.officeEndNotificationsEnabled === 'boolean'
        ? obj.officeEndNotificationsEnabled
        : DEFAULT_OFFICE_HOURS_CONFIG.officeEndNotificationsEnabled,
  };
}
