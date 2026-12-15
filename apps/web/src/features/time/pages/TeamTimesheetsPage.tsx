import { formatExactDuration } from '@icms/shared';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { timeApi } from '../time.api';

export function TeamTimesheetsPage() {
  const teamQuery = useQuery({
    queryKey: ['timesheets', 'team'],
    queryFn: () => timeApi.listTeamSubmissions(),
  });

  const rows = teamQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Team Timesheets</h1>
        <p className="text-sm text-muted-foreground">
          Weekly timesheet submission status across your projects and organization.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Submitted Weeks</CardTitle>
        </CardHeader>
        <CardContent>
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-muted-foreground">
              <tr>
                <th className="py-2 pr-4">Employee</th>
                <th className="py-2 pr-4">Week (IST)</th>
                <th className="py-2 pr-4">Exact Total</th>
                <th className="py-2 pr-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-2.5 pr-4">
                    {r.employee.fullName} ({r.employee.employeeCode})
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-xs">
                    {r.weekStartDate.slice(0, 10)} – {r.weekEndDate.slice(0, 10)}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-xs">
                    {formatExactDuration(r.totalSeconds)}
                  </td>
                  <td className="py-2.5 pr-4">
                    <Badge variant={r.status === 'LOCKED' ? 'success' : 'outline'}>
                      {r.status}
                    </Badge>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-muted-foreground">
                    No team timesheet submissions found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
