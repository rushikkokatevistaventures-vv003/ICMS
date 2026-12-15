import { ClientStatus, InteractionType, LeadStage, PERMISSIONS } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { ApiError } from '@/lib/api-client';
import { crmApi } from '../crm.api';

export function CrmPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission(PERMISSIONS.CRM_MANAGE);

  const [tab, setTab] = React.useState<'leads' | 'clients' | 'interactions'>('leads');
  const [leadTitle, setLeadTitle] = React.useState('');
  const [leadCompany, setLeadCompany] = React.useState('');
  const [leadContact, setLeadContact] = React.useState('');
  const [clientCode, setClientCode] = React.useState('');
  const [clientName, setClientName] = React.useState('');

  const [convertTargetId, setConvertTargetId] = React.useState<string | null>(null);
  const [convertCode, setConvertCode] = React.useState('');

  const leadsQuery = useQuery({
    queryKey: ['crm', 'leads'],
    queryFn: () => crmApi.listLeads(),
  });
  const clientsQuery = useQuery({
    queryKey: ['crm', 'clients'],
    queryFn: () => crmApi.listClients(),
  });
  const interactionsQuery = useQuery({
    queryKey: ['crm', 'interactions'],
    queryFn: () => crmApi.listInteractions(),
  });

  const createLeadMutation = useMutation({
    mutationFn: () =>
      crmApi.createLead({
        title: leadTitle,
        companyName: leadCompany,
        ...(leadContact ? { contactName: leadContact } : {}),
      }),
    onSuccess: () => {
      setLeadTitle('');
      setLeadCompany('');
      setLeadContact('');
      void queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] });
    },
  });

  const updateStageMutation = useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: LeadStage }) =>
      crmApi.updateLeadStage(id, stage),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] }),
  });

  const convertMutation = useMutation({
    mutationFn: () => crmApi.convertLead(convertTargetId!, { clientCode: convertCode }),
    onSuccess: () => {
      setConvertTargetId(null);
      setConvertCode('');
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });

  const createClientMutation = useMutation({
    mutationFn: () =>
      crmApi.createClient({ clientCode, name: clientName, status: ClientStatus.ACTIVE }),
    onSuccess: () => {
      setClientCode('');
      setClientName('');
      void queryClient.invalidateQueries({ queryKey: ['crm', 'clients'] });
    },
  });

  const completeFollowUpMutation = useMutation({
    mutationFn: (id: string) => crmApi.completeFollowUp(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['crm', 'interactions'] }),
  });

  const err = createLeadMutation.error ?? convertMutation.error ?? createClientMutation.error;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Client Relationship Management</h1>
          <p className="text-sm text-muted-foreground">
            Manage prospects, convert leads into active clients, and track interactions.
          </p>
        </div>
        <div className="flex gap-1 rounded-md border bg-card p-1">
          {(['leads', 'clients', 'interactions'] as const).map((t) => (
            <Button
              key={t}
              size="sm"
              variant={tab === t ? 'default' : 'ghost'}
              onClick={() => setTab(t)}
            >
              {t === 'leads' ? 'Leads' : t === 'clients' ? 'Clients' : 'Interactions'}
            </Button>
          ))}
        </div>
      </div>

      {err instanceof ApiError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {err.message}
        </div>
      )}

      {tab === 'leads' && (
        <div className="space-y-4">
          {canManage && (
            <Card>
              <CardHeader>
                <CardTitle>Add Lead / Prospect</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    createLeadMutation.mutate();
                  }}
                >
                  <Input
                    className="min-w-[180px] flex-1"
                    required
                    placeholder="Opportunity Title"
                    value={leadTitle}
                    onChange={(e) => setLeadTitle(e.target.value)}
                  />
                  <Input
                    className="min-w-[160px] flex-1"
                    required
                    placeholder="Company Name"
                    value={leadCompany}
                    onChange={(e) => setLeadCompany(e.target.value)}
                  />
                  <Input
                    className="min-w-[150px] flex-1"
                    placeholder="Primary Contact"
                    value={leadContact}
                    onChange={(e) => setLeadContact(e.target.value)}
                  />
                  <Button type="submit" disabled={createLeadMutation.isPending}>
                    + Add Lead
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          {convertTargetId && (
            <Card className="border-primary/40">
              <CardHeader>
                <CardTitle>Convert Lead to Client</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    convertMutation.mutate();
                  }}
                >
                  <Input
                    className="w-48"
                    required
                    placeholder="Client Code (CLI-0001)"
                    value={convertCode}
                    onChange={(e) => setConvertCode(e.target.value)}
                  />
                  <Button type="submit" disabled={convertMutation.isPending}>
                    Confirm Convert
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setConvertTargetId(null)}>
                    Cancel
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="pt-5">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-4">Opportunity</th>
                      <th className="py-2 pr-4">Company</th>
                      <th className="py-2 pr-4">Stage</th>
                      <th className="py-2 pr-4">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {leadsQuery.data?.data.map((lead) => (
                      <tr key={lead.id}>
                        <td className="py-2.5 pr-4 font-medium">{lead.title}</td>
                        <td className="py-2.5 pr-4">
                          <div>{lead.companyName}</div>
                          {lead.contactName && (
                            <div className="text-xs text-muted-foreground">{lead.contactName}</div>
                          )}
                        </td>
                        <td className="py-2.5 pr-4">
                          {canManage && !lead.convertedClient ? (
                            <Select
                              className="h-8 w-40"
                              value={lead.stage}
                              onChange={(e) =>
                                updateStageMutation.mutate({
                                  id: lead.id,
                                  stage: e.target.value as LeadStage,
                                })
                              }
                            >
                              {Object.values(LeadStage).map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </Select>
                          ) : (
                            <Badge variant={lead.stage === LeadStage.WON ? 'success' : 'outline'}>
                              {lead.stage}
                            </Badge>
                          )}
                        </td>
                        <td className="py-2.5 pr-4">
                          {lead.convertedClient ? (
                            <Link
                              to={`/crm/clients/${lead.convertedClient.id}`}
                              className="text-xs font-medium text-primary hover:underline"
                            >
                              Client: {lead.convertedClient.clientCode}
                            </Link>
                          ) : (
                            canManage && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setConvertTargetId(lead.id)}
                              >
                                Convert to Client
                              </Button>
                            )
                          )}
                        </td>
                      </tr>
                    ))}
                    {(leadsQuery.data?.data.length ?? 0) === 0 && (
                      <tr>
                        <td colSpan={4} className="py-8 text-center text-muted-foreground">
                          No leads recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'clients' && (
        <div className="space-y-4">
          {canManage && (
            <Card>
              <CardHeader>
                <CardTitle>Add Client Directly</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    createClientMutation.mutate();
                  }}
                >
                  <Input
                    className="w-40"
                    required
                    placeholder="CLI-0001"
                    value={clientCode}
                    onChange={(e) => setClientCode(e.target.value)}
                  />
                  <Input
                    className="min-w-[200px] flex-1"
                    required
                    placeholder="Client Organization Name"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                  />
                  <Button type="submit" disabled={createClientMutation.isPending}>
                    + Add Client
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="pt-5">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-4">Code</th>
                      <th className="py-2 pr-4">Client Name</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 pr-4">Projects</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {clientsQuery.data?.data.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 pr-4 font-mono text-xs">{c.clientCode}</td>
                        <td className="py-2.5 pr-4">
                          <Link
                            to={`/crm/clients/${c.id}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {c.name}
                          </Link>
                        </td>
                        <td className="py-2.5 pr-4">
                          <Badge
                            variant={c.status === ClientStatus.ACTIVE ? 'success' : 'secondary'}
                          >
                            {c.status}
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-4">{c._count?.projects ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'interactions' && (
        <Card>
          <CardHeader>
            <CardTitle>Interaction History & Follow-ups</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y text-sm">
              {interactionsQuery.data?.data.map((i) => (
                <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <div className="flex items-center gap-2 font-medium">
                      <Badge variant="outline">{i.type as InteractionType}</Badge>
                      <span>{i.subject}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{i.summary}</p>
                    {i.followUpAt && (
                      <div className="mt-1 text-xs text-amber-700">
                        Follow-up:{' '}
                        {new Date(i.followUpAt).toLocaleDateString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                        })}{' '}
                        {i.followUpCompleted ? '(Completed)' : '(Pending)'}
                      </div>
                    )}
                  </div>
                  {canManage && i.followUpAt && !i.followUpCompleted && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => completeFollowUpMutation.mutate(i.id)}
                    >
                      Mark Done
                    </Button>
                  )}
                </div>
              ))}
              {(interactionsQuery.data?.data.length ?? 0) === 0 && (
                <p className="py-6 text-center text-muted-foreground">No interactions logged.</p>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
