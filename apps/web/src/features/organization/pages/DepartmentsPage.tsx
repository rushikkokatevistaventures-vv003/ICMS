import { PERMISSIONS } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/AuthContext';
import { orgApi } from '../org.api';

export function DepartmentsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission(PERMISSIONS.ORG_MANAGE);

  const [deptCode, setDeptCode] = React.useState('');
  const [deptName, setDeptName] = React.useState('');
  const [desigTitle, setDesigTitle] = React.useState('');

  const departmentsQuery = useQuery({
    queryKey: ['departments'],
    queryFn: () => orgApi.listDepartments(),
  });
  const designationsQuery = useQuery({
    queryKey: ['designations'],
    queryFn: () => orgApi.listDesignations(),
  });

  const createDept = useMutation({
    mutationFn: () => orgApi.createDepartment({ code: deptCode, name: deptName }),
    onSuccess: () => {
      setDeptCode('');
      setDeptName('');
      void queryClient.invalidateQueries({ queryKey: ['departments'] });
    },
  });

  const createDesig = useMutation({
    mutationFn: () => orgApi.createDesignation({ title: desigTitle }),
    onSuccess: () => {
      setDesigTitle('');
      void queryClient.invalidateQueries({ queryKey: ['designations'] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Departments & Designations</h1>
        <p className="text-sm text-muted-foreground">Organizational structure and job titles.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Departments</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {canManage && (
              <form
                className="flex gap-2 border-b pb-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  createDept.mutate();
                }}
              >
                <Input
                  className="w-28"
                  required
                  placeholder="Code"
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value)}
                />
                <Input
                  className="flex-1"
                  required
                  placeholder="Department Name"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                />
                <Button type="submit" size="sm" disabled={createDept.isPending}>
                  Add
                </Button>
              </form>
            )}
            <div className="divide-y text-sm">
              {departmentsQuery.data?.data.map((d) => (
                <div key={d.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <span className="mr-2 font-mono text-xs text-muted-foreground">{d.code}</span>
                    <span className="font-medium">{d.name}</span>
                  </div>
                  <Badge variant="outline">{d._count?.employees ?? 0} members</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Designations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {canManage && (
              <form
                className="flex gap-2 border-b pb-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  createDesig.mutate();
                }}
              >
                <Input
                  className="flex-1"
                  required
                  placeholder="Designation Title"
                  value={desigTitle}
                  onChange={(e) => setDesigTitle(e.target.value)}
                />
                <Button type="submit" size="sm" disabled={createDesig.isPending}>
                  Add
                </Button>
              </form>
            )}
            <div className="divide-y text-sm">
              {designationsQuery.data?.data.map((d) => (
                <div key={d.id} className="flex items-center justify-between py-2.5">
                  <span className="font-medium">{d.title}</span>
                  <Badge variant={d.isActive ? 'success' : 'secondary'}>
                    {d.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
