export interface AttendanceDurationResult {
  totalOfficeSeconds: number;
  totalBreakSeconds: number;
  netOfficeSeconds: number;
}

/**
 * Computes exact office, break, and net office seconds from completed timestamps.
 * Never invents missing check-out timestamps or rounds recorded seconds.
 */
export function calculateAttendanceDurations(
  sessions: ReadonlyArray<{
    effectiveCheckInAt: Date;
    effectiveCheckOutAt: Date | null;
    breakSessions: ReadonlyArray<{
      effectiveStartedAt: Date;
      effectiveEndedAt: Date | null;
    }>;
  }>,
): AttendanceDurationResult {
  let totalOfficeSeconds = 0;
  let totalBreakSeconds = 0;

  for (const sess of sessions) {
    if (sess.effectiveCheckOutAt) {
      const diffSec = Math.floor(
        (sess.effectiveCheckOutAt.getTime() - sess.effectiveCheckInAt.getTime()) / 1000,
      );
      totalOfficeSeconds += Math.max(0, diffSec);
    }

    for (const brk of sess.breakSessions) {
      if (brk.effectiveEndedAt) {
        const brkSec = Math.floor(
          (brk.effectiveEndedAt.getTime() - brk.effectiveStartedAt.getTime()) / 1000,
        );
        totalBreakSeconds += Math.max(0, brkSec);
      }
    }
  }

  return {
    totalOfficeSeconds,
    totalBreakSeconds,
    netOfficeSeconds: Math.max(0, totalOfficeSeconds - totalBreakSeconds),
  };
}
