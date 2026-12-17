import {
  DEFAULT_OFFICE_HOURS_CONFIG,
  MfaEnforcementMode,
  OfficeHoursConfig,
  PERMISSIONS,
  RoleCode,
  UserStatus,
  parseOfficeHoursConfig,
} from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { timeApi } from '@/features/time/time.api';
import { ApiError } from '@/lib/api-client';
import { AdminUserItem, adminApi } from '../admin.api';

export function AdminUsersPage() {
  const { user: currentUser, hasPermission, refreshAuth } = useAuth();
  const isSuperAdminActor = Boolean(currentUser?.roles.includes(RoleCode.SUPER_ADMIN));
  const canManageSettings = hasPermission(PERMISSIONS.SETTINGS_MANAGE);
  const canManageOfficeHours = hasPermission(PERMISSIONS.OFFICE_HOURS_MANAGE);
  const canCreateUsers = hasPermission(PERMISSIONS.USERS_CREATE);
  const canManageUsers = hasPermission(PERMISSIONS.USERS_MANAGE);
  const canAssignRoles = hasPermission(PERMISSIONS.ROLES_ASSIGN);
  const canReadAudit = hasPermission(PERMISSIONS.AUDIT_READ);
  const queryClient = useQueryClient();

  const [email, setEmail] = React.useState('');
  const [temporaryPassword, setTemporaryPassword] = React.useState('');
  const [selectedRoleId, setSelectedRoleId] = React.useState('');
  const [accountNotice, setAccountNotice] = React.useState<string | null>(null);
  const [userActionError, setUserActionError] = React.useState<string | null>(null);
  const [editingUser, setEditingUser] = React.useState<AdminUserItem | null>(null);
  const [editEmail, setEditEmail] = React.useState('');
  const [editRoleIds, setEditRoleIds] = React.useState<string[]>([]);

  const [policyMode, setPolicyMode] = React.useState<MfaEnforcementMode>('OPTIONAL');
  const [mandatoryRoles, setMandatoryRoles] = React.useState<RoleCode[]>([]);
  const [officeHoursForm, setOfficeHoursForm] = React.useState<OfficeHoursConfig>(
    DEFAULT_OFFICE_HOURS_CONFIG,
  );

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
    enabled: canReadAudit,
  });
  const mfaPolicyQuery = useQuery({
    queryKey: ['admin', 'mfa-policy'],
    queryFn: () => adminApi.getMfaPolicy(),
    enabled: canManageSettings,
  });
  const officeHoursQuery = useQuery({
    queryKey: ['attendance', 'office-hours'],
    queryFn: () => timeApi.getOfficeHours(),
    enabled: canManageOfficeHours,
  });

  React.useEffect(() => {
    const policy = mfaPolicyQuery.data?.data;
    if (policy && 'mode' in policy) {
      setPolicyMode(policy.mode);
      setMandatoryRoles(policy.mandatoryRoles);
    }
  }, [mfaPolicyQuery.data]);

  React.useEffect(() => {
    if (officeHoursQuery.data?.data) {
      setOfficeHoursForm(parseOfficeHoursConfig(officeHoursQuery.data.data));
    }
  }, [officeHoursQuery.data]);

  const updatePolicyMutation = useMutation({
    mutationFn: () => adminApi.updateMfaPolicy({ mode: policyMode, mandatoryRoles }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'mfa-policy'] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
      await refreshAuth();
    },
  });

  const updateOfficeHoursMutation = useMutation({
    mutationFn: () => timeApi.updateOfficeHours(officeHoursForm),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['attendance', 'office-hours'] });
      await queryClient.invalidateQueries({ queryKey: ['attendance', 'today'] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const createMutation = useMutation({
    mutationFn: () => {
      setUserActionError(null);
      return adminApi.createUser({
        email,
        temporaryPassword,
        roleIds: selectedRoleId ? [selectedRoleId] : [],
      });
    },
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

  const saveUserEditMutation = useMutation({
    mutationFn: async () => {
      if (!editingUser) return;
      setUserActionError(null);
      if (editEmail.trim().toLowerCase() !== editingUser.email.toLowerCase()) {
        await adminApi.updateUser(editingUser.id, { email: editEmail.trim() });
      }
      if (canAssignRoles) {
        if (editRoleIds.length === 0) {
          throw new Error('Select at least one role for this user account.');
        }
        const currentIds = editingUser.roles.map((r) => r.id).sort();
        const nextIds = [...editRoleIds].sort();
        const rolesChanged =
          currentIds.length !== nextIds.length || currentIds.some((id, idx) => id !== nextIds[idx]);
        if (rolesChanged) {
          await adminApi.updateUserRoles(editingUser.id, editRoleIds);
        }
      }
    },
    onSuccess: () => {
      setEditingUser(null);
      setEditRoleIds([]);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
    onError: (err) =>
      setUserActionError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to update user account.',
      ),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: UserStatus }) => {
      setUserActionError(null);
      return adminApi.updateUserStatus(id, status);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
    onError: (err) =>
      setUserActionError(err instanceof ApiError ? err.message : 'Unable to update user status.'),
  });

  const deleteUserMutation = useMutation({
    mutationFn: (id: string) => {
      setUserActionError(null);
      return adminApi.deleteUser(id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
    onError: (err) =>
      setUserActionError(err instanceof ApiError ? err.message : 'Unable to delete user account.'),
  });

  const resetMfaMutation = useMutation({
    mutationFn: (id: string) => {
      setUserActionError(null);
      return adminApi.resetUserMfa(id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
    onError: (err) =>
      setUserActionError(err instanceof ApiError ? err.message : 'Unable to reset user MFA.'),
  });

  const assignableRoles = (rolesQuery.data?.data ?? []).filter(
    (r) => isSuperAdminActor || r.code !== RoleCode.SUPER_ADMIN,
  );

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

      {canManageOfficeHours && (
        <Card>
          <CardHeader>
            <CardTitle>Company Office Hours & Attendance Rules</CardTitle>
            <p className="text-xs text-muted-foreground">
              Configure standard office timings, company timezone, early check-in guard, and
              end-of-day reminder alerts. Employees always check out manually.
            </p>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                updateOfficeHoursMutation.mutate();
              }}
            >
              {updateOfficeHoursMutation.error instanceof ApiError && (
                <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  {updateOfficeHoursMutation.error.message}
                </div>
              )}
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="office-start">Office Start Time</Label>
                  <Input
                    id="office-start"
                    type="time"
                    required
                    value={officeHoursForm.officeStartTime}
                    onChange={(e) =>
                      setOfficeHoursForm((prev) => ({ ...prev, officeStartTime: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="office-end">Office End Time</Label>
                  <Input
                    id="office-end"
                    type="time"
                    required
                    value={officeHoursForm.officeEndTime}
                    onChange={(e) =>
                      setOfficeHoursForm((prev) => ({ ...prev, officeEndTime: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="office-timezone">Company Timezone</Label>
                  <Input
                    id="office-timezone"
                    required
                    placeholder="Asia/Kolkata"
                    value={officeHoursForm.timezone}
                    onChange={(e) =>
                      setOfficeHoursForm((prev) => ({ ...prev, timezone: e.target.value }))
                    }
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-6 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={officeHoursForm.enforceEarlyCheckInRestriction}
                    onChange={(e) =>
                      setOfficeHoursForm((prev) => ({
                        ...prev,
                        enforceEarlyCheckInRestriction: e.target.checked,
                      }))
                    }
                  />
                  <span>Restrict check-in before Office Start Time</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={officeHoursForm.officeEndNotificationsEnabled}
                    onChange={(e) =>
                      setOfficeHoursForm((prev) => ({
                        ...prev,
                        officeEndNotificationsEnabled: e.target.checked,
                      }))
                    }
                  />
                  <span>Send office-end check-out reminder notifications</span>
                </label>
              </div>
              <div className="flex items-center gap-3">
                <Button type="submit" size="sm" disabled={updateOfficeHoursMutation.isPending}>
                  {updateOfficeHoursMutation.isPending ? 'Saving...' : 'Save Office Hours'}
                </Button>
                {updateOfficeHoursMutation.isSuccess && (
                  <span className="text-xs text-emerald-700">Office hours saved.</span>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {canCreateUsers && (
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
                  {assignableRoles.map((r) => (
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
      )}

      <Card>
        <CardHeader>
          <CardTitle>User Accounts</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {userActionError && (
            <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {userActionError}
            </div>
          )}
          {editingUser && (
            <form
              className="grid gap-3 rounded-md border bg-muted/30 p-3 md:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                saveUserEditMutation.mutate();
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="edit-user-email">Update Email ({editingUser.email})</Label>
                <Input
                  id="edit-user-email"
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                />
              </div>
              {canAssignRoles && (
                <fieldset className="space-y-1.5">
                  <legend className="text-sm font-medium leading-none">
                    Assigned Roles (select one or more)
                  </legend>
                  <div className="grid max-h-40 gap-1.5 overflow-y-auto rounded-md border bg-background p-2 sm:grid-cols-2">
                    {assignableRoles.map((r) => {
                      const checked = editRoleIds.includes(r.id);
                      return (
                        <label
                          key={r.id}
                          className="flex cursor-pointer items-center gap-2 text-xs font-medium"
                        >
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-primary"
                            checked={checked}
                            onChange={(e) => {
                              setEditRoleIds((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, r.id]))
                                  : prev.filter((id) => id !== r.id),
                              );
                            }}
                          />
                          <span>
                            {r.name} ({r.code})
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}
              <div className="flex items-end gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    saveUserEditMutation.isPending || (canAssignRoles && editRoleIds.length === 0)
                  }
                >
                  Save Changes
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setEditingUser(null);
                    setEditRoleIds([]);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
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
                {usersQuery.data?.data.map((u) => {
                  const targetIsSuperAdmin = u.roles.some((r) => r.code === RoleCode.SUPER_ADMIN);
                  const protectedFromHr = targetIsSuperAdmin && !isSuperAdminActor;
                  return (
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
                        {protectedFromHr ? (
                          <Badge variant="outline">Protected (Super Admin)</Badge>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {canManageUsers && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setEditingUser(u);
                                  setEditEmail(u.email);
                                  setEditRoleIds(u.roles.map((r) => r.id));
                                  setUserActionError(null);
                                }}
                              >
                                Edit
                              </Button>
                            )}
                            {canManageUsers && u.id !== currentUser?.userId && (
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
                            )}
                            {canManageSettings && u.mfaEnabled && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={resetMfaMutation.isPending}
                                onClick={() => resetMfaMutation.mutate(u.id)}
                              >
                                Reset MFA
                              </Button>
                            )}
                            {canManageUsers &&
                              u.id !== currentUser?.userId &&
                              !targetIsSuperAdmin && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={deleteUserMutation.isPending}
                                  onClick={() => deleteUserMutation.mutate(u.id)}
                                >
                                  Delete
                                </Button>
                              )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {canReadAudit && (
        <Card>
          <CardHeader>
            <CardTitle>Recent Security & System Audit Logs</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y text-xs">
              {auditQuery.data?.data.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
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
      )}
    </div>
  );
}
