import { DEFAULT_ROLE_PERMISSIONS, RoleCode, SessionAuthState } from '@icms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    expect(resolveApiBaseUrl('/api/v1')).toBe('/api/v1');
    expect(resolveApiBaseUrl('https://icms-api.onrender.com')).toBe(
      'https://icms-api.onrender.com/api/v1',
    );
    expect(resolveApiBaseUrl('https://icms-api.onrender.com/api/v1/')).toBe(
      'https://icms-api.onrender.com/api/v1',
    );
  });

  it('blocks navigation and displays error when /auth/me fails after login (cookie not retained)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/login') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                authState: SessionAuthState.AUTHENTICATED,
                mustChangePassword: false,
                mfaRequiredByRole: false,
              },
              meta: { timestamp: '2026-12-16T00:00:00.000Z' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ error: { code: 'SESSION_MISSING', message: 'No active session' } }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    const testClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={testClient}>
        <MemoryRouter initialEntries={['/login']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Sign in to your account')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Work Email'), {
      target: { value: 'member@company.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'StrongPassphrase!2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    expect(
      await screen.findByText(
        'Sign-in succeeded, but your session could not be verified. Please ensure cookies are enabled for this site and try again.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Sign in to your account')).toBeInTheDocument();
  });

  it('completes login when /auth/me verifies session, persists on refresh, and returns to /login on logout', async () => {
    let serverHasSession = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/login') && init?.method === 'POST') {
        expect(init.credentials).toBe('include');
        serverHasSession = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                authState: SessionAuthState.AUTHENTICATED,
                mustChangePassword: false,
                mfaRequiredByRole: false,
              },
              meta: { timestamp: '2026-12-16T00:00:00.000Z' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/auth/logout') && init?.method === 'POST') {
        expect(init.credentials).toBe('include');
        serverHasSession = false;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: { loggedOut: true },
              meta: { timestamp: '2026-12-16T00:00:00.000Z' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/auth/me')) {
        expect(init?.credentials).toBe('include');
        if (!serverHasSession) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: { code: 'SESSION_MISSING', message: 'Unauthorized' } }),
              { status: 401, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                userId: 'u1',
                sessionId: 's1',
                email: 'member@company.com',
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
              meta: { timestamp: '2026-12-16T00:00:00.000Z' },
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
                istDate: '2026-12-16',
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
              meta: { timestamp: '2026-12-16T00:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: { items: [], unreadCount: 0 },
            meta: { timestamp: '2026-12-16T00:00:00.000Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    // Initial login flow
    const loginClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={loginClient}>
        <MemoryRouter initialEntries={['/login']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Sign in to your account')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Work Email'), {
      target: { value: 'member@company.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'StrongPassphrase!2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    expect(await screen.findByText('Member User')).toBeInTheDocument();
    cleanup();

    // Simulated full browser refresh (fresh QueryClient reading /auth/me with cookie)
    const refreshClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={refreshClient}>
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Member User')).toBeInTheDocument();

    // Logout clears session and navigates back to /login
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(screen.getByText('Sign in to your account')).toBeInTheDocument();
      expect(serverHasSession).toBe(false);
    });
  });

  it('explains missing employee linkage on ProjectsPage when PM has no employeeId, and shows projects once linked', async () => {
    let linkedEmployeeId: string | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                userId: 'u-pm',
                sessionId: 's-pm',
                email: 'projectlead@company.com',
                authState: SessionAuthState.AUTHENTICATED,
                mustChangePassword: false,
                mfaEnabled: false,
                mfaRequiredByRole: false,
                roles: [RoleCode.PROJECT_MANAGER],
                permissions: DEFAULT_ROLE_PERMISSIONS[RoleCode.PROJECT_MANAGER],
                employeeId: linkedEmployeeId,
                employeeCode: linkedEmployeeId ? 'PM-001' : null,
                fullName: linkedEmployeeId ? 'Project Lead' : null,
              },
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/projects')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: linkedEmployeeId
                ? [
                    {
                      id: 'p-1',
                      projectCode: 'PRJ-001',
                      name: 'ICMS',
                      status: 'ACTIVE',
                      client: null,
                      projectManager: {
                        id: linkedEmployeeId,
                        employeeCode: 'PM-001',
                        fullName: 'Project Lead',
                      },
                      estimatedHours: 180,
                      actualHours: 0,
                      actualSeconds: 0,
                    },
                  ]
                : [],
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: { items: [], unreadCount: 0 },
            meta: { timestamp: '2026-12-17T06:00:00.000Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    const unlinkedClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={unlinkedClient}>
        <MemoryRouter initialEntries={['/projects']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(/Your login account is not linked to an Employee record yet/i),
    ).toBeInTheDocument();
    expect(screen.queryByText('No projects found.')).not.toBeInTheDocument();
    cleanup();

    linkedEmployeeId = 'emp-pm-1';
    const linkedClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={linkedClient}>
        <MemoryRouter initialEntries={['/projects']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('PRJ-001')).toBeInTheDocument();
  });

  it('shows employee link statuses & preview on Employee Directory and linked employee info on Users & Roles', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                userId: 'u-super',
                sessionId: 's-super',
                email: 'admin@company.com',
                authState: SessionAuthState.AUTHENTICATED,
                mustChangePassword: false,
                mfaEnabled: false,
                mfaRequiredByRole: false,
                roles: [RoleCode.SUPER_ADMIN],
                permissions: DEFAULT_ROLE_PERMISSIONS[RoleCode.SUPER_ADMIN],
                employeeId: null,
                employeeCode: null,
                fullName: null,
              },
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/employees/link-preview')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                normalizedEmail: 'alice@company.com',
                status: 'WILL_LINK',
                matchedEmail: 'alice@company.com',
                existingEmployeeCode: null,
                message:
                  'Matching User Account (alice@company.com) found — it will be linked automatically when saved.',
              },
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/employees')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: [
                {
                  id: 'e-1',
                  employeeCode: 'PM-001',
                  fullName: 'Lead User',
                  workEmail: 'lead@company.com',
                  employmentType: 'FULL_TIME',
                  employmentStatus: 'ACTIVE',
                  joiningDate: '2026-12-16',
                  hasLinkedUser: true,
                  linkedUserEmail: 'lead@company.com',
                },
                {
                  id: 'e-2',
                  employeeCode: 'VV-009',
                  fullName: 'Pending Account',
                  workEmail: 'pending@company.com',
                  employmentType: 'FULL_TIME',
                  employmentStatus: 'ACTIVE',
                  joiningDate: '2026-12-16',
                  hasLinkedUser: false,
                  linkedUserEmail: null,
                },
              ],
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/admin/users')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: [
                {
                  id: 'u-1',
                  email: 'lead@company.com',
                  status: 'ACTIVE',
                  mustChangePassword: false,
                  lastLoginAt: null,
                  mfaEnabled: false,
                  employee: { id: 'e-1', employeeCode: 'PM-001', fullName: 'Lead User' },
                  roles: [{ id: 'r1', code: RoleCode.PROJECT_MANAGER, name: 'Project Manager' }],
                },
                {
                  id: 'u-2',
                  email: 'admin@company.com',
                  status: 'ACTIVE',
                  mustChangePassword: false,
                  lastLoginAt: null,
                  mfaEnabled: false,
                  employee: null,
                  roles: [{ id: 'r2', code: RoleCode.SUPER_ADMIN, name: 'Super Admin' }],
                },
              ],
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/admin/mfa-policy')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                mode: 'OPTIONAL',
                mandatoryRoles: [],
                source: 'COMPANY_SETTING',
                environmentDefault: { mode: 'OPTIONAL', mandatoryRoles: [] },
                nodeEnv: 'production',
              },
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: [],
            meta: { timestamp: '2026-12-17T06:00:00.000Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    const orgClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={orgClient}>
        <MemoryRouter initialEntries={['/organization']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Linked')).toBeInTheDocument();
    expect(screen.getByText('Unlinked')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '+ Add Employee' }));
    fireEvent.change(screen.getByLabelText('Work Email'), {
      target: { value: 'alice@company.com' },
    });
    expect(
      await screen.findByText(
        /Matching User Account \(alice@company\.com\) found — it will be linked automatically when saved\./i,
      ),
    ).toBeInTheDocument();
    cleanup();

    const adminClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={adminClient}>
        <MemoryRouter initialEntries={['/admin/users']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Lead User')).toBeInTheDocument();
    expect(screen.getByText('PM-001')).toBeInTheDocument();
    expect(screen.getByText('No linked employee')).toBeInTheDocument();
  });

  it('renders live Attendance check-in timer in company timezone, updates every second, and stops after manual checkout', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-17T13:35:00.000Z')); // 19:05 IST

    let checkedOut = false;
    let todayFetchCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                userId: 'u1',
                sessionId: 's1',
                email: 'member@company.com',
                authState: SessionAuthState.AUTHENTICATED,
                mustChangePassword: false,
                mfaEnabled: false,
                mfaRequiredByRole: false,
                roles: [RoleCode.EMPLOYEE],
                permissions: DEFAULT_ROLE_PERMISSIONS[RoleCode.EMPLOYEE],
                employeeId: 'e1',
                employeeCode: 'VV-001',
                fullName: 'Member User',
              },
              meta: { timestamp: '2026-12-17T13:35:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/attendance/today')) {
        todayFetchCount += 1;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                attendanceDate: '2026-12-17',
                serverNow: '2026-12-17T13:35:00.000Z',
                officeHours: {
                  officeStartTime: '10:00',
                  officeEndTime: '19:00',
                  timezone: 'Asia/Kolkata',
                  enforceEarlyCheckInRestriction: false,
                  officeEndNotificationsEnabled: true,
                },
                record: {
                  id: 'rec-1',
                  attendanceDate: '2026-12-17T00:00:00.000Z',
                  status: checkedOut ? 'CHECKED_OUT' : 'CHECKED_IN',
                  isIncomplete: false,
                  totalOfficeSeconds: checkedOut ? 32700 : 0,
                  totalBreakSeconds: 0,
                  netOfficeSeconds: checkedOut ? 32700 : 0,
                  sessions: [
                    {
                      id: 'sess-att-1',
                      originalCheckInAt: '2026-12-17T04:30:00.000Z', // 10:00 AM IST
                      originalCheckOutAt: checkedOut ? '2026-12-17T13:35:00.000Z' : null,
                      effectiveCheckInAt: '2026-12-17T04:30:00.000Z',
                      effectiveCheckOutAt: checkedOut ? '2026-12-17T13:35:00.000Z' : null,
                      isCorrected: false,
                      breakSessions: [],
                    },
                  ],
                },
              },
              meta: { timestamp: '2026-12-17T13:35:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/attendance/check-out') && init?.method === 'POST') {
        checkedOut = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: { status: 'CHECKED_OUT' },
              meta: { timestamp: '2026-12-17T13:35:05.000Z' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: [],
            meta: { timestamp: '2026-12-17T13:35:00.000Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    const attClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={attClient}>
        <MemoryRouter initialEntries={['/time/attendance']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // 10:00 AM IST -> 19:05:00 IST = 09:05:00 elapsed
    expect(await screen.findByText('09:05:00')).toBeInTheDocument();
    expect(screen.getByText('Checked in at 10:00 AM')).toBeInTheDocument();
    expect(screen.getByText('CHECKED IN')).toBeInTheDocument();
    expect(screen.getByText(/Office hours ended at 7:00 PM/i)).toBeInTheDocument();

    const initialFetches = todayFetchCount;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(screen.getByText('09:05:05')).toBeInTheDocument();
    expect(todayFetchCount).toBe(initialFetches);

    fireEvent.click(screen.getByRole('button', { name: 'Check Out' }));
    expect(await screen.findByText('CHECKED_OUT')).toBeInTheDocument();
    expect(screen.queryByText(/Checked in at/i)).not.toBeInTheDocument();

    vi.useRealTimers();
  });

  it('hides MFA policy, audit logs, and SUPER_ADMIN role option from HR_ADMIN while showing Office Hours config', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                userId: 'u-hr',
                sessionId: 's-hr',
                email: 'hr@company.com',
                authState: SessionAuthState.AUTHENTICATED,
                mustChangePassword: false,
                mfaEnabled: false,
                mfaRequiredByRole: false,
                roles: [RoleCode.HR_ADMIN],
                permissions: DEFAULT_ROLE_PERMISSIONS[RoleCode.HR_ADMIN],
                employeeId: 'e-hr',
                employeeCode: 'HR-001',
                fullName: 'HR User',
              },
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/admin/users')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: [
                {
                  id: 'u-emp',
                  email: 'member@company.com',
                  status: 'ACTIVE',
                  mustChangePassword: false,
                  lastLoginAt: null,
                  mfaEnabled: false,
                  employee: { id: 'e1', employeeCode: 'VV-001', fullName: 'Member One' },
                  roles: [{ id: 'r2', code: RoleCode.EMPLOYEE, name: 'Employee' }],
                },
              ],
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/admin/roles')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: [
                {
                  id: 'r1',
                  code: RoleCode.SUPER_ADMIN,
                  name: 'Super Admin',
                  description: null,
                  permissions: [],
                },
                {
                  id: 'r2',
                  code: RoleCode.EMPLOYEE,
                  name: 'Employee',
                  description: null,
                  permissions: [],
                },
              ],
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/attendance/office-hours')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                officeStartTime: '10:00',
                officeEndTime: '19:00',
                timezone: 'Asia/Kolkata',
                enforceEarlyCheckInRestriction: false,
                officeEndNotificationsEnabled: true,
              },
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: [],
            meta: { timestamp: '2026-12-17T06:00:00.000Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    const hrClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={hrClient}>
        <MemoryRouter initialEntries={['/admin/users']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('member@company.com')).toBeInTheDocument();
    expect(screen.getByText('Company Office Hours & Attendance Rules')).toBeInTheDocument();
    expect(screen.queryByText('Company MFA Enforcement Policy')).not.toBeInTheDocument();
    expect(screen.queryByText('Recent Security & System Audit Logs')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('checkbox', { name: 'Employee (EMPLOYEE)' })).toBeChecked();
    expect(
      screen.queryByRole('checkbox', { name: 'Super Admin (SUPER_ADMIN)' }),
    ).not.toBeInTheDocument();
  });

  it('preserves multiple assigned roles when editing a user account', async () => {
    const putPayloads: Array<{ roleIds?: string[] }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                userId: 'u-super',
                sessionId: 's-super',
                email: 'super@company.com',
                authState: SessionAuthState.AUTHENTICATED,
                mustChangePassword: false,
                mfaEnabled: false,
                mfaRequiredByRole: false,
                roles: [RoleCode.SUPER_ADMIN],
                permissions: DEFAULT_ROLE_PERMISSIONS[RoleCode.SUPER_ADMIN],
                employeeId: null,
                employeeCode: null,
                fullName: 'Super User',
              },
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/admin/users') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: [
                {
                  id: 'u-multi',
                  email: 'multi@company.com',
                  status: 'ACTIVE',
                  mustChangePassword: false,
                  lastLoginAt: null,
                  mfaEnabled: false,
                  employee: null,
                  roles: [
                    { id: 'r2', code: RoleCode.EMPLOYEE, name: 'Employee' },
                    { id: 'r3', code: RoleCode.FINANCE, name: 'Finance' },
                  ],
                },
              ],
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/admin/roles')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: [
                {
                  id: 'r1',
                  code: RoleCode.SUPER_ADMIN,
                  name: 'Super Admin',
                  description: null,
                  permissions: [],
                },
                {
                  id: 'r2',
                  code: RoleCode.EMPLOYEE,
                  name: 'Employee',
                  description: null,
                  permissions: [],
                },
                {
                  id: 'r3',
                  code: RoleCode.FINANCE,
                  name: 'Finance',
                  description: null,
                  permissions: [],
                },
                {
                  id: 'r4',
                  code: RoleCode.PROJECT_MANAGER,
                  name: 'Project Manager',
                  description: null,
                  permissions: [],
                },
              ],
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/admin/users/u-multi/roles') && init?.method === 'PUT') {
        putPayloads.push(JSON.parse(String(init.body)) as { roleIds?: string[] });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: { id: 'u-multi' },
              meta: { timestamp: '2026-12-17T06:00:00.000Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: url.includes('office-hours')
              ? {
                  officeStartTime: '10:00',
                  officeEndTime: '19:00',
                  timezone: 'Asia/Kolkata',
                  enforceEarlyCheckInRestriction: false,
                  officeEndNotificationsEnabled: true,
                }
              : url.includes('mfa-policy')
                ? { mode: 'OPTIONAL', mandatoryRoles: [] }
                : [],
            meta: { timestamp: '2026-12-17T06:00:00.000Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/admin/users']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('multi@company.com')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    const empBox = screen.getByRole('checkbox', { name: 'Employee (EMPLOYEE)' });
    const finBox = screen.getByRole('checkbox', { name: 'Finance (FINANCE)' });
    const pmBox = screen.getByRole('checkbox', { name: 'Project Manager (PROJECT_MANAGER)' });

    expect(empBox).toBeChecked();
    expect(finBox).toBeChecked();
    expect(pmBox).not.toBeChecked();

    fireEvent.click(pmBox);
    expect(pmBox).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => {
      expect(putPayloads).toHaveLength(1);
    });
    expect(putPayloads[0]?.roleIds).toEqual(expect.arrayContaining(['r2', 'r3', 'r4']));
    expect(putPayloads[0]?.roleIds).toHaveLength(3);
  });
});
