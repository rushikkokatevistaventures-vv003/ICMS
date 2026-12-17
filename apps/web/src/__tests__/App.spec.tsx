import { DEFAULT_ROLE_PERMISSIONS, RoleCode, SessionAuthState } from '@icms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

});
