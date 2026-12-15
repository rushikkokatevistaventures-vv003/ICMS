import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '../AuthContext';
import { authApi } from '../auth.api';

export function SecuritySettingsPage() {
  const { user, refreshAuth } = useAuth();
  const queryClient = useQueryClient();

  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [mfaSetup, setMfaSetup] = React.useState<{
    qrCodeDataUrl: string;
    manualKey: string;
  } | null>(null);
  const [mfaCode, setMfaCode] = React.useState('');
  const [qrUnavailable, setQrUnavailable] = React.useState(false);
  const [disablePassword, setDisablePassword] = React.useState('');
  const [disableCode, setDisableCode] = React.useState('');
  const [recoveryCodes, setRecoveryCodes] = React.useState<string[] | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: () => authApi.listSessions(),
  });

  const changePasswordMutation = useMutation({
    mutationFn: () => authApi.changePassword({ currentPassword, newPassword }),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setStatusMessage('Password changed. Other active sessions have been revoked.');
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
  });

  const setupMfaMutation = useMutation({
    mutationFn: () => authApi.setupMfa(),
    onSuccess: (res) => {
      setQrUnavailable(false);
      setMfaSetup(res.data);
    },
  });

  const enableMfaMutation = useMutation({
    mutationFn: () => authApi.enableMfa(mfaCode.replace(/\s+/g, '')),
    onSuccess: async (res) => {
      setRecoveryCodes(res.data.recoveryCodes);
      setMfaSetup(null);
      setMfaCode('');
      setStatusMessage('TOTP MFA enabled. Store your recovery codes safely.');
      await refreshAuth();
    },
  });

  const disableMfaMutation = useMutation({
    mutationFn: () =>
      authApi.disableMfa({
        currentPassword: disablePassword,
        code: disableCode.replace(/\s+/g, ''),
      }),
    onSuccess: async () => {
      setDisablePassword('');
      setDisableCode('');
      setRecoveryCodes(null);
      setStatusMessage('Two-factor authentication has been disabled.');
      await refreshAuth();
    },
  });

  const revokeSessionMutation = useMutation({
    mutationFn: (id: string) => authApi.revokeSession(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] }),
  });

  const err =
    changePasswordMutation.error ??
    setupMfaMutation.error ??
    enableMfaMutation.error ??
    disableMfaMutation.error;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Account Security & Sessions</h1>
        <p className="text-sm text-muted-foreground">
          Manage your password, TOTP two-factor authentication, and active sessions.
        </p>
      </div>

      {statusMessage && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-700">
          {statusMessage}
        </div>
      )}
      {err instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {err.message}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Change Password</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                changePasswordMutation.mutate();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="curr-pass">Current Password</Label>
                <Input
                  id="curr-pass"
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="next-pass">New Password (12+ chars)</Label>
                <Input
                  id="next-pass"
                  type="password"
                  minLength={12}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={changePasswordMutation.isPending}>
                {changePasswordMutation.isPending ? 'Updating...' : 'Update Password'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Two-Factor Authentication (TOTP)</CardTitle>
            <Badge variant={user?.mfaEnabled ? 'success' : 'warning'}>
              {user?.mfaEnabled ? 'Enabled' : 'Not Enrolled'}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            {recoveryCodes && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-amber-700">
                  Save these recovery codes now (shown once):
                </p>
                <div className="grid grid-cols-2 gap-1 rounded border bg-muted p-2 font-mono text-xs">
                  {recoveryCodes.map((rc) => (
                    <span key={rc}>{rc}</span>
                  ))}
                </div>
              </div>
            )}

            {user?.mfaEnabled ? (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  TOTP MFA is active on your account.
                  {user.mfaRequiredByRole
                    ? ' (Mandatory under active company MFA policy.)'
                    : ' (Optional security feature.)'}
                </p>
                {!user.mfaRequiredByRole && (
                  <form
                    className="space-y-3 border-t pt-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      disableMfaMutation.mutate();
                    }}
                  >
                    <p className="text-xs font-medium text-muted-foreground">
                      Disable Optional MFA
                    </p>
                    <Input
                      type="password"
                      placeholder="Current password"
                      required
                      value={disablePassword}
                      onChange={(e) => setDisablePassword(e.target.value)}
                    />
                    <Input
                      inputMode="numeric"
                      maxLength={12}
                      placeholder="Current 6-digit authenticator code"
                      required
                      value={disableCode}
                      onChange={(e) => setDisableCode(e.target.value)}
                    />
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      disabled={disableMfaMutation.isPending}
                    >
                      {disableMfaMutation.isPending ? 'Disabling...' : 'Disable MFA'}
                    </Button>
                  </form>
                )}
              </div>
            ) : mfaSetup ? (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  enableMfaMutation.mutate();
                }}
              >
                {qrUnavailable ? (
                  <p role="alert" className="text-sm text-amber-700">
                    The QR code could not be displayed. Enter the setup key below in your
                    authenticator app, or generate a fresh setup.
                  </p>
                ) : (
                  <img
                    src={mfaSetup.qrCodeDataUrl}
                    alt="Authenticator app setup QR code"
                    className="h-36 w-36 border bg-white p-1"
                    onError={() => setQrUnavailable(true)}
                  />
                )}
                <p className="text-xs text-muted-foreground">Manual setup key</p>
                <code className="block break-all text-xs text-muted-foreground">
                  {mfaSetup.manualKey}
                </code>
                <Input
                  placeholder="Enter 6-digit code"
                  maxLength={12}
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                />
                <Button type="submit" disabled={enableMfaMutation.isPending}>
                  Verify & Activate
                </Button>
              </form>
            ) : (
              <Button
                onClick={() => {
                  setQrUnavailable(false);
                  setupMfaMutation.mutate();
                }}
                disabled={setupMfaMutation.isPending}
              >
                Enable Authenticator App MFA
              </Button>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Active Sessions</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="divide-y text-sm">
            {sessionsQuery.data?.data.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <div className="flex items-center gap-2 font-medium">
                    <span>{s.userAgent?.slice(0, 60) ?? 'Browser Session'}</span>
                    {s.isCurrent && <Badge variant="success">Current</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    IP: {s.ipAddress ?? '—'} • Last Active:{' '}
                    {new Date(s.lastActiveAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </div>
                </div>
                {!s.isCurrent && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => revokeSessionMutation.mutate(s.id)}
                  >
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
