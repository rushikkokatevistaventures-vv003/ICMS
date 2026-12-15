import { InteractionType, PERMISSIONS } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { crmApi } from '../crm.api';

export function ClientDetailPage() {
  const { id = '' } = useParams();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission(PERMISSIONS.CRM_MANAGE);

  const [contactName, setContactName] = React.useState('');
  const [contactEmail, setContactEmail] = React.useState('');
  const [interactionSubject, setInteractionSubject] = React.useState('');
  const [interactionSummary, setInteractionSummary] = React.useState('');
  const [interactionType, setInteractionType] = React.useState<InteractionType>(
    InteractionType.MEETING,
  );

  const clientQuery = useQuery({
    queryKey: ['crm', 'client', id],
    queryFn: () => crmApi.getClient(id),
    enabled: Boolean(id),
  });

  const addContactMutation = useMutation({
    mutationFn: () =>
      crmApi.addContact(id, {
        fullName: contactName,
        ...(contactEmail ? { email: contactEmail } : {}),
      }),
    onSuccess: () => {
      setContactName('');
      setContactEmail('');
      void queryClient.invalidateQueries({ queryKey: ['crm', 'client', id] });
    },
  });

  const addInteractionMutation = useMutation({
    mutationFn: () =>
      crmApi.createInteraction({
        clientId: id,
        type: interactionType,
        subject: interactionSubject,
        summary: interactionSummary,
      }),
    onSuccess: () => {
      setInteractionSubject('');
      setInteractionSummary('');
      void queryClient.invalidateQueries({ queryKey: ['crm', 'client', id] });
    },
  });

  const client = clientQuery.data?.data;
  if (clientQuery.isLoading)
    return <div className="text-sm text-muted-foreground">Loading client...</div>;
  if (!client) return <div className="text-sm text-rose-600">Client not found.</div>;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/crm" className="text-xs text-primary hover:underline">
          ← Back to CRM
        </Link>
        <div className="mt-1 flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{client.name}</h1>
          <Badge variant="outline" className="font-mono">
            {client.clientCode}
          </Badge>
          <Badge variant={client.status === 'ACTIVE' ? 'success' : 'secondary'}>
            {client.status}
          </Badge>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Client Contacts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {canManage && (
              <form
                className="flex flex-wrap gap-2 border-b pb-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  addContactMutation.mutate();
                }}
              >
                <Input
                  className="flex-1"
                  required
                  placeholder="Contact Name"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                />
                <Input
                  className="flex-1"
                  type="email"
                  placeholder="Email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                />
                <Button type="submit" size="sm" disabled={addContactMutation.isPending}>
                  Add Contact
                </Button>
              </form>
            )}
            <div className="divide-y text-sm">
              {client.contacts.map((c) => (
                <div key={c.id} className="flex items-center justify-between py-2">
                  <div>
                    <div className="font-medium">
                      {c.fullName} {c.isPrimary && <Badge variant="success">Primary</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {c.email ?? '—'} {c.phone ? `• ${c.phone}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Associated Projects</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y text-sm">
              {client.projects.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2">
                  <Link
                    to={`/projects/${p.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {p.projectCode} • {p.name}
                  </Link>
                  <Badge variant="outline">{p.status}</Badge>
                </div>
              ))}
              {client.projects.length === 0 && (
                <p className="py-4 text-xs text-muted-foreground">No projects linked yet.</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Interactions & Meeting Notes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {canManage && (
            <form
              className="grid gap-2 border-b pb-4 md:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                addInteractionMutation.mutate();
              }}
            >
              <Select
                value={interactionType}
                onChange={(e) => setInteractionType(e.target.value as InteractionType)}
              >
                {Object.values(InteractionType).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
              <Input
                required
                placeholder="Subject"
                value={interactionSubject}
                onChange={(e) => setInteractionSubject(e.target.value)}
              />
              <Input
                required
                placeholder="Summary / Meeting notes"
                value={interactionSummary}
                onChange={(e) => setInteractionSummary(e.target.value)}
              />
              <Button type="submit" disabled={addInteractionMutation.isPending}>
                Log Interaction
              </Button>
            </form>
          )}
          <div className="divide-y text-sm">
            {client.interactions.map((i) => (
              <div key={i.id} className="py-2.5">
                <div className="flex items-center gap-2 font-medium">
                  <Badge variant="outline">{i.type}</Badge>
                  <span>{i.subject}</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{i.summary}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
