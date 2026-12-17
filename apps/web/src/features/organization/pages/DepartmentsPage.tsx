import { PERMISSIONS } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/AuthContext';
import { ApiError } from '@/lib/api-client';
import { Department, orgApi } from '../org.api';

export function DepartmentsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission(PERMISSIONS.ORG_MANAGE);
  const canDelete = hasPermission(PERMISSIONS.ORG_DELETE);

  const [deptCode, setDeptCode] = React.useState('');
  const [deptName, setDeptName] = React.useState('');
  const [desigTitle, setDesigTitle] = React.useState('');
  const [editingDept, setEditingDept] = React.useState<Department | null>(null);
  const [editDeptName, setEditDeptName] = React.useState('');
  const [deptError, setDeptError] = React.useState<string | null>(null);

  const departmentsQuery = useQuery({
    queryKey: ['departments'],
    queryFn: () => orgApi.listDepartments(),
  });
  const designationsQuery = useQuery({
    queryKey: ['designations'],
    queryFn: () => orgApi.listDesignations(),
  });

  const createDept = useMutation({
    mutationFn: () => {
      setDeptError(null);
      return orgApi.createDepartment({ code: deptCode, name: deptName });
    },
    onSuccess: () => {
      setDeptCode('');
      setDeptName('');
      void queryClient.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (err) =>
      setDeptError(err instanceof ApiError ? err.message : 'Unable to create department.'),
  });

  const updateDept = useMutation({
    mutationFn: (payload: { id: string; name?: string; isActive?: boolean }) => {
      setDeptError(null);
      return orgApi.updateDepartment(payload.id, {
        ...(payload.name !== undefined ? { name: payload.name } : {}),
        ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
      });
    },
    onSuccess: () => {
      setEditingDept(null);
      setEditDeptName('');
      void queryClient.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (err) =>
      setDeptError(err instanceof ApiError ? err.message : 'Unable to update department.'),
  });

  const deleteDept = useMutation({
    mutationFn: (id: string) => {
      setDeptError(null);
      return orgApi.deleteDepartment(id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (err) =>
      setDeptError(err instanceof ApiError ? err.message : 'Unable to delete department.'),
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
            {deptError && (
              <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {deptError}
              </div>
            )}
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
                <div key={d.id} className="space-y-2 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{d.code}</span>
                      <span className="font-medium">{d.name}</span>
                      <Badge variant={d.isActive ? 'success' : 'secondary'}>
                        {d.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline">{d._count?.employees ?? 0} members</Badge>
                      {canManage && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditingDept(d);
                              setEditDeptName(d.name);
                              setDeptError(null);
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={updateDept.isPending}
                            onClick={() => updateDept.mutate({ id: d.id, isActive: !d.isActive })}
                          >
                            {d.isActive ? 'Deactivate' : 'Activate'}
                          </Button>
                        </>
                      )}
                      {canDelete && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={deleteDept.isPending}
                          onClick={() => deleteDept.mutate(d.id)}
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                  </div>
                  {editingDept?.id === d.id && (
                    <form
                      className="flex gap-2 pt-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        updateDept.mutate({ id: d.id, name: editDeptName });
                      }}
                    >
                      <Input
                        required
                        className="flex-1"
                        aria-label={`Edit ${d.code} name`}
                        value={editDeptName}
                        onChange={(e) => setEditDeptName(e.target.value)}
                      />
                      <Button type="submit" size="sm" disabled={updateDept.isPending}>
                        Save
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditingDept(null)}
                      >
                        Cancel
                      </Button>
                    </form>
                  )}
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
