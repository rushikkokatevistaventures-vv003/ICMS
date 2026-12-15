import { ClientStatus, InteractionType, LeadStage } from '@icms/shared';
import { apiFetch } from '@/lib/api-client';

export interface LeadItem {
  id: string;
  title: string;
  companyName: string;
  contactName: string | null;
  contactEmail: string | null;
  stage: LeadStage;
  estimatedValue: string | null;
  currency: string;
  requirementsSummary: string | null;
  owner?: { id: string; employeeCode: string; fullName: string } | null;
  convertedClient?: { id: string; clientCode: string; name: string } | null;
}

export interface ClientItem {
  id: string;
  clientCode: string;
  name: string;
  industry: string | null;
  website: string | null;
  status: ClientStatus;
  notes: string | null;
  accountOwner?: { id: string; employeeCode: string; fullName: string } | null;
  _count?: { contacts: number; projects: number };
}

export interface ClientContactItem {
  id: string;
  fullName: string;
  roleTitle: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
  isActive: boolean;
}

export interface InteractionItem {
  id: string;
  type: InteractionType;
  subject: string;
  summary: string;
  occurredAt: string;
  followUpAt: string | null;
  followUpCompleted: boolean;
  client?: { id: string; clientCode: string; name: string } | null;
  lead?: { id: string; title: string; companyName: string } | null;
  recordedBy?: { id: string; fullName: string };
}

export interface ClientDetail extends ClientItem {
  contacts: ClientContactItem[];
  projects: Array<{
    id: string;
    projectCode: string;
    name: string;
    status: string;
    deadline: string | null;
  }>;
  interactions: InteractionItem[];
}

export const crmApi = {
  listLeads: (stage?: string) =>
    apiFetch<LeadItem[]>(`/crm/leads${stage ? `?stage=${stage}` : ''}`),
  createLead: (payload: {
    title: string;
    companyName: string;
    contactName?: string;
    contactEmail?: string;
    requirementsSummary?: string;
  }) => apiFetch<LeadItem>('/crm/leads', { method: 'POST', body: JSON.stringify(payload) }),
  updateLeadStage: (id: string, stage: LeadStage) =>
    apiFetch<LeadItem>(`/crm/leads/${id}`, { method: 'PATCH', body: JSON.stringify({ stage }) }),
  convertLead: (id: string, payload: { clientCode: string; industry?: string }) =>
    apiFetch<ClientItem>(`/crm/leads/${id}/convert`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listClients: (status?: string) =>
    apiFetch<ClientItem[]>(`/crm/clients${status ? `?status=${status}` : ''}`),
  getClient: (id: string) => apiFetch<ClientDetail>(`/crm/clients/${id}`),
  createClient: (payload: {
    clientCode: string;
    name: string;
    industry?: string;
    status?: ClientStatus;
  }) => apiFetch<ClientItem>('/crm/clients', { method: 'POST', body: JSON.stringify(payload) }),
  addContact: (
    clientId: string,
    payload: { fullName: string; roleTitle?: string; email?: string; isPrimary?: boolean },
  ) =>
    apiFetch<ClientContactItem>(`/crm/clients/${clientId}/contacts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listInteractions: (pendingOnly = false) =>
    apiFetch<InteractionItem[]>(`/crm/interactions${pendingOnly ? '?pendingFollowUp=true' : ''}`),
  createInteraction: (payload: {
    clientId?: string;
    leadId?: string;
    type: InteractionType;
    subject: string;
    summary: string;
    followUpAt?: string;
  }) =>
    apiFetch<InteractionItem>('/crm/interactions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  completeFollowUp: (id: string) =>
    apiFetch<InteractionItem>(`/crm/interactions/${id}/complete-followup`, { method: 'PATCH' }),
};
