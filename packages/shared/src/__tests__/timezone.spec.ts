import { describe, expect, it } from 'vitest';
import { formatExactDuration, getIstWeekRange, toIstDateString } from '../timezone';

describe('Asia/Kolkata timezone & duration helpers', () => {
  it('converts late-evening UTC instants into the next IST calendar date', () => {
    // 2026-12-14T19:00:00Z is 2026-12-15 00:30:00 IST
    const instant = new Date('2026-12-14T19:00:00.000Z');
    expect(toIstDateString(instant)).toBe('2026-12-15');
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
