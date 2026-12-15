import { useQuery } from '@tanstack/react-query';
import { APP_TIMEZONE, formatExactDuration, getIstWeekRange } from '@icms/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiFetch } from '@/lib/api-client';

interface HealthPayload {
  status: 'ok' | 'degraded';
  service: string;
  timezone: string;
  istDate: string;
  database: 'up' | 'down';
  uptimeSeconds: number;
}

export function FoundationStatusPage() {
  const weekRange = getIstWeekRange(new Date());

  const healthQuery = useQuery({
    queryKey: ['system', 'health'],
    queryFn: () => apiFetch<HealthPayload>('/health'),
  });

  const health = healthQuery.data?.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">System Foundation</h1>
          <p className="text-sm text-muted-foreground">
            Phase 1 platform shell, shared domain contracts, and API connectivity status.
          </p>
        </div>
        <Badge variant={health?.status === 'ok' ? 'success' : 'warning'}>
          {healthQuery.isLoading
            ? 'Checking API...'
            : healthQuery.isError
              ? 'API Offline'
              : `API ${health?.status?.toUpperCase()}`}
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Backend Health</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Service</span>
              <span className="font-mono">{health?.service ?? 'icms-api'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Database</span>
              <span className="font-mono">{health?.database ?? 'pending'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Uptime</span>
              <span className="font-mono">
                {health ? formatExactDuration(health.uptimeSeconds) : '--:--:--'}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Business Timezone</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Zone</span>
              <span className="font-mono">{APP_TIMEZONE}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Current Week</span>
              <span className="font-mono">
                {weekRange.weekStartDate} to {weekRange.weekEndDate}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Stage 2 Phase 1</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Authentication, Organization, CRM, Projects, Tasks, Timesheets, Attendance, Leave,
            Reports, and Finance modules will be activated sequentially in Phases 2–7.
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
