import {
  BillingModel,
  ExpenseStatus,
  InvoiceStatus,
  PERMISSIONS,
  toIstDateString,
} from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { crmApi } from '@/features/crm/crm.api';
import { projectsApi } from '@/features/projects/projects.api';
import { ApiError } from '@/lib/api-client';
import { financeApi } from '../finance.api';

export function FinancePage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission(PERMISSIONS.FINANCE_MANAGE);

  const [tab, setTab] = React.useState<'budgets' | 'billing' | 'expenses' | 'invoices'>('budgets');

  const [budgetProjectId, setBudgetProjectId] = React.useState('');
  const [budgetHours, setBudgetHours] = React.useState('');
  const [budgetAmount, setBudgetAmount] = React.useState('');

  const [billingProjectId, setBillingProjectId] = React.useState('');
  const [billingModel, setBillingModel] = React.useState<BillingModel>(BillingModel.UNDECIDED);
  const [hourlyRate, setHourlyRate] = React.useState('');

  const [expCategory, setExpCategory] = React.useState('CLOUD');
  const [expDesc, setExpDesc] = React.useState('');
  const [expAmount, setExpAmount] = React.useState('');
  const [expDate, setExpDate] = React.useState(() => toIstDateString(new Date()));

  const [invNumber, setInvNumber] = React.useState('');
  const [invClientId, setInvClientId] = React.useState('');
  const [invAmount, setInvAmount] = React.useState('');

  const budgetsQuery = useQuery({
    queryKey: ['finance', 'budgets'],
    queryFn: () => financeApi.listBudgets(),
    enabled: tab === 'budgets',
  });
  const billingQuery = useQuery({
    queryKey: ['finance', 'billing-configs'],
    queryFn: () => financeApi.listBillingConfigs(),
    enabled: tab === 'billing',
  });
  const expensesQuery = useQuery({
    queryKey: ['finance', 'expenses'],
    queryFn: () => financeApi.listExpenses(),
    enabled: tab === 'expenses',
  });
  const invoicesQuery = useQuery({
    queryKey: ['finance', 'invoices'],
    queryFn: () => financeApi.listInvoices(),
    enabled: tab === 'invoices',
  });
  const projectsQuery = useQuery({
    queryKey: ['projects', 'finance-select'],
    queryFn: () => projectsApi.listProjects(),
  });
  const clientsQuery = useQuery({
    queryKey: ['crm', 'clients', 'finance-select'],
    queryFn: () => crmApi.listClients(),
    enabled: tab === 'invoices' && hasPermission(PERMISSIONS.CRM_READ),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['finance'] });

  const saveBudget = useMutation({
    mutationFn: () =>
      financeApi.upsertBudget({
        projectId: budgetProjectId,
        ...(budgetHours ? { budgetedHours: Number(budgetHours) } : {}),
        ...(budgetAmount ? { budgetedAmount: Number(budgetAmount) } : {}),
      }),
    onSuccess: () => {
      setBudgetHours('');
      setBudgetAmount('');
      void refresh();
    },
  });

  const saveBilling = useMutation({
    mutationFn: () =>
      financeApi.upsertBillingConfig({
        ...(billingProjectId ? { projectId: billingProjectId } : {}),
        billingModel,
        ...(hourlyRate ? { defaultHourlyRate: Number(hourlyRate) } : {}),
      }),
    onSuccess: () => {
      setHourlyRate('');
      void refresh();
    },
  });

  const createExpense = useMutation({
    mutationFn: () =>
      financeApi.createExpense({
        category: expCategory,
        description: expDesc,
        amount: Number(expAmount),
        expenseDate: expDate,
      }),
    onSuccess: () => {
      setExpDesc('');
      setExpAmount('');
      void refresh();
    },
  });

  const updateExpenseStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: ExpenseStatus }) =>
      financeApi.updateExpenseStatus(id, status),
    onSuccess: refresh,
  });

  const createInvoice = useMutation({
    mutationFn: () =>
      financeApi.createInvoice({
        invoiceNumber: invNumber,
        clientId: invClientId,
        subtotalAmount: Number(invAmount),
        status: InvoiceStatus.ISSUED,
      }),
    onSuccess: () => {
      setInvNumber('');
      setInvAmount('');
      void refresh();
    },
  });

  const activeError =
    saveBudget.error ?? saveBilling.error ?? createExpense.error ?? createInvoice.error;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Finance Foundation</h1>
          <p className="text-sm text-muted-foreground">
            Configurable billing structures, project budgets, expenses, quotations, and invoices
            (accounting policies deferred).
          </p>
        </div>
        <div className="flex gap-1 rounded-md border bg-card p-1">
          {(
            [
              ['budgets', 'Project Budgets'],
              ['billing', 'Billing Configs'],
              ['expenses', 'Expenses'],
              ['invoices', 'Invoices'],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              variant={tab === key ? 'default' : 'ghost'}
              onClick={() => setTab(key)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>

      {activeError instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {activeError.message}
        </div>
      )}

      {tab === 'budgets' && (
        <div className="space-y-4">
          {canManage && (
            <Card>
              <CardHeader>
                <CardTitle>Set Project Budget</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveBudget.mutate();
                  }}
                >
                  <Select
                    className="min-w-[200px] flex-1"
                    required
                    value={budgetProjectId}
                    onChange={(e) => setBudgetProjectId(e.target.value)}
                  >
                    <option value="">Select project...</option>
                    {projectsQuery.data?.data.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.projectCode} • {p.name}
                      </option>
                    ))}
                  </Select>
                  <Input
                    className="w-36"
                    type="number"
                    min={0}
                    placeholder="Budget Hours"
                    value={budgetHours}
                    onChange={(e) => setBudgetHours(e.target.value)}
                  />
                  <Input
                    className="w-40"
                    type="number"
                    min={0}
                    placeholder="Budget Amount"
                    value={budgetAmount}
                    onChange={(e) => setBudgetAmount(e.target.value)}
                  />
                  <Button type="submit">Save Budget</Button>
                </form>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="pt-5">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4">Project</th>
                    <th className="py-2 pr-4">Hours (Actual / Budget)</th>
                    <th className="py-2 pr-4">Expenses / Cap</th>
                    <th className="py-2 pr-4">Alert</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {budgetsQuery.data?.data.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 pr-4 font-medium">
                        {b.projectCode} • {b.projectName}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs">
                        {b.actualHours}h / {b.budgetedHours ?? '—'}h
                        {b.hoursUtilizationPct !== null ? ` (${b.hoursUtilizationPct}%)` : ''}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs">
                        {b.currency} {b.actualExpenses} / {b.budgetedAmount ?? '—'}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge variant={b.thresholdExceeded ? 'warning' : 'success'}>
                          {b.thresholdExceeded ? `>= ${b.alertThresholdPct}%` : 'Within Cap'}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'billing' && (
        <div className="space-y-4">
          {canManage && (
            <Card>
              <CardHeader>
                <CardTitle>Configure Billing Structure</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveBilling.mutate();
                  }}
                >
                  <Select
                    className="min-w-[200px] flex-1"
                    value={billingProjectId}
                    onChange={(e) => setBillingProjectId(e.target.value)}
                  >
                    <option value="">Organization Default Template</option>
                    {projectsQuery.data?.data.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.projectCode} • {p.name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    className="w-44"
                    value={billingModel}
                    onChange={(e) => setBillingModel(e.target.value as BillingModel)}
                  >
                    {Object.values(BillingModel).map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                  <Input
                    className="w-36"
                    type="number"
                    min={0}
                    placeholder="Hourly Rate"
                    value={hourlyRate}
                    onChange={(e) => setHourlyRate(e.target.value)}
                  />
                  <Button type="submit">Save Config</Button>
                </form>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="pt-5">
              <div className="divide-y text-sm">
                {billingQuery.data?.data.map((cfg) => (
                  <div key={cfg.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <div className="font-medium">
                        {cfg.project
                          ? `${cfg.project.projectCode} • ${cfg.project.name}`
                          : 'Organization Default'}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Currency: {cfg.currency} • Hourly Rate: {cfg.defaultHourlyRate ?? '—'}
                      </div>
                    </div>
                    <Badge variant="outline">{cfg.billingModel}</Badge>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'expenses' && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Record Expense</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                className="flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  createExpense.mutate();
                }}
              >
                <Input
                  className="w-32"
                  required
                  value={expCategory}
                  onChange={(e) => setExpCategory(e.target.value)}
                />
                <Input
                  className="min-w-[180px] flex-1"
                  required
                  placeholder="Expense description"
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                />
                <Input
                  className="w-32"
                  type="number"
                  min={1}
                  step="0.01"
                  required
                  placeholder="Amount"
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                />
                <Input
                  className="w-36"
                  type="date"
                  required
                  value={expDate}
                  onChange={(e) => setExpDate(e.target.value)}
                />
                <Button type="submit">Record</Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <div className="divide-y text-sm">
                {expensesQuery.data?.data.map((exp) => (
                  <div
                    key={exp.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  >
                    <div>
                      <div className="font-medium">
                        {exp.category}: {exp.description}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {exp.incurredBy.fullName} • {exp.expenseDate.slice(0, 10)} • {exp.currency}{' '}
                        {exp.amount}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{exp.status}</Badge>
                      {canManage && exp.status === ExpenseStatus.RECORDED && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            updateExpenseStatus.mutate({
                              id: exp.id,
                              status: ExpenseStatus.APPROVED,
                            })
                          }
                        >
                          Approve
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'invoices' && (
        <div className="space-y-4">
          {canManage && (
            <Card>
              <CardHeader>
                <CardTitle>Create Invoice Draft / Issued</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    createInvoice.mutate();
                  }}
                >
                  <Input
                    className="w-36"
                    required
                    placeholder="INV-2026-001"
                    value={invNumber}
                    onChange={(e) => setInvNumber(e.target.value)}
                  />
                  <Select
                    className="min-w-[180px] flex-1"
                    required
                    value={invClientId}
                    onChange={(e) => setInvClientId(e.target.value)}
                  >
                    <option value="">Select client...</option>
                    {clientsQuery.data?.data.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.clientCode} • {c.name}
                      </option>
                    ))}
                  </Select>
                  <Input
                    className="w-36"
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    placeholder="Subtotal"
                    value={invAmount}
                    onChange={(e) => setInvAmount(e.target.value)}
                  />
                  <Button type="submit">Create Invoice</Button>
                </form>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="pt-5">
              <div className="divide-y text-sm">
                {invoicesQuery.data?.data.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <div className="font-medium">
                        {inv.invoiceNumber} — {inv.client.name}
                      </div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {inv.currency} {inv.totalAmount} • {inv.payments.length} payment(s)
                      </div>
                    </div>
                    <Badge variant={inv.status === InvoiceStatus.PAID ? 'success' : 'outline'}>
                      {inv.status}
                    </Badge>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
