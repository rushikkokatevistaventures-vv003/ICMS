import { describe, expect, it } from 'vitest';
import { DEFAULT_OFFICE_HOURS_CONFIG, parseOfficeHoursConfig } from '../office-hours';
import {
  formatExactDuration,
  formatHhMmTo12Hour,
  getIstWeekRange,
  getTimeStringInTimezone,
  isValidIanaTimezone,
  toDateStringInTimezone,
  toIstDateString,
} from '../timezone';

describe('Asia/Kolkata timezone, office-hours & duration helpers', () => {
  it('converts late-evening UTC instants into the next IST calendar date', () => {
    // 2026-12-14T19:00:00Z is 2026-12-15 00:30:00 IST
    const instant = new Date('2026-12-14T19:00:00.000Z');
    expect(toIstDateString(instant)).toBe('2026-12-15');
    expect(toDateStringInTimezone(instant, 'Asia/Kolkata')).toBe('2026-12-15');
    expect(getTimeStringInTimezone(instant, 'Asia/Kolkata')).toBe('00:30');
    expect(getTimeStringInTimezone(instant, 'UTC')).toBe('19:00');
  });

  it('validates IANA timezones and parses office hours safely', () => {
    expect(isValidIanaTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidIanaTimezone('America/New_York')).toBe(true);
    expect(isValidIanaTimezone('Not/A_Zone')).toBe(false);
    expect(formatHhMmTo12Hour('10:00')).toBe('10:00 AM');
    expect(formatHhMmTo12Hour('19:00')).toBe('7:00 PM');

    expect(parseOfficeHoursConfig(null)).toEqual(DEFAULT_OFFICE_HOURS_CONFIG);
    expect(
      parseOfficeHoursConfig({
        officeStartTime: '09:30',
        officeEndTime: '18:30',
        timezone: 'Asia/Kolkata',
        enforceEarlyCheckInRestriction: true,
        officeEndNotificationsEnabled: false,
      }),
    ).toEqual({
      officeStartTime: '09:30',
      officeEndTime: '18:30',
      timezone: 'Asia/Kolkata',
      enforceEarlyCheckInRestriction: true,
      officeEndNotificationsEnabled: false,
    });
  });

  it('computes Monday-Sunday IST week range accurately across Sunday midnight UTC', () => {
    // 2026-12-20T18:30:00Z is Monday 2026-12-21 00:00:00 IST
    const mondayStartIst = new Date('2026-12-20T18:30:00.000Z');
    expect(getIstWeekRange(mondayStartIst)).toEqual({
      weekStartDate: '2026-12-21',
      weekEndDate: '2026-12-27',
    });

    // One minute earlier: Sunday 2026-12-20 23:59:00 IST
    const sundayEndIst = new Date('2026-12-20T18:29:00.000Z');
    expect(getIstWeekRange(sundayEndIst)).toEqual({
      weekStartDate: '2026-12-14',
      weekEndDate: '2026-12-20',
    });
  });

  it('formats exact duration seconds without rounding', () => {
    expect(formatExactDuration(0)).toBe('00:00:00');
    expect(formatExactDuration(3661)).toBe('01:01:01');
    expect(formatExactDuration(90059)).toBe('25:00:59');
  });
});
