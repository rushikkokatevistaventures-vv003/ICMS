import { EmploymentType, PERMISSIONS } from '@icms/shared';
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
import { ApiError } from '@/lib/api-client';
import { orgApi } from '../org.api';

export function EmployeesPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canCreate = hasPermission(PERMISSIONS.EMPLOYEES_CREATE);

  const [search, setSearch] = React.useState('');
  const [employmentType, setEmploymentType] = React.useState('');
  const [showCreate, setShowCreate] = React.useState(false);

  const [employeeCode, setEmployeeCode] = React.useState('');
  const [fullName, setFullName] = React.useState('');
  const [workEmail, setWorkEmail] = React.useState('');
  const [joiningDate, setJoiningDate] = React.useState('2026-12-14');
  const [newType, setNewType] = React.useState<EmploymentType>(EmploymentType.FULL_TIME);
  const [departmentId, setDepartmentId] = React.useState('');
  const [designationId, setDesignationId] = React.useState('');
  const [createNotice, setCreateNotice] = React.useState<string | null>(null);

  const trimmedWorkEmail = workEmail.trim();
  const linkPreviewQuery = useQuery({
    queryKey: ['employees', 'link-preview', trimmedWorkEmail.toLowerCase()],
    queryFn: () => orgApi.previewUserLink(trimmedWorkEmail),
    enabled: showCreate && canCreate && trimmedWorkEmail.includes('@'),
    staleTime: 10_000,
  });

  const employeesQuery = useQuery({
    queryKey: ['employees', { search, employmentType }],
    queryFn: () => orgApi.listEmployees({ search, employmentType }),
  });

  const departmentsQuery = useQuery({
    queryKey: ['departments'],
    queryFn: () => orgApi.listDepartments(),
  });

  const designationsQuery = useQuery({
    queryKey: ['designations'],
    queryFn: () => orgApi.listDesignations(),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      orgApi.createEmployee({
        employeeCode,
        fullName,
        workEmail,
        joiningDate,
        employmentType: newType,
        ...(departmentId ? { departmentId } : {}),
        ...(designationId ? { designationId } : {}),
      }),
    onSuccess: (res) => {
      const emp = res.data;
      if (emp.linkOutcome === 'LINKED') {
        setCreateNotice(
          `Created ${emp.employeeCode} (${emp.fullName}) and automatically linked matching User Account (${emp.workEmail}).`,
        );
      } else if (emp.linkOutcome === 'SKIPPED_ALREADY_LINKED') {
        setCreateNotice(
          `Created ${emp.employeeCode} (${emp.fullName}) without linking because the matching User Account is already linked to another employee.`,
        );
      } else if (emp.linkOutcome === 'SKIPPED_AMBIGUOUS') {
        setCreateNotice(
          `Created ${emp.employeeCode} (${emp.fullName}) without linking because multiple User Accounts matched ${emp.workEmail}.`,
        );
      } else {
        setCreateNotice(
          `Created ${emp.employeeCode} (${emp.fullName}) as unlinked until a User Account with ${emp.workEmail} is provisioned.`,
        );
      }
      setShowCreate(false);
      setEmployeeCode('');
      setFullName('');
      setWorkEmail('');
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
  });

  const employees = employeesQuery.data?.data ?? [];
  const preview = linkPreviewQuery.data?.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Employee Directory</h1>
          <p className="text-sm text-muted-foreground">
            Unified workforce directory across full-time employees, interns, and freelancers.
          </p>
        </div>
        {canCreate && (
          <Button onClick={() => setShowCreate((v) => !v)}>
            {showCreate ? 'Cancel' : '+ Add Employee'}
          </Button>
        )}
      </div>

      {showCreate && canCreate && (
        <Card>
          <CardHeader>
            <CardTitle>Create Employee Record</CardTitle>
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
                <Label htmlFor="emp-code">Employee ID</Label>
                <Input
                  id="emp-code"
                  required
                  placeholder="EMP-0005"
                  value={employeeCode}
                  onChange={(e) => setEmployeeCode(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="emp-name">Full Name</Label>
                <Input
                  id="emp-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="emp-email">Work Email</Label>
                <Input
                  id="emp-email"
                  type="email"
                  required
                  value={workEmail}
                  onChange={(e) => setWorkEmail(e.target.value)}
                />
                {preview && preview.status !== 'INVALID_EMAIL' && (
                  <p
                    className={
                      preview.status === 'WILL_LINK'
                        ? 'text-xs text-emerald-700'
                        : preview.status === 'NO_MATCH'
                          ? 'text-xs text-muted-foreground'
                          : 'text-xs font-medium text-amber-700'
                    }
                  >
                    {preview.message}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="emp-type">Employment Type</Label>
                <Select
                  id="emp-type"
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as EmploymentType)}
                >
                  <option value={EmploymentType.FULL_TIME}>FULL_TIME</option>
                  <option value={EmploymentType.INTERN}>INTERN</option>
                  <option value={EmploymentType.FREELANCER}>FREELANCER</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="emp-dept">Department</Label>
                <Select
                  id="emp-dept"
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {departmentsQuery.data?.data.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="emp-desig">Designation</Label>
                <Select
                  id="emp-desig"
                  value={designationId}
                  onChange={(e) => setDesignationId(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {designationsQuery.data?.data.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="emp-join">Joining Date</Label>
                <Input
                  id="emp-join"
                  type="date"
                  required
                  value={joiningDate}
                  onChange={(e) => setJoiningDate(e.target.value)}
                />
              </div>
              <div className="flex items-end md:col-span-2">
                <Button type="submit" disabled={createMutation.isPending}>
                  {createMutation.isPending ? 'Saving...' : 'Create Employee'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {createNotice && (
        <div className="rounded-md border bg-card px-4 py-2.5 text-sm text-foreground">
          {createNotice}
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Input
            className="max-w-xs"
            placeholder="Search name, ID, or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            className="max-w-[200px]"
            value={employmentType}
            onChange={(e) => setEmploymentType(e.target.value)}
          >
            <option value="">All Employment Types</option>
            <option value={EmploymentType.FULL_TIME}>FULL_TIME</option>
            <option value={EmploymentType.INTERN}>INTERN</option>
            <option value={EmploymentType.FREELANCER}>FREELANCER</option>
          </Select>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 pr-4">ID</th>
                  <th className="py-2.5 pr-4">Name</th>
                  <th className="py-2.5 pr-4">Department</th>
                  <th className="py-2.5 pr-4">Designation</th>
                  <th className="py-2.5 pr-4">Type</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 pr-4">User Account</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {employees.map((emp) => {
                  const isLinked = emp.hasLinkedUser ?? Boolean(emp.userId);
                  return (
                    <tr key={emp.id} className="hover:bg-muted/40">
                      <td className="py-2.5 pr-4 font-mono text-xs">{emp.employeeCode}</td>
                      <td className="py-2.5 pr-4">
                        <Link
                          to={`/organization/employees/${emp.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {emp.fullName}
                        </Link>
                        <div className="text-xs text-muted-foreground">{emp.workEmail}</div>
                      </td>
                      <td className="py-2.5 pr-4">{emp.department?.name ?? '—'}</td>
                      <td className="py-2.5 pr-4">{emp.designation?.title ?? '—'}</td>
                      <td className="py-2.5 pr-4">
                        <Badge variant="outline">{emp.employmentType}</Badge>
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge
                          variant={emp.employmentStatus === 'ACTIVE' ? 'success' : 'secondary'}
                        >
                          {emp.employmentStatus}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-4">
                        {isLinked ? (
                          <div>
                            <Badge variant="success">Linked</Badge>
                            {emp.linkedUserEmail && (
                              <div className="mt-0.5 text-xs text-muted-foreground">
                                {emp.linkedUserEmail}
                              </div>
                            )}
                          </div>
                        ) : (
                          <Badge variant="warning">Unlinked</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {employees.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-muted-foreground">
                      {employeesQuery.isLoading ? 'Loading directory...' : 'No employees found.'}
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
