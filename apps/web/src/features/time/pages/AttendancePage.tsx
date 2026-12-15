import { AttendanceStatus, PERMISSIONS, formatExactDuration } from '@icms/shared';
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

  const todayRec = todayQuery.data?.data.record;
  const openSess = todayRec?.sessions.find((s) => !s.effectiveCheckOutAt);
  const openBreak = openSess?.breakSessions.find((b) => !b.effectiveEndedAt);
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
          Manual check-in/out with break tracking. Missing check-outs are flagged for HR correction
          and never auto-invented.
        </p>
      </div>

      {err instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {err.message}
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Today ({todayQuery.data?.data.attendanceDate ?? 'IST'})</CardTitle>
          </div>
          <Badge variant={todayRec?.status === AttendanceStatus.CHECKED_IN ? 'success' : 'outline'}>
            {todayRec?.status ?? 'NOT CHECKED IN'}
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
