import { ContractStatus, EmploymentStatus, EmploymentType } from '@icms/shared';
import { API_BASE_URL, apiFetch } from '@/lib/api-client';

export interface Department {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  headEmployee?: { id: string; employeeCode: string; fullName: string } | null;
  _count?: { employees: number };
}

export interface Designation {
  id: string;
  title: string;
  level: number | null;
  isActive: boolean;
}

export interface EmployeeSummary {
  id: string;
  employeeCode: string;
  fullName: string;
  workEmail: string;
  employmentType: EmploymentType;
  employmentStatus: EmploymentStatus;
  joiningDate: string;
  department?: { id: string; code: string; name: string } | null;
  designation?: { id: string; title: string } | null;
  reportingManager?: { id: string; employeeCode: string; fullName: string } | null;
  phone?: string | null;
  personalEmail?: string | null;
  userId?: string | null;
  hasLinkedUser?: boolean;
  linkedUserEmail?: string | null;
  linkOutcome?: 'LINKED' | 'NO_MATCH' | 'SKIPPED_AMBIGUOUS' | 'SKIPPED_ALREADY_LINKED';
}

export interface EmployeeLinkPreview {
  normalizedEmail: string | null;
  status:
    | 'WILL_LINK'
    | 'NO_MATCH'
    | 'CONFLICT_ALREADY_LINKED'
    | 'CONFLICT_AMBIGUOUS'
    | 'CONFLICT_DUPLICATE_EMPLOYEE'
    | 'INVALID_EMAIL';
  matchedEmail: string | null;
  existingEmployeeCode: string | null;
  message: string;
}

export interface EmploymentContract {
  id: string;
  employeeId: string;
  contractType: EmploymentType;
  title: string;
  startDate: string;
  endDate: string | null;
  termsSummary: string | null;
  status: ContractStatus;
  compensationAmount?: string | null;
  compensationCurrency?: string;
  compensationCycle?: string | null;
}

export interface EmployeeDocumentItem {
  id: string;
  employeeId: string;
  category: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export const orgApi = {
  listDepartments: () => apiFetch<Department[]>('/departments'),
  createDepartment: (payload: { code: string; name: string }) =>
    apiFetch<Department>('/departments', { method: 'POST', body: JSON.stringify(payload) }),
  updateDepartment: (
    id: string,
    payload: { name?: string; headEmployeeId?: string | null; isActive?: boolean },
  ) =>
    apiFetch<Department>(`/departments/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteDepartment: (id: string) =>
    apiFetch<{ deleted: boolean; id: string }>(`/departments/${id}`, { method: 'DELETE' }),
  listDesignations: () => apiFetch<Designation[]>('/designations'),
  createDesignation: (payload: { title: string; level?: number }) =>
    apiFetch<Designation>('/designations', { method: 'POST', body: JSON.stringify(payload) }),
  listEmployees: (params: {
    search?: string;
    employmentType?: string;
    employmentStatus?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.employmentType) qs.set('employmentType', params.employmentType);
    if (params.employmentStatus) qs.set('employmentStatus', params.employmentStatus);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<EmployeeSummary[]>(`/employees${suffix}`);
  },
  getEmployee: (id: string) => apiFetch<EmployeeSummary>(`/employees/${id}`),
  previewUserLink: (workEmail: string) =>
    apiFetch<EmployeeLinkPreview>(
      `/employees/link-preview?workEmail=${encodeURIComponent(workEmail.trim())}`,
    ),
  createEmployee: (payload: {
    employeeCode: string;
    fullName: string;
    workEmail: string;
    joiningDate: string;
    employmentType: EmploymentType;
    departmentId?: string;
    designationId?: string;
  }) => apiFetch<EmployeeSummary>('/employees', { method: 'POST', body: JSON.stringify(payload) }),
  updateEmployee: (
    id: string,
    payload: {
      fullName?: string;
      personalEmail?: string | null;
      phone?: string | null;
      departmentId?: string | null;
      designationId?: string | null;
      employmentType?: EmploymentType;
      employmentStatus?: EmploymentStatus;
    },
  ) =>
    apiFetch<EmployeeSummary>(`/employees/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteEmployee: (id: string) =>
    apiFetch<{ deleted: boolean; id: string }>(`/employees/${id}`, { method: 'DELETE' }),
  listContracts: (employeeId: string) =>
    apiFetch<EmploymentContract[]>(`/employees/${employeeId}/contracts`),
  createContract: (
    employeeId: string,
    payload: {
      contractType: EmploymentType;
      title: string;
      startDate: string;
      endDate?: string;
      termsSummary?: string;
      compensationAmount?: number;
      compensationCycle?: string;
    },
  ) =>
    apiFetch<EmploymentContract>(`/employees/${employeeId}/contracts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listDocuments: (employeeId: string) =>
    apiFetch<EmployeeDocumentItem[]>(`/employees/${employeeId}/documents`),
  uploadDocument: async (employeeId: string, category: string, file: File) => {
    const formData = new FormData();
    formData.append('category', category);
    formData.append('file', file);
    const res = await fetch(`${API_BASE_URL}/employees/${employeeId}/documents`, {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      throw new Error(payload?.error?.message ?? 'Document upload failed');
    }
    return res.json();
  },
};
