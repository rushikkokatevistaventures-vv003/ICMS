import { PermissionKey, SessionAuthState } from '@icms/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { authApi, AuthUser } from './auth.api';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  hasPermission: (key: PermissionKey) => boolean;
  hasAnyPermission: (...keys: PermissionKey[]) => boolean;
  refreshAuth: () => Promise<AuthUser | null>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      const res = await authApi.me();
      return res.data;
    },
    retry: false,
    staleTime: 60_000,
  });

  const user = meQuery.isError ? null : (meQuery.data ?? null);

  const hasPermission = React.useCallback(
    (key: PermissionKey) => Boolean(user?.permissions.includes(key)),
    [user],
  );

  const hasAnyPermission = React.useCallback(
    (...keys: PermissionKey[]) => keys.some((k) => Boolean(user?.permissions.includes(k))),
    [user],
  );

  const refreshAuth = React.useCallback(async (): Promise<AuthUser | null> => {
    try {
      const res = await authApi.me();
      queryClient.setQueryData(['auth', 'me'], res.data);
      return res.data;
    } catch {
      queryClient.setQueryData(['auth', 'me'], null);
      return null;
    }
  }, [queryClient]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading: meQuery.isLoading,
        hasPermission,
        hasAnyPermission,
        refreshAuth,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export function ProtectedRoute({
  children,
  requiredPermission,
}: {
  children: React.ReactNode;
  requiredPermission?: PermissionKey;
}) {
  const { user, isLoading, hasPermission } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        Verifying session...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (user.authState !== SessionAuthState.AUTHENTICATED) {
    return <Navigate to="/mfa" replace />;
  }

  if (requiredPermission && !hasPermission(requiredPermission)) {
    return (
      <div className="rounded-lg border bg-card p-6">
        <h2 className="text-lg font-semibold">Access Restricted</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          You do not have permission to view this section.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
