import { SessionAuthState } from '@icms/shared';
import { useMutation } from '@tanstack/react-query';
import * as React from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '../AuthContext';
import { authApi } from '../auth.api';

export function MfaChallengePage() {
  const { user, refreshAuth } = useAuth();
  const navigate = useNavigate();
  const [code, setCode] = React.useState('');
  const [recoveryCode, setRecoveryCode] = React.useState('');
  const [useRecovery, setUseRecovery] = React.useState(false);
  const [setupPayload, setSetupPayload] = React.useState<{
    qrCodeDataUrl: string;
    manualKey: string;
  } | null>(null);
  const [issuedRecoveryCodes, setIssuedRecoveryCodes] = React.useState<string[] | null>(null);
  const [qrUnavailable, setQrUnavailable] = React.useState(false);

  const setupMutation = useMutation({
    mutationFn: () => authApi.setupMfa(),
    onSuccess: (res) => {
      setQrUnavailable(false);
      setSetupPayload({
        qrCodeDataUrl: res.data.qrCodeDataUrl,
        manualKey: res.data.manualKey,
      });
    },
  });

  const enableMutation = useMutation({
    mutationFn: () => authApi.enableMfa(code.replace(/\s+/g, '')),
    onSuccess: (res) => {
      setIssuedRecoveryCodes(res.data.recoveryCodes);
    },
  });

  const verifyMutation = useMutation({
    mutationFn: () =>
      authApi.verifyMfa(
        useRecovery ? { recoveryCode: recoveryCode.trim() } : { code: code.replace(/\s+/g, '') },
      ),
    onSuccess: async () => {
      await refreshAuth();
      navigate('/');
    },
  });

  const logoutMutation = useMutation({
    mutationFn: () => authApi.logout(),
    onSuccess: async () => {
      await refreshAuth();
      navigate('/login');
    },
  });

  if (!user) return <Navigate to="/login" replace />;
  if (user.authState === SessionAuthState.AUTHENTICATED && !issuedRecoveryCodes) {
    return <Navigate to="/" replace />;
  }

  const activeError = setupMutation.error ?? enableMutation.error ?? verifyMutation.error;
  const errorMessage =
    activeError instanceof ApiError
      ? activeError.message
      : activeError
        ? 'Verification failed.'
        : null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>
            {user.authState === SessionAuthState.MFA_SETUP_REQUIRED
              ? 'Mandatory MFA Setup Required'
              : 'Two-Factor Verification'}
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            {user.authState === SessionAuthState.MFA_SETUP_REQUIRED
              ? 'Your role requires TOTP Multi-Factor Authentication before accessing ICMS.'
              : 'Enter the 6-digit code from your authenticator app.'}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {errorMessage && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {errorMessage}
            </div>
          )}

          {issuedRecoveryCodes ? (
            <div className="space-y-4">
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                Save these single-use recovery codes securely. They will not be shown again.
              </div>
              <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted p-3 font-mono text-xs">
                {issuedRecoveryCodes.map((rc) => (
                  <div key={rc}>{rc}</div>
                ))}
              </div>
              <Button
                className="w-full"
                onClick={async () => {
                  await refreshAuth();
                  navigate('/');
                }}
              >
                Continue to Dashboard
              </Button>
            </div>
          ) : user.authState === SessionAuthState.MFA_SETUP_REQUIRED ? (
            <div className="space-y-4">
              {!setupPayload ? (
                <Button
                  className="w-full"
                  onClick={() => setupMutation.mutate()}
                  disabled={setupMutation.isPending}
                >
                  {setupMutation.isPending ? 'Generating Secret...' : 'Generate Authenticator QR'}
                </Button>
              ) : (
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    enableMutation.mutate();
                  }}
                >
                  <div className="flex flex-col items-center gap-2 rounded-md border bg-white p-4">
                    {qrUnavailable ? (
                      <p role="alert" className="text-sm text-amber-700">
                        The QR code could not be displayed. Enter the setup key below in your
                        authenticator app.
                      </p>
                    ) : (
                      <img
                        src={setupPayload.qrCodeDataUrl}
                        alt="Authenticator app setup QR code"
                        className="h-44 w-44"
                        onError={() => setQrUnavailable(true)}
                      />
                    )}
                    <p className="text-xs text-muted-foreground">Manual setup key</p>
                    <code className="break-all text-xs text-muted-foreground">
                      {setupPayload.manualKey}
                    </code>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mfa-enable-code">6-Digit Authenticator Code</Label>
                    <Input
                      id="mfa-enable-code"
                      inputMode="numeric"
                      maxLength={12}
                      required
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="123456"
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={enableMutation.isPending}>
                    {enableMutation.isPending ? 'Verifying...' : 'Verify & Enable MFA'}
                  </Button>
                </form>
              )}
            </div>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                verifyMutation.mutate();
              }}
            >
              {useRecovery ? (
                <div className="space-y-1.5">
                  <Label htmlFor="recovery-code">Recovery Code</Label>
                  <Input
                    id="recovery-code"
                    required
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    placeholder="ABCD-1234"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="totp-code">6-Digit Code</Label>
                  <Input
                    id="totp-code"
                    inputMode="numeric"
                    maxLength={12}
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="123456"
                  />
                </div>
              )}

              <Button type="submit" className="w-full" disabled={verifyMutation.isPending}>
                {verifyMutation.isPending ? 'Verifying...' : 'Verify & Sign In'}
              </Button>

              <button
                type="button"
                className="w-full text-center text-xs text-primary hover:underline"
                onClick={() => {
                  verifyMutation.reset();
                  setCode('');
                  setRecoveryCode('');
                  setUseRecovery((v) => !v);
                }}
              >
                {useRecovery ? 'Use authenticator app code instead' : 'Use a recovery code instead'}
              </button>
            </form>
          )}

          <div className="border-t pt-3">
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => logoutMutation.mutate()}
            >
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
