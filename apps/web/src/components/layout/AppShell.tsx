import { APP_TIMEZONE, PERMISSIONS, PermissionKey, toIstDateString } from '@icms/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  Clock,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Shield,
  Timer,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import * as React from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { authApi } from '@/features/auth/auth.api';
import { useAuth } from '@/features/auth/AuthContext';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: PermissionKey;
}

const NAV_ITEMS: readonly NavItem[] = [
  { label: 'Dashboard', to: '/', icon: LayoutDashboard },
  {
    label: 'Employees',
    to: '/organization',
    icon: Users,
    permission: PERMISSIONS.EMPLOYEES_READ_DIRECTORY,
  },
  {
    label: 'Departments',
    to: '/organization/departments',
    icon: Building2,
    permission: PERMISSIONS.ORG_READ,
  },
  { label: 'Users & Roles', to: '/admin/users', icon: Shield, permission: PERMISSIONS.USERS_READ },
  { label: 'CRM', to: '/crm', icon: Briefcase, permission: PERMISSIONS.CRM_READ },
  { label: 'Projects', to: '/projects', icon: FolderKanban, permission: PERMISSIONS.PROJECTS_READ },
  { label: 'Tasks', to: '/tasks', icon: CheckSquare, permission: PERMISSIONS.TASKS_READ },
  { label: 'My Timesheet', to: '/time', icon: Timer, permission: PERMISSIONS.WORKLOGS_OWN },
  {
    label: 'Team Timesheets',
    to: '/time/team',
    icon: Clock,
    permission: PERMISSIONS.TIMESHEETS_APPROVE,
  },
  {
    label: 'Attendance',
    to: '/time/attendance',
    icon: Clock,
    permission: PERMISSIONS.ATTENDANCE_OWN,
  },
  { label: 'Leave', to: '/time/leave', icon: CalendarDays, permission: PERMISSIONS.LEAVE_OWN },
  {
    label: 'Approvals',
    to: '/time/approvals',
    icon: CheckCircle2,
    permission: PERMISSIONS.APPROVALS_ACT,
  },
  { label: 'Finance', to: '/finance', icon: Wallet, permission: PERMISSIONS.FINANCE_READ },
  { label: 'Reports', to: '/reports', icon: BarChart3, permission: PERMISSIONS.REPORTS_READ_WORK },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const { user, hasPermission, refreshAuth } = useAuth();
  const navigate = useNavigate();
  const istDate = toIstDateString(new Date());

  const logoutMutation = useMutation({
    mutationFn: () => authApi.logout(),
    onSuccess: async () => {
      await refreshAuth();
      navigate('/login');
    },
  });

  const notifQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<{ items: unknown[]; unreadCount: number }>('/notifications'),
    enabled: Boolean(user),
    staleTime: 60_000,
  });
  const unreadCount = notifQuery.data?.data?.unreadCount ?? 0;

  const visibleNav = NAV_ITEMS.filter((item) => !item.permission || hasPermission(item.permission));

  const renderLinks = (onClick?: () => void) =>
    visibleNav.map((item) => {
      const Icon = item.icon;
      return (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === '/' || item.to === '/organization' || item.to === '/time'}
          onClick={onClick}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
              isActive
                ? 'bg-primary/10 text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )
          }
        >
          <Icon className="h-4 w-4 shrink-0" />
          <span>{item.label}</span>
        </NavLink>
      );
    });

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="hidden w-60 shrink-0 border-r bg-card lg:flex lg:flex-col">
        <div className="flex h-14 items-center gap-2 border-b px-5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
            IC
          </div>
          <span className="text-sm font-semibold tracking-tight">ICMS Platform</span>
        </div>
        <nav className="flex-1 space-y-1 p-3" aria-label="Primary Navigation">
          {renderLinks()}
        </nav>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-64 flex-col border-r bg-card">
            <div className="flex h-14 items-center justify-between border-b px-4">
              <span className="text-sm font-semibold">ICMS Platform</span>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <nav className="flex-1 space-y-1 p-3">{renderLinks(() => setMobileOpen(false))}</nav>
          </aside>
        </div>
      )}

      <div className="flex flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-card px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <span className="hidden text-sm font-medium text-muted-foreground sm:inline">
              Integrated Company Management System
            </span>
          </div>
          <div className="flex items-center gap-3">
            <Badge variant="outline" className="hidden font-mono text-xs sm:inline-flex">
              {APP_TIMEZONE} • {istDate}
            </Badge>
            {user && (
              <div className="flex items-center gap-2">
                <Link
                  to="/notifications"
                  className="relative inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-accent"
                  aria-label="Notifications"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                      {unreadCount}
                    </span>
                  )}
                </Link>
                <Link
                  to="/security"
                  className="text-xs font-medium text-foreground hover:underline"
                >
                  {user.fullName ?? user.email}
                </Link>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Sign out"
                  aria-label="Sign out"
                  onClick={() => logoutMutation.mutate()}
                >
                  <LogOut className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
