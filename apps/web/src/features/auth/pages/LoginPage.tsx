import { SessionAuthState } from '@icms/shared';
import { useMutation } from '@tanstack/react-query';
import { Eye, EyeOff } from 'lucide-react';
import * as React from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '../AuthContext';
import { authApi } from '../auth.api';

export function LoginPage() {
  const { user, refreshAuth } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [showPassword, setShowPassword] = React.useState(false);
  const [sessionError, setSessionError] = React.useState<string | null>(null);

  const loginMutation = useMutation({
    mutationFn: () => {
      setSessionError(null);
      return authApi.login({ email, password });
    },
    onSuccess: async (res) => {
      const verifiedUser = await refreshAuth();
      if (!verifiedUser) {
        setSessionError(
          'Sign-in succeeded, but your session could not be verified. Please ensure cookies are enabled for this site and try again.',
        );
        return;
      }
      if (res.data.authState === SessionAuthState.AUTHENTICATED) {
        navigate('/');
      } else {
        navigate('/mfa');
      }
    },
  });

  if (user && user.authState === SessionAuthState.AUTHENTICATED) {
    return <Navigate to="/" replace />;
  }
  if (user && user.authState !== SessionAuthState.AUTHENTICATED) {
    return <Navigate to="/mfa" replace />;
  }

  const errorMessage =
    sessionError ??
    (loginMutation.error instanceof ApiError
      ? loginMutation.error.message
      : loginMutation.isError
        ? 'Unable to sign in.'
        : null);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
              IC
            </div>
            <span className="text-sm font-semibold text-muted-foreground">ICMS Platform</span>
          </div>
          <CardTitle className="pt-2 text-xl">Sign in to your account</CardTitle>
          <p className="text-sm text-muted-foreground">
            Internal company operations portal. Contact your administrator for account provisioning.
          </p>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              loginMutation.mutate();
            }}
          >
            {errorMessage && (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                {errorMessage}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="email">Work Email</Label>
              <Input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link to="/forgot-password" className="text-xs text-primary hover:underline">
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  className="pr-10"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  title={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <Button type="submit" className="w-full" disabled={loginMutation.isPending}>
              {loginMutation.isPending ? 'Signing in...' : 'Sign In'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
