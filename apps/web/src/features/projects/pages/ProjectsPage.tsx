import { PERMISSIONS, ProjectStatus } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { crmApi } from '@/features/crm/crm.api';
import { orgApi } from '@/features/organization/org.api';
import { ApiError } from '@/lib/api-client';
import { projectsApi } from '../projects.api';

export function ProjectsPage() {
  const { user, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canCreate = hasPermission(PERMISSIONS.PROJECTS_CREATE);
  const canReadAll = hasPermission(PERMISSIONS.PROJECTS_READ_ALL);
  const canReadCrm = hasPermission(PERMISSIONS.CRM_READ);

  const [scope, setScope] = React.useState<'mine' | 'all'>(canReadAll ? 'all' : 'mine');
  const [statusFilter, setStatusFilter] = React.useState('');
  const [showCreate, setShowCreate] = React.useState(false);

  const [projectCode, setProjectCode] = React.useState('');
  const [name, setName] = React.useState('');
  const [clientId, setClientId] = React.useState('');
  const [projectManagerId, setProjectManagerId] = React.useState(user?.employeeId ?? '');
  const [estimatedHours, setEstimatedHours] = React.useState('');
  const [deadline, setDeadline] = React.useState('');

  const projectsQuery = useQuery({
    queryKey: ['projects', { scope, statusFilter }],
    queryFn: () =>
      projectsApi.listProjects({
        scope,
        ...(statusFilter ? { status: statusFilter } : {}),
      }),
  });

  const employeesQuery = useQuery({
    queryKey: ['employees', 'pm-select'],
    queryFn: () => orgApi.listEmployees({}),
    enabled: showCreate && canCreate,
  });

  const clientsQuery = useQuery({
    queryKey: ['crm', 'clients', 'project-select'],
    queryFn: () => crmApi.listClients(),
    enabled: showCreate && canCreate && canReadCrm,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      projectsApi.createProject({
        projectCode,
        name,
        projectManagerId,
        status: ProjectStatus.ACTIVE,
        ...(clientId ? { clientId } : {}),
        ...(estimatedHours ? { estimatedHours: Number(estimatedHours) } : {}),
        ...(deadline ? { deadline } : {}),
      }),
    onSuccess: () => {
      setShowCreate(false);
      setProjectCode('');
      setName('');
      setEstimatedHours('');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const projects = projectsQuery.data?.data ?? [];
  const isMissingLinkedEmployee = scope === 'mine' && Boolean(user) && !user?.employeeId;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
          <p className="text-sm text-muted-foreground">
            Delivery tracking, client linkage, team allocations, and estimated vs. actual hours.
          </p>
        </div>
        {canCreate && (
          <Button onClick={() => setShowCreate((v) => !v)}>
            {showCreate ? 'Cancel' : '+ New Project'}
          </Button>
        )}
      </div>

      {showCreate && canCreate && (
        <Card>
          <CardHeader>
            <CardTitle>Create Project</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4 md:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate();
              }}
            >
              {createMutation.error instanceof ApiError && (
                <div className="col-span-full rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  {createMutation.error.message}
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="prj-code">Project Code</Label>
                <Input
                  id="prj-code"
                  required
                  placeholder="PRJ-0001"
                  value={projectCode}
                  onChange={(e) => setProjectCode(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prj-name">Project Name</Label>
                <Input
                  id="prj-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prj-pm">Project Manager</Label>
                <Select
                  id="prj-pm"
                  required
                  value={projectManagerId}
                  onChange={(e) => setProjectManagerId(e.target.value)}
                >
                  <option value="">Select PM...</option>
                  {employeesQuery.data?.data.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeCode})
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prj-client">Client (Optional)</Label>
                <Select
                  id="prj-client"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                >
                  <option value="">Internal / No Client</option>
                  {clientsQuery.data?.data.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.clientCode})
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prj-est">Estimated Hours</Label>
                <Input
                  id="prj-est"
                  type="number"
                  min={0}
                  step="0.5"
                  value={estimatedHours}
                  onChange={(e) => setEstimatedHours(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prj-deadline">Deadline</Label>
                <Input
                  id="prj-deadline"
                  type="date"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                />
              </div>
              <div className="col-span-full">
                <Button type="submit" disabled={createMutation.isPending}>
                  {createMutation.isPending ? 'Creating...' : 'Create Project'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2">
          <div className="flex gap-1">
            {canReadAll && (
              <Button
                size="sm"
                variant={scope === 'all' ? 'default' : 'outline'}
                onClick={() => setScope('all')}
              >
                All Projects
              </Button>
            )}
            <Button
              size="sm"
              variant={scope === 'mine' ? 'default' : 'outline'}
              onClick={() => setScope('mine')}
            >
              My Projects
            </Button>
          </div>
          <Select
            className="w-44"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            {Object.values(ProjectStatus).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </CardHeader>
        <CardContent>
          {isMissingLinkedEmployee && (
            <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
              Your login account is not linked to an Employee record yet, so My Projects cannot
              match assigned projects. Contact an administrator to ensure your Employee record work
              email matches your login email.
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4">Code</th>
                  <th className="py-2 pr-4">Project</th>
                  <th className="py-2 pr-4">Client</th>
                  <th className="py-2 pr-4">PM</th>
                  <th className="py-2 pr-4">Hours (Est / Act)</th>
                  <th className="py-2 pr-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {projects.map((p) => (
                  <tr key={p.id} className="hover:bg-muted/40">
                    <td className="py-2.5 pr-4 font-mono text-xs">{p.projectCode}</td>
                    <td className="py-2.5 pr-4">
                      <Link
                        to={`/projects/${p.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {p.name}
                      </Link>
                    </td>
                    <td className="py-2.5 pr-4">{p.client?.name ?? 'Internal'}</td>
                    <td className="py-2.5 pr-4">{p.projectManager.fullName}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs">
                      {p.estimatedHours ?? '—'}h / {p.actualHours}h
                    </td>
                    <td className="py-2.5 pr-4">
                      <Badge variant={p.status === ProjectStatus.ACTIVE ? 'success' : 'secondary'}>
                        {p.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
                {projects.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-muted-foreground">
                      {projectsQuery.isLoading
                        ? 'Loading projects...'
                        : isMissingLinkedEmployee
                          ? 'No projects visible until your login account is linked to an Employee record.'
                          : 'No projects found.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
