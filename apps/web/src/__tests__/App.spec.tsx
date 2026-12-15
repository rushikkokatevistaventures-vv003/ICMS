import { DEFAULT_ROLE_PERMISSIONS, RoleCode, SessionAuthState } from '@icms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { resolveApiBaseUrl } from '../lib/api-client';

describe('ICMS Web Auth & Permission-Gated Navigation', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders login page with accessible show/hide password toggle preserving input', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { code: 'SESSION_MISSING', message: 'Unauthorized' } }),
        {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );

    const testClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={testClient}>
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Sign in to your account')).toBeInTheDocument();

    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    fireEvent.change(passwordInput, { target: { value: 'SecretPass!2026' } });
    expect(passwordInput.value).toBe('SecretPass!2026');

    const showBtn = screen.getByRole('button', { name: 'Show password' });
    fireEvent.click(showBtn);
    expect(passwordInput.type).toBe('text');
    expect(passwordInput.value).toBe('SecretPass!2026');

    const hideBtn = screen.getByRole('button', { name: 'Hide password' });
    expect(hideBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(hideBtn);
    expect(passwordInput.type).toBe('password');
    expect(passwordInput.value).toBe('SecretPass!2026');
  });

  it('hides admin navigation for standard EMPLOYEE role and shows role-adaptive dashboard', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                userId: 'u1',
                sessionId: 's1',
                email: 'member@icms.local',
                authState: SessionAuthState.AUTHENTICATED,
                mustChangePassword: false,
                mfaEnabled: false,
                mfaRequiredByRole: false,
                roles: [RoleCode.EMPLOYEE],
                permissions: DEFAULT_ROLE_PERMISSIONS[RoleCode.EMPLOYEE],
                employeeId: 'e1',
                employeeCode: 'EMP-0002',
                fullName: 'Member User',
              },
              meta: { timestamp: '2026-12-14T07:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/dashboards/summary')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                istDate: '2026-12-14',
                weekRange: { weekStartDate: '2026-12-14', weekEndDate: '2026-12-20' },
                roles: [RoleCode.EMPLOYEE],
                employee: {
                  todayAttendance: null,
                  activeTimer: null,
                  assignedTasks: [],
                  assignedProjects: [],
                  todayWorkLogs: [],
                  weeklySeconds: 3600,
                  pendingSubmissions: [],
                  upcomingLeaves: [],
                },
              },
              meta: { timestamp: '2026-12-14T07:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: { items: [], unreadCount: 0 },
            meta: { timestamp: '2026-12-14T07:00:00.000Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    const testClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={testClient}>
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Welcome, Member User')).toBeInTheDocument();
    expect(screen.getByText('01:00:00')).toBeInTheDocument();
    expect(screen.getByText('Projects')).toBeInTheDocument();
    expect(screen.getByText('Tasks')).toBeInTheDocument();
    expect(screen.queryByText('Employees')).not.toBeInTheDocument();
    expect(screen.queryByText('Departments')).not.toBeInTheDocument();
    expect(screen.queryByText('Reports')).not.toBeInTheDocument();
    expect(screen.queryByText('Users & Roles')).not.toBeInTheDocument();
    expect(screen.queryByText('Finance')).not.toBeInTheDocument();
  });

  it('blocks direct URL navigation to Employees, Departments, and Reports for EMPLOYEE role', async () => {
    for (const restrictedPath of ['/organization', '/organization/departments', '/reports']) {
      vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
        const url = String(input);
        if (url.endsWith('/auth/me')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  userId: 'u1',
                  sessionId: 's1',
                  email: 'intern@icms.local',
                  authState: SessionAuthState.AUTHENTICATED,
                  mustChangePassword: false,
                  mfaEnabled: false,
                  mfaRequiredByRole: false,
                  roles: [RoleCode.EMPLOYEE],
                  permissions: DEFAULT_ROLE_PERMISSIONS[RoleCode.EMPLOYEE],
                  employeeId: 'e1',
                  employeeCode: 'DEV-EMP-004',
                  fullName: 'Intern User',
                },
                meta: { timestamp: '2026-12-15T07:00:00.000Z' },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        if (url.endsWith('/dashboards/summary')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  istDate: '2026-12-15',
                  weekRange: { weekStartDate: '2026-12-14', weekEndDate: '2026-12-20' },
                  roles: [RoleCode.EMPLOYEE],
                  employee: {
                    todayAttendance: null,
                    activeTimer: null,
                    assignedTasks: [],
                    assignedProjects: [],
                    todayWorkLogs: [],
                    weeklySeconds: 0,
                    pendingSubmissions: [],
                    upcomingLeaves: [],
                  },
                },
                meta: { timestamp: '2026-12-15T07:00:00.000Z' },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: { items: [], unreadCount: 0 },
              meta: { timestamp: '2026-12-15T07:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      });

      const testClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={testClient}>
          <MemoryRouter initialEntries={[restrictedPath]}>
            <AppRoutes />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      expect(await screen.findByText('Access Restricted')).toBeInTheDocument();
      expect(
        screen.getByText('You do not have permission to view this section.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Employees')).not.toBeInTheDocument();
      expect(screen.queryByText('Departments')).not.toBeInTheDocument();
      expect(screen.queryByText('Reports')).not.toBeInTheDocument();
      cleanup();
      vi.restoreAllMocks();
    }
  });

  it('keeps Employees, Departments, and Reports visible for HR_ADMIN, PROJECT_MANAGER, and FINANCE', async () => {
    for (const roleCode of [RoleCode.HR_ADMIN, RoleCode.PROJECT_MANAGER, RoleCode.FINANCE]) {
      vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
        const url = String(input);
        if (url.endsWith('/auth/me')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  userId: 'u-priv',
                  sessionId: 's-priv',
                  email: `${roleCode.toLowerCase()}@icms.local`,
                  authState: SessionAuthState.AUTHENTICATED,
                  mustChangePassword: false,
                  mfaEnabled: false,
                  mfaRequiredByRole: false,
                  roles: [roleCode],
                  permissions: DEFAULT_ROLE_PERMISSIONS[roleCode],
                  employeeId: 'e-priv',
                  employeeCode: 'DEV-EMP-PRIV',
                  fullName: `Role ${roleCode}`,
                },
                meta: { timestamp: '2026-12-15T07:00:00.000Z' },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        if (url.endsWith('/dashboards/summary')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  istDate: '2026-12-15',
                  weekRange: { weekStartDate: '2026-12-14', weekEndDate: '2026-12-20' },
                  roles: [roleCode],
                },
                meta: { timestamp: '2026-12-15T07:00:00.000Z' },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: { items: [], unreadCount: 0 },
              meta: { timestamp: '2026-12-15T07:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      });

      const testClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={testClient}>
          <MemoryRouter initialEntries={['/']}>
            <AppRoutes />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      expect(await screen.findByText('Employees')).toBeInTheDocument();
      expect(screen.getByText('Departments')).toBeInTheDocument();
      expect(screen.getByText('Reports')).toBeInTheDocument();
      cleanup();
      vi.restoreAllMocks();
    }
  });

  it('resolves API base URLs consistently for Netlify VITE_API_URL and local proxy fallback', () => {
    expect(resolveApiBaseUrl(undefined)).toBe('/api/v1');
    expect(resolveApiBaseUrl('https://icms-api.onrender.com')).toBe(
      'https://icms-api.onrender.com/api/v1',
    );
    expect(resolveApiBaseUrl('https://icms-api.onrender.com/api/v1/')).toBe(
      'https://icms-api.onrender.com/api/v1',
    );
  });
});
