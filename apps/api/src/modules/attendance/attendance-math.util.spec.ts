import { calculateAttendanceDurations } from './attendance-math.util';

describe('calculateAttendanceDurations', () => {
  it('calculates Total Office, Total Break (multiple breaks), and Net Office durations accurately', () => {
    const checkIn = new Date('2026-12-14T04:00:00.000Z'); // 09:30 IST
    const checkOut = new Date('2026-12-14T13:00:00.000Z'); // 18:30 IST (9h = 32400s)

    const result = calculateAttendanceDurations([
      {
        effectiveCheckInAt: checkIn,
        effectiveCheckOutAt: checkOut,
        breakSessions: [
          {
            effectiveStartedAt: new Date('2026-12-14T06:00:00.000Z'),
            effectiveEndedAt: new Date('2026-12-14T06:15:00.000Z'), // 15m = 900s
          },
          {
            effectiveStartedAt: new Date('2026-12-14T08:00:00.000Z'),
            effectiveEndedAt: new Date('2026-12-14T08:45:00.000Z'), // 45m = 2700s
          },
        ],
      },
    ]);

    expect(result.totalOfficeSeconds).toBe(32400);
    expect(result.totalBreakSeconds).toBe(3600);
    expect(result.netOfficeSeconds).toBe(28800); // 8h exact
  });

  it('does not invent office duration when check-out is missing', () => {
    const result = calculateAttendanceDurations([
      {
        effectiveCheckInAt: new Date('2026-12-14T04:00:00.000Z'),
        effectiveCheckOutAt: null,
        breakSessions: [
          {
            effectiveStartedAt: new Date('2026-12-14T06:00:00.000Z'),
            effectiveEndedAt: new Date('2026-12-14T06:10:00.000Z'),
          },
        ],
      },
    ]);

    expect(result.totalOfficeSeconds).toBe(0);
    expect(result.totalBreakSeconds).toBe(600);
    expect(result.netOfficeSeconds).toBe(0);
  });
});
