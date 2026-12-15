import { EmploymentType, PERMISSIONS } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { API_BASE_URL } from '@/lib/api-client';
import { orgApi } from '../org.api';

export function EmployeeDetailPage() {
  const { id = '' } = useParams();
  const { user, hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const canViewPrivate =
    user?.employeeId === id || hasPermission(PERMISSIONS.EMPLOYEES_READ_PRIVATE);
  const canManageContracts = hasPermission(PERMISSIONS.CONTRACTS_MANAGE);
  const canUploadDocs = hasPermission(PERMISSIONS.EMPLOYEE_DOCS_MANAGE);

  const [contractTitle, setContractTitle] = React.useState('');
  const [contractStart, setContractStart] = React.useState('2026-12-14');
  const [docCategory, setDocCategory] = React.useState('OFFER_LETTER');
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);

  const employeeQuery = useQuery({
    queryKey: ['employee', id],
    queryFn: () => orgApi.getEmployee(id),
    enabled: Boolean(id),
  });

  const contractsQuery = useQuery({
    queryKey: ['employee', id, 'contracts'],
    queryFn: () => orgApi.listContracts(id),
    enabled: Boolean(id) && canViewPrivate,
  });

  const docsQuery = useQuery({
    queryKey: ['employee', id, 'documents'],
    queryFn: () => orgApi.listDocuments(id),
    enabled: Boolean(id) && canViewPrivate,
  });

  const contractMutation = useMutation({
    mutationFn: () =>
      orgApi.createContract(id, {
        contractType: employeeQuery.data?.data.employmentType ?? EmploymentType.FULL_TIME,
        title: contractTitle,
        startDate: contractStart,
      }),
    onSuccess: () => {
      setContractTitle('');
      void queryClient.invalidateQueries({ queryKey: ['employee', id, 'contracts'] });
    },
  });

  const uploadMutation = useMutation({
    mutationFn: () => orgApi.uploadDocument(id, docCategory, selectedFile!),
    onSuccess: () => {
      setSelectedFile(null);
      void queryClient.invalidateQueries({ queryKey: ['employee', id, 'documents'] });
    },
  });

  const emp = employeeQuery.data?.data;

  if (employeeQuery.isLoading) {
    return <div className="text-sm text-muted-foreground">Loading employee profile...</div>;
  }

  if (!emp) {
    return <div className="text-sm text-rose-600">Employee record not found.</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Link to="/organization" className="text-xs text-primary hover:underline">
            ← Back to Directory
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{emp.fullName}</h1>
          <div className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            <span className="font-mono">{emp.employeeCode}</span>
            <span>•</span>
            <span>{emp.workEmail}</span>
            <Badge variant="outline">{emp.employmentType}</Badge>
            <Badge variant={emp.employmentStatus === 'ACTIVE' ? 'success' : 'secondary'}>
              {emp.employmentStatus}
            </Badge>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Profile Details</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm sm:grid-cols-2 md:grid-cols-3">
          <div>
            <div className="text-xs text-muted-foreground">Department</div>
            <div className="font-medium">{emp.department?.name ?? '—'}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Designation</div>
            <div className="font-medium">{emp.designation?.title ?? '—'}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Joining Date</div>
            <div className="font-medium">{emp.joiningDate.slice(0, 10)}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Reporting Manager</div>
            <div className="font-medium">{emp.reportingManager?.fullName ?? '—'}</div>
          </div>
          {canViewPrivate && (
            <>
              <div>
                <div className="text-xs text-muted-foreground">Phone</div>
                <div className="font-medium">{emp.phone ?? '—'}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Personal Email</div>
                <div className="font-medium">{emp.personalEmail ?? '—'}</div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {canViewPrivate && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Contracts & Engagements</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {canManageContracts && (
                <form
                  className="flex flex-wrap gap-2 border-b pb-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    contractMutation.mutate();
                  }}
                >
                  <Input
                    className="flex-1"
                    required
                    placeholder="Contract title"
                    value={contractTitle}
                    onChange={(e) => setContractTitle(e.target.value)}
                  />
                  <Input
                    type="date"
                    className="w-40"
                    required
                    value={contractStart}
                    onChange={(e) => setContractStart(e.target.value)}
                  />
                  <Button type="submit" size="sm" disabled={contractMutation.isPending}>
                    Add Contract
                  </Button>
                </form>
              )}
              <div className="divide-y text-sm">
                {contractsQuery.data?.data.map((c) => (
                  <div key={c.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <div className="font-medium">{c.title}</div>
                      <div className="text-xs text-muted-foreground">
                        {c.contractType} • {c.startDate.slice(0, 10)}
                        {c.endDate ? ` to ${c.endDate.slice(0, 10)}` : ' (Ongoing)'}
                      </div>
                    </div>
                    <Badge variant={c.status === 'ACTIVE' ? 'success' : 'secondary'}>
                      {c.status}
                    </Badge>
                  </div>
                ))}
                {(contractsQuery.data?.data.length ?? 0) === 0 && (
                  <p className="py-4 text-xs text-muted-foreground">No contracts recorded.</p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Employment Documents</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {canUploadDocs && (
                <form
                  className="space-y-2 border-b pb-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (selectedFile) uploadMutation.mutate();
                  }}
                >
                  <div className="flex flex-wrap gap-2">
                    <Select
                      className="w-40"
                      value={docCategory}
                      onChange={(e) => setDocCategory(e.target.value)}
                    >
                      <option value="OFFER_LETTER">OFFER_LETTER</option>
                      <option value="ID_PROOF">ID_PROOF</option>
                      <option value="NDA">NDA</option>
                      <option value="TAX">TAX</option>
                      <option value="OTHER">OTHER</option>
                    </Select>
                    <Label className="sr-only" htmlFor="doc-file">
                      Upload file
                    </Label>
                    <Input
                      id="doc-file"
                      type="file"
                      className="flex-1"
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!selectedFile || uploadMutation.isPending}
                    >
                      Upload
                    </Button>
                  </div>
                </form>
              )}
              <div className="divide-y text-sm">
                {docsQuery.data?.data.map((d) => (
                  <div key={d.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <div className="font-medium">{d.fileName}</div>
                      <div className="text-xs text-muted-foreground">
                        {d.category} • {(d.sizeBytes / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <a
                      href={`${API_BASE_URL}/employees/${id}/documents/${d.id}/download`}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Download
                    </a>
                  </div>
                ))}
                {(docsQuery.data?.data.length ?? 0) === 0 && (
                  <p className="py-4 text-xs text-muted-foreground">No documents uploaded.</p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
