import {
  AttendanceStatus,
  DEFAULT_OFFICE_HOURS_CONFIG,
  PERMISSIONS,
  formatExactDuration,
  formatHhMmTo12Hour,
  formatTimeDisplayInTimezone,
  getTimeStringInTimezone,
} from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/AuthContext';
import { ApiError } from '@/lib/api-client';
import { timeApi } from '../time.api';

export function AttendancePage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canReadAll = hasPermission(PERMISSIONS.ATTENDANCE_READ_ALL);

  const [incompleteOnly, setIncompleteOnly] = React.useState(false);
  const [correctingId, setCorrectingId] = React.useState<string | null>(null);
  const [corrOut, setCorrOut] = React.useState('');
  const [corrReason, setCorrReason] = React.useState('');
  const [nowTick, setNowTick] = React.useState(() => Date.now());

  const todayQuery = useQuery({
    queryKey: ['attendance', 'today'],
    queryFn: () => timeApi.getTodayAttendance(),
  });

  const recordsQuery = useQuery({
    queryKey: ['attendance', 'records', { incompleteOnly }],
    queryFn: () => timeApi.listAttendanceRecords({ isIncomplete: incompleteOnly }),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['attendance'] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const checkIn = useMutation({ mutationFn: () => timeApi.checkIn(), onSuccess: refresh });
  const startBreak = useMutation({ mutationFn: () => timeApi.startBreak(), onSuccess: refresh });
  const endBreak = useMutation({ mutationFn: () => timeApi.endBreak(), onSuccess: refresh });
  const checkOut = useMutation({ mutationFn: () => timeApi.checkOut(), onSuccess: refresh });

  const correctionMutation = useMutation({
    mutationFn: () =>
      timeApi.requestAttendanceCorrection(correctingId!, {
        proposedCheckOutAt: new Date(corrOut).toISOString(),
        reason: corrReason,
      }),
    onSuccess: () => {
      setCorrectingId(null);
      setCorrOut('');
      setCorrReason('');
      refresh();
    },
  });

  const officeHours = todayQuery.data?.data.officeHours ?? DEFAULT_OFFICE_HOURS_CONFIG;
  const todayRec = todayQuery.data?.data.record;
  const openSess = todayRec?.sessions.find((s) => !s.effectiveCheckOutAt);
  const openBreak = openSess?.breakSessions.find((b) => !b.effectiveEndedAt);

  // Anchor clock skew once per /attendance/today response without polling every second.
  const serverSkewMs = React.useMemo(() => {
    const serverNowIso = todayQuery.data?.data.serverNow;
    if (!serverNowIso || !todayQuery.dataUpdatedAt) return 0;
    return Date.parse(serverNowIso) - todayQuery.dataUpdatedAt;
  }, [todayQuery.data?.data.serverNow, todayQuery.dataUpdatedAt]);

  React.useEffect(() => {
    if (!openSess) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [openSess]);

  const estimatedServerNowMs = nowTick + serverSkewMs;
  const liveElapsedSeconds = openSess
    ? Math.max(
        0,
        Math.floor((estimatedServerNowMs - Date.parse(openSess.effectiveCheckInAt)) / 1000),
      )
    : 0;
  const checkedInAtDisplay = openSess
    ? formatTimeDisplayInTimezone(new Date(openSess.effectiveCheckInAt), officeHours.timezone)
    : null;
  const currentLocalHhMm = getTimeStringInTimezone(
    new Date(estimatedServerNowMs),
    officeHours.timezone,
  );
  const isPastOfficeEnd =
    Boolean(openSess) &&
    officeHours.officeEndNotificationsEnabled &&
    currentLocalHhMm >= officeHours.officeEndTime;

  const err =
    checkIn.error ??
    startBreak.error ??
    endBreak.error ??
    checkOut.error ??
    correctionMutation.error;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Office Attendance</h1>
        <p className="text-sm text-muted-foreground">
          Office Hours: {formatHhMmTo12Hour(officeHours.officeStartTime)} –{' '}
          {formatHhMmTo12Hour(officeHours.officeEndTime)} ({officeHours.timezone})
          {officeHours.enforceEarlyCheckInRestriction
            ? ` • Early check-in restricted before ${formatHhMmTo12Hour(officeHours.officeStartTime)}`
            : ''}
        </p>
      </div>

      {err instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {err.message}
        </div>
      )}

      {isPastOfficeEnd && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          <span>
            Office hours ended at {formatHhMmTo12Hour(officeHours.officeEndTime)} (
            {officeHours.timezone}). Your session remains checked in until you check out manually.
          </span>
          {!openBreak && (
            <Button size="sm" onClick={() => checkOut.mutate()} disabled={checkOut.isPending}>
              Check Out Now
            </Button>
          )}
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>
              Today ({todayQuery.data?.data.attendanceDate ?? officeHours.timezone})
            </CardTitle>
            {openSess && checkedInAtDisplay && (
              <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
                <span className="font-mono text-lg font-bold text-foreground">
                  {formatExactDuration(liveElapsedSeconds)}
                </span>
                <span className="text-xs text-muted-foreground">
                  Checked in at {checkedInAtDisplay}
                </span>
              </div>
            )}
          </div>
          <Badge variant={todayRec?.status === AttendanceStatus.CHECKED_IN ? 'success' : 'outline'}>
            {todayRec?.status === AttendanceStatus.CHECKED_IN
              ? 'CHECKED IN'
              : (todayRec?.status ?? 'NOT CHECKED IN')}
          </Badge>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid grid-cols-3 gap-6 text-sm">
            <div>
              <div className="text-xs text-muted-foreground">Total Office</div>
              <div className="font-mono font-semibold">
                {formatExactDuration(todayRec?.totalOfficeSeconds ?? 0)}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Total Break</div>
              <div className="font-mono font-semibold">
                {formatExactDuration(todayRec?.totalBreakSeconds ?? 0)}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Net Office</div>
              <div className="font-mono font-semibold">
                {formatExactDuration(todayRec?.netOfficeSeconds ?? 0)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {!openSess && (
              <Button onClick={() => checkIn.mutate()} disabled={checkIn.isPending}>
                Check In
              </Button>
            )}
            {openSess && !openBreak && (
              <>
                <Button variant="outline" onClick={() => startBreak.mutate()}>
                  Start Break
                </Button>
                <Button onClick={() => checkOut.mutate()}>Check Out</Button>
              </>
            )}
            {openBreak && (
              <Button variant="secondary" onClick={() => endBreak.mutate()}>
                End Break
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {correctingId && (
        <Card className="border-primary/40">
          <CardHeader>
            <CardTitle>Request Attendance Correction</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                correctionMutation.mutate();
              }}
            >
              <Input
                type="datetime-local"
                className="w-56"
                required
                value={corrOut}
                onChange={(e) => setCorrOut(e.target.value)}
              />
              <Input
                className="flex-1"
                required
                placeholder="Mandatory reason for correction..."
                value={corrReason}
                onChange={(e) => setCorrReason(e.target.value)}
              />
              <Button type="submit" disabled={correctionMutation.isPending}>
                Submit to HR
              </Button>
              <Button type="button" variant="ghost" onClick={() => setCorrectingId(null)}>
                Cancel
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Attendance Records</CardTitle>
          {canReadAll && (
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={incompleteOnly}
                onChange={(e) => setIncompleteOnly(e.target.checked)}
              />
              Flagged Incomplete Only
            </label>
          )}
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  {canReadAll && <th className="py-2 pr-4">Employee</th>}
                  <th className="py-2 pr-4">Office / Break / Net</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {recordsQuery.data?.data.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 pr-4 font-mono text-xs">
                      {r.attendanceDate.slice(0, 10)}
                    </td>
                    {canReadAll && <td className="py-2.5 pr-4">{r.employee?.fullName ?? '—'}</td>}
                    <td className="py-2.5 pr-4 font-mono text-xs">
                      {formatExactDuration(r.totalOfficeSeconds)} /{' '}
                      {formatExactDuration(r.totalBreakSeconds)} /{' '}
                      <strong>{formatExactDuration(r.netOfficeSeconds)}</strong>
                    </td>
                    <td className="py-2.5 pr-4">
                      <Badge variant={r.isIncomplete ? 'destructive' : 'outline'}>{r.status}</Badge>
                    </td>
                    <td className="py-2.5 pr-4">
                      <Button size="sm" variant="ghost" onClick={() => setCorrectingId(r.id)}>
                        Request Correction
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
