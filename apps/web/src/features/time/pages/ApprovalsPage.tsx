import { formatExactDuration } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/lib/api-client';
import { timeApi } from '../time.api';

export function ApprovalsPage() {
  const queryClient = useQueryClient();
  const [rejectId, setRejectId] = React.useState<string | null>(null);
  const [rejectComment, setRejectComment] = React.useState('');

  const inboxQuery = useQuery({
    queryKey: ['approvals', 'inbox'],
    queryFn: () => timeApi.listApprovalInbox(),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['approvals'] });

  const approveMutation = useMutation({
    mutationFn: (id: string) => timeApi.approveRequest(id),
    onSuccess: refresh,
  });

  const rejectMutation = useMutation({
    mutationFn: () => timeApi.rejectRequest(rejectId!, rejectComment),
    onSuccess: () => {
      setRejectId(null);
      setRejectComment('');
      void refresh();
    },
  });

  const err = approveMutation.error ?? rejectMutation.error;
  const items = inboxQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Centralized Approvals Inbox</h1>
        <p className="text-sm text-muted-foreground">
          Review pending weekly timesheets, leave requests, and attendance/timesheet corrections.
        </p>
      </div>

      {err instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {err.message}
        </div>
      )}

      {rejectId && (
        <Card className="border-rose-300">
          <CardHeader>
            <CardTitle>Rejection Reason (Mandatory)</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                rejectMutation.mutate();
              }}
            >
              <Input
                required
                minLength={2}
                placeholder="Explain why this request is rejected..."
                value={rejectComment}
                onChange={(e) => setRejectComment(e.target.value)}
              />
              <Button type="submit" variant="destructive" disabled={rejectMutation.isPending}>
                Confirm Reject
              </Button>
              <Button type="button" variant="ghost" onClick={() => setRejectId(null)}>
                Cancel
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {items.map((item) => (
          <Card key={item.id}>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-5">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Badge variant="outline">{item.entityType}</Badge>
                  <span className="font-medium">
                    {item.requesterEmployee.fullName} ({item.requesterEmployee.employeeCode})
                  </span>
                </div>
                {item.timesheetSubmission && (
                  <p className="font-mono text-xs text-muted-foreground">
                    Week {item.timesheetSubmission.weekStartDate.slice(0, 10)} –{' '}
                    {item.timesheetSubmission.weekEndDate.slice(0, 10)} • Total:{' '}
                    {formatExactDuration(item.timesheetSubmission.totalSeconds)}
                  </p>
                )}
                {item.leaveRequest && (
                  <p className="text-xs text-muted-foreground">
                    {item.leaveRequest.leaveType.name}: {item.leaveRequest.startDate.slice(0, 10)}{' '}
                    to {item.leaveRequest.endDate.slice(0, 10)} ({item.leaveRequest.totalDays}d) —{' '}
                    {item.leaveRequest.reason}
                  </p>
                )}
                {item.correctionRequest && (
                  <p className="text-xs text-muted-foreground">
                    {item.correctionRequest.correctionType} — Reason:{' '}
                    {item.correctionRequest.reason}
                  </p>
                )}
              </div>

              <div className="flex gap-2">
                <Button size="sm" onClick={() => approveMutation.mutate(item.id)}>
                  Approve
                </Button>
                <Button size="sm" variant="outline" onClick={() => setRejectId(item.id)}>
                  Reject
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}

        {items.length === 0 && (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              {inboxQuery.isLoading ? 'Loading inbox...' : 'No pending approvals assigned to you.'}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
