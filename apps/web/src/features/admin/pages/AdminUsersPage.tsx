import { MfaEnforcementMode, PERMISSIONS, RoleCode, UserStatus } from '@icms/shared';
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
import { adminApi } from '../admin.api';

export function AdminUsersPage() {
  const { hasPermission, refreshAuth } = useAuth();
  const canManageSettings = hasPermission(PERMISSIONS.SETTINGS_MANAGE);
  const queryClient = useQueryClient();
  const [email, setEmail] = React.useState('');
  const [temporaryPassword, setTemporaryPassword] = React.useState('');
  const [selectedRoleId, setSelectedRoleId] = React.useState('');
  const [accountNotice, setAccountNotice] = React.useState<string | null>(null);
  const [policyMode, setPolicyMode] = React.useState<MfaEnforcementMode>('OPTIONAL');
  const [mandatoryRoles, setMandatoryRoles] = React.useState<RoleCode[]>([]);

  const usersQuery = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => adminApi.listUsers(),
  });
  const rolesQuery = useQuery({
    queryKey: ['admin', 'roles'],
    queryFn: () => adminApi.listRoles(),
  });
  const auditQuery = useQuery({
    queryKey: ['admin', 'audit-logs'],
    queryFn: () => adminApi.listAuditLogs(),
  });
  const mfaPolicyQuery = useQuery({
    queryKey: ['admin', 'mfa-policy'],
    queryFn: () => adminApi.getMfaPolicy(),
    enabled: canManageSettings,
  });

  React.useEffect(() => {
    const policy = mfaPolicyQuery.data?.data;
    if (policy) {
      setPolicyMode(policy.mode);
      setMandatoryRoles(policy.mandatoryRoles);
    }
  }, [mfaPolicyQuery.data]);

  const updatePolicyMutation = useMutation({
    mutationFn: () => adminApi.updateMfaPolicy({ mode: policyMode, mandatoryRoles }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'mfa-policy'] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
      await refreshAuth();
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      adminApi.createUser({
        email,
        temporaryPassword,
        roleIds: selectedRoleId ? [selectedRoleId] : [],
      }),
    onSuccess: (res) => {
      const created = res.data;
      if (created.linkedEmployee) {
        setAccountNotice(
          `Provisioned ${created.email} and automatically linked to ${created.linkedEmployee.employeeCode} • ${created.linkedEmployee.fullName}.`,
        );
      } else {
        setAccountNotice(
          `Provisioned ${created.email} without a linked employee (no unlinked matching Employee record found).`,
        );
      }
      setEmail('');
      setTemporaryPassword('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: UserStatus }) =>
      adminApi.updateUserStatus(id, status),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }),
  });

  const resetMfaMutation = useMutation({
    mutationFn: (id: string) => adminApi.resetUserMfa(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Users, Roles & Audit</h1>
        <p className="text-sm text-muted-foreground">
          Admin-controlled local account provisioning, RBAC assignment, and security audit trail.
        </p>
      </div>

      {canManageSettings && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Company MFA Enforcement Policy</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                Environment: {mfaPolicyQuery.data?.data.nodeEnv ?? 'development'} • Source:{' '}
                {mfaPolicyQuery.data?.data.source ?? 'ENVIRONMENT_DEFAULT'}
              </p>
            </div>
            <Badge variant={policyMode === 'OPTIONAL' ? 'outline' : 'warning'}>{policyMode}</Badge>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                updatePolicyMutation.mutate();
              }}
            >
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="mfa-policy-mode">Enforcement Mode</Label>
                  <Select
                    id="mfa-policy-mode"
                    value={policyMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as MfaEnforcementMode;
                      setPolicyMode(nextMode);
                      if (nextMode === 'ROLE_BASED' && mandatoryRoles.length === 0) {
                        setMandatoryRoles([RoleCode.SUPER_ADMIN, RoleCode.HR_ADMIN]);
                      }
                    }}
                  >
                    <option value="OPTIONAL">Optional (users may still enable MFA)</option>
                    <option value="ROLE_BASED">Role-Based (enforce for selected roles)</option>
                    <option value="ALL_USERS">Mandatory for All Users</option>
                  </Select>
                </div>

                {policyMode === 'ROLE_BASED' && (
                  <div className="space-y-1.5">
                    <Label>Mandatory Roles</Label>
                    <div className="flex flex-wrap gap-3 pt-1 text-xs">
                      {Object.values(RoleCode).map((role) => {
                        const checked = mandatoryRoles.includes(role);
                        return (
                          <label key={role} className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setMandatoryRoles((prev) =>
                                  e.target.checked
                                    ? Array.from(new Set([...prev, role]))
                                    : prev.filter((r) => r !== role),
                                )
                              }
                            />
                            <span>{role}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3">
                <Button type="submit" size="sm" disabled={updatePolicyMutation.isPending}>
                  {updatePolicyMutation.isPending ? 'Saving...' : 'Save MFA Policy'}
                </Button>
                {updatePolicyMutation.isSuccess && (
                  <span className="text-xs text-emerald-700">Company MFA policy saved.</span>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Provision New Account</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4 md:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            {createMutation.error instanceof ApiError && (
              <div className="col-span-full rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                {createMutation.error.message}
              </div>
            )}
            {accountNotice && (
              <div className="col-span-full rounded border bg-muted/40 px-3 py-2 text-sm text-foreground">
                {accountNotice}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="admin-email">Email</Label>
              <Input
                id="admin-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="admin-temp-pass">Temporary Password (12+ chars)</Label>
              <Input
                id="admin-temp-pass"
                type="password"
                minLength={12}
                required
                value={temporaryPassword}
                onChange={(e) => setTemporaryPassword(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="admin-role">Initial Role</Label>
              <Select
                id="admin-role"
                required
                value={selectedRoleId}
                onChange={(e) => setSelectedRoleId(e.target.value)}
              >
                <option value="">Select role...</option>
                {rolesQuery.data?.data.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.code})
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex items-end">
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Creating...' : 'Create User'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>User Accounts</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4">Email</th>
                  <th className="py-2 pr-4">Linked Employee</th>
                  <th className="py-2 pr-4">Roles</th>
                  <th className="py-2 pr-4">MFA</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {usersQuery.data?.data.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-4">
                      <div className="font-medium">{u.email}</div>
                    </td>
                    <td className="py-2.5 pr-4">
                      {u.employee ? (
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="font-mono text-xs">
                            {u.employee.employeeCode}
                          </Badge>
                          <span className="text-sm">{u.employee.fullName}</span>
                        </div>
                      ) : (
                        <Badge variant="warning">No linked employee</Badge>
                      )}
                    </td>
                    <td className="py-2.5 pr-4">
                      <div className="flex flex-wrap gap-1">
                        {u.roles.map((r) => (
                          <Badge key={r.id} variant="outline">
                            {r.code}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 pr-4">
                      <Badge variant={u.mfaEnabled ? 'success' : 'warning'}>
                        {u.mfaEnabled ? 'Enabled' : 'Off'}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-4">
                      <Badge variant={u.status === UserStatus.ACTIVE ? 'success' : 'destructive'}>
                        {u.status}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-4">
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            toggleStatusMutation.mutate({
                              id: u.id,
                              status:
                                u.status === UserStatus.ACTIVE
                                  ? UserStatus.DISABLED
                                  : UserStatus.ACTIVE,
                            })
                          }
                        >
                          {u.status === UserStatus.ACTIVE ? 'Disable' : 'Activate'}
                        </Button>
                        {u.mfaEnabled && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={resetMfaMutation.isPending}
                            onClick={() => resetMfaMutation.mutate(u.id)}
                          >
                            Reset MFA
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent Security & System Audit Logs</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="divide-y text-xs">
            {auditQuery.data?.data.map((log) => (
              <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span className="font-mono font-semibold">{log.action}</span>{' '}
                  <span className="text-muted-foreground">
                    on {log.entityType} by {log.actorUser?.email ?? 'System'}
                  </span>
                </div>
                <span className="font-mono text-muted-foreground">
                  {new Date(log.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
