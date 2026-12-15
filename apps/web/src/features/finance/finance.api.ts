import { BillingModel, ExpenseStatus, InvoiceStatus } from '@icms/shared';
import { apiFetch } from '@/lib/api-client';

export interface BillingConfigItem {
  id: string;
  projectId: string | null;
  billingModel: BillingModel;
  currency: string;
  defaultHourlyRate: string | null;
  fixedContractValue: string | null;
  notes: string | null;
  project?: { id: string; projectCode: string; name: string } | null;
}

export interface ProjectBudgetItem {
  id: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  budgetedHours: number | null;
  actualHours: number;
  hoursUtilizationPct: number | null;
  budgetedAmount: number | null;
  actualExpenses: number;
  currency: string;
  alertThresholdPct: number;
  thresholdExceeded: boolean;
}

export interface ExpenseItem {
  id: string;
  category: string;
  description: string;
  amount: string;
  currency: string;
  expenseDate: string;
  status: ExpenseStatus;
  isBillable: boolean;
  project?: { projectCode: string; name: string } | null;
  incurredBy: { employeeCode: string; fullName: string };
}

export interface InvoiceItem {
  id: string;
  invoiceNumber: string;
  currency: string;
  totalAmount: string;
  status: InvoiceStatus;
  client: { clientCode: string; name: string };
  project?: { projectCode: string; name: string } | null;
  payments: Array<{
    id: string;
    amount: string;
    paymentDate: string;
    paymentMethod: string | null;
  }>;
}

export interface QuotationItem {
  id: string;
  quotationNumber: string;
  title: string;
  currency: string;
  totalAmount: string;
  status: string;
  client: { clientCode: string; name: string };
}

export const financeApi = {
  listBillingConfigs: () => apiFetch<BillingConfigItem[]>('/finance/billing-configs'),
  upsertBillingConfig: (payload: {
    projectId?: string;
    billingModel: BillingModel;
    currency?: string;
    defaultHourlyRate?: number;
    fixedContractValue?: number;
    notes?: string;
  }) => apiFetch('/finance/billing-configs', { method: 'PUT', body: JSON.stringify(payload) }),

  listBudgets: () => apiFetch<ProjectBudgetItem[]>('/finance/budgets'),
  upsertBudget: (payload: {
    projectId: string;
    budgetedHours?: number;
    budgetedAmount?: number;
    alertThresholdPct?: number;
  }) => apiFetch('/finance/budgets', { method: 'PUT', body: JSON.stringify(payload) }),

  listExpenses: () => apiFetch<ExpenseItem[]>('/finance/expenses'),
  createExpense: (payload: {
    projectId?: string;
    category: string;
    description: string;
    amount: number;
    expenseDate: string;
    isBillable?: boolean;
  }) => apiFetch('/finance/expenses', { method: 'POST', body: JSON.stringify(payload) }),
  updateExpenseStatus: (id: string, status: ExpenseStatus) =>
    apiFetch(`/finance/expenses/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  listQuotations: () => apiFetch<QuotationItem[]>('/finance/quotations'),
  createQuotation: (payload: {
    quotationNumber: string;
    clientId: string;
    projectId?: string;
    title: string;
    totalAmount: number;
  }) => apiFetch('/finance/quotations', { method: 'POST', body: JSON.stringify(payload) }),

  listInvoices: () => apiFetch<InvoiceItem[]>('/finance/invoices'),
  createInvoice: (payload: {
    invoiceNumber: string;
    clientId: string;
    projectId?: string;
    subtotalAmount: number;
    taxAmount?: number;
    status?: InvoiceStatus;
  }) => apiFetch('/finance/invoices', { method: 'POST', body: JSON.stringify(payload) }),
  recordPayment: (
    invoiceId: string,
    payload: { amount: number; paymentDate: string; paymentMethod?: string },
  ) =>
    apiFetch(`/finance/invoices/${invoiceId}/payments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
