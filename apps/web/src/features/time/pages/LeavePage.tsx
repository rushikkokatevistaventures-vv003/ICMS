import { LeaveDurationType, PERMISSIONS } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { ApiError } from '@/lib/api-client';
import { timeApi } from '../time.api';

export function LeavePage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManageHolidays = hasPermission(PERMISSIONS.HR_MANAGE_HOLIDAYS);

  const [leaveTypeId, setLeaveTypeId] = React.useState('');
  const [startDate, setStartDate] = React.useState('2026-12-18');
  const [endDate, setEndDate] = React.useState('2026-12-18');
  const [durationType, setDurationType] = React.useState<LeaveDurationType>(
    LeaveDurationType.FULL_DAY,
  );
  const [reason, setReason] = React.useState('');

  const [holidayDate, setHolidayDate] = React.useState('');
  const [holidayName, setHolidayName] = React.useState('');

  const typesQuery = useQuery({
    queryKey: ['leave', 'types'],
    queryFn: () => timeApi.listLeaveTypes(),
  });
  const requestsQuery = useQuery({
    queryKey: ['leave', 'requests'],
    queryFn: () => timeApi.listLeaveRequests(),
  });
  const calendarQuery = useQuery({
    queryKey: ['leave', 'calendar'],
    queryFn: () => timeApi.getLeaveCalendar(),
  });
  const holidaysQuery = useQuery({
    queryKey: ['holidays'],
    queryFn: () => timeApi.listHolidays(),
  });

  const applyMutation = useMutation({
    mutationFn: () =>
      timeApi.createLeaveRequest({ leaveTypeId, startDate, endDate, durationType, reason }),
    onSuccess: () => {
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['leave'] });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => timeApi.cancelLeaveRequest(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['leave'] }),
  });

  const holidayMutation = useMutation({
    mutationFn: () => timeApi.createHoliday({ holidayDate, name: holidayName }),
    onSuccess: () => {
      setHolidayDate('');
      setHolidayName('');
      void queryClient.invalidateQueries({ queryKey: ['holidays'] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Leave & Holidays</h1>
        <p className="text-sm text-muted-foreground">
          Apply for full-day or half-day leave, view approved leave calendar, and manage holidays.
        </p>
      </div>

      {applyMutation.error instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {applyMutation.error.message}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Apply for Leave</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 md:grid-cols-5"
            onSubmit={(e) => {
              e.preventDefault();
              applyMutation.mutate();
            }}
          >
            <div className="space-y-1">
              <Label>Category</Label>
              <Select required value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
                <option value="">Select type...</option>
                {typesQuery.data?.data.map((lt) => (
                  <option key={lt.id} value={lt.id}>
                    {lt.name} ({lt.code})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Duration</Label>
              <Select
                value={durationType}
                onChange={(e) => setDurationType(e.target.value as LeaveDurationType)}
              >
                <option value={LeaveDurationType.FULL_DAY}>FULL_DAY</option>
                <option value={LeaveDurationType.HALF_DAY_FIRST}>HALF_DAY_FIRST</option>
                <option value={LeaveDurationType.HALF_DAY_SECOND}>HALF_DAY_SECOND</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Start Date</Label>
              <Input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>End Date</Label>
              <Input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
            <div className="space-y-1 md:col-span-4">
              <Label>Reason</Label>
              <Input
                required
                placeholder="Reason for leave..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={applyMutation.isPending}>
                Submit Leave
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Leave Applications</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y text-sm">
              {requestsQuery.data?.data.map((lr) => (
                <div key={lr.id} className="flex items-center justify-between gap-2 py-2.5">
                  <div>
                    <div className="font-medium">
                      {lr.employee ? `${lr.employee.fullName} — ` : ''}
                      {lr.leaveType.code} ({lr.totalDays}d)
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {lr.startDate.slice(0, 10)} to {lr.endDate.slice(0, 10)}
                    </div>
                    {lr.rejectionComment && (
                      <div className="text-xs text-rose-600">Rejected: {lr.rejectionComment}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={lr.status === 'APPROVED' ? 'success' : 'outline'}>
                      {lr.status}
                    </Badge>
                    {(lr.status === 'PENDING' || lr.status === 'APPROVED') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => cancelMutation.mutate(lr.id)}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Team Leave Calendar (Approved)</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="divide-y text-sm">
                {calendarQuery.data?.data.map((item) => (
                  <div key={item.id} className="flex justify-between py-2">
                    <span className="font-medium">{item.employee.fullName}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {item.startDate.slice(0, 10)} ({item.totalDays}d)
                    </span>
                  </div>
                ))}
                {(calendarQuery.data?.data.length ?? 0) === 0 && (
                  <p className="py-4 text-xs text-muted-foreground">No upcoming approved leaves.</p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Company Holidays</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {canManageHolidays && (
                <form
                  className="flex gap-2 border-b pb-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    holidayMutation.mutate();
                  }}
                >
                  <Input
                    type="date"
                    className="w-40"
                    required
                    value={holidayDate}
                    onChange={(e) => setHolidayDate(e.target.value)}
                  />
                  <Input
                    required
                    placeholder="Holiday Name"
                    value={holidayName}
                    onChange={(e) => setHolidayName(e.target.value)}
                  />
                  <Button type="submit" size="sm">
                    Add
                  </Button>
                </form>
              )}
              <div className="divide-y text-sm">
                {holidaysQuery.data?.data.map((h) => (
                  <div key={h.id} className="flex justify-between py-2">
                    <span>{h.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {h.holidayDate.slice(0, 10)}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
