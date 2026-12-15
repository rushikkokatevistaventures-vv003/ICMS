import { PERMISSIONS, ProjectStatus, RoleCode } from '@icms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthContext';
import { orgApi } from '@/features/organization/org.api';
import { projectsApi } from '../projects.api';

export function ProjectDetailPage() {
  const { id = '' } = useParams();
  const { user, hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const [memberEmpId, setMemberEmpId] = React.useState('');
  const [memberRole, setMemberRole] = React.useState('DEVELOPER');
  const [milestoneTitle, setMilestoneTitle] = React.useState('');
  const [deliverableTitle, setDeliverableTitle] = React.useState('');
  const [docTitle, setDocTitle] = React.useState('');
  const [docUrl, setDocUrl] = React.useState('');

  const projectQuery = useQuery({
    queryKey: ['project', id],
    queryFn: () => projectsApi.getProject(id),
    enabled: Boolean(id),
  });

  const project = projectQuery.data?.data;
  const canManage =
    Boolean(user?.roles.includes(RoleCode.SUPER_ADMIN)) ||
    Boolean(
      project &&
      user?.employeeId === project.projectManager.id &&
      hasPermission(PERMISSIONS.PROJECTS_UPDATE),
    );

  const employeesQuery = useQuery({
    queryKey: ['employees', 'member-picker'],
    queryFn: () => orgApi.listEmployees({}),
    enabled: canManage,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['project', id] });

  const statusMutation = useMutation({
    mutationFn: (status: ProjectStatus) => projectsApi.updateProject(id, { status }),
    onSuccess: refresh,
  });

  const addMemberMutation = useMutation({
    mutationFn: () =>
      projectsApi.addMember(id, { employeeId: memberEmpId, projectRole: memberRole }),
    onSuccess: () => {
      setMemberEmpId('');
      void refresh();
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: (memberId: string) => projectsApi.removeMember(id, memberId),
    onSuccess: refresh,
  });

  const addMilestoneMutation = useMutation({
    mutationFn: () => projectsApi.createMilestone(id, { title: milestoneTitle }),
    onSuccess: () => {
      setMilestoneTitle('');
      void refresh();
    },
  });

  const addDeliverableMutation = useMutation({
    mutationFn: () => projectsApi.createDeliverable(id, { title: deliverableTitle }),
    onSuccess: () => {
      setDeliverableTitle('');
      void refresh();
    },
  });

  const addDocMutation = useMutation({
    mutationFn: () =>
      projectsApi.addDocumentLink(id, { title: docTitle, docType: 'LINK', externalUrl: docUrl }),
    onSuccess: () => {
      setDocTitle('');
      setDocUrl('');
      void refresh();
    },
  });

  if (projectQuery.isLoading)
    return <div className="text-sm text-muted-foreground">Loading project...</div>;
  if (!project)
    return <div className="text-sm text-rose-600">Project not found or access denied.</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/projects" className="text-xs text-primary hover:underline">
            ← Back to Projects
          </Link>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
            <Badge variant="outline" className="font-mono">
              {project.projectCode}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            PM: {project.projectManager.fullName} • Client: {project.client?.name ?? 'Internal'} •{' '}
            Est: {project.estimatedHours ?? '—'}h / Actual: {project.actualHours}h
          </p>
        </div>

        {canManage ? (
          <Select
            className="w-44"
            value={project.status}
            onChange={(e) => statusMutation.mutate(e.target.value as ProjectStatus)}
          >
            {Object.values(ProjectStatus).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        ) : (
          <Badge variant="outline">{project.status}</Badge>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Team Allocation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {canManage && (
              <form
                className="flex flex-wrap gap-2 border-b pb-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  addMemberMutation.mutate();
                }}
              >
                <Select
                  className="flex-1"
                  required
                  value={memberEmpId}
                  onChange={(e) => setMemberEmpId(e.target.value)}
                >
                  <option value="">Select employee...</option>
                  {employeesQuery.data?.data.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.fullName} ({e.employeeCode})
                    </option>
                  ))}
                </Select>
                <Input
                  className="w-32"
                  value={memberRole}
                  onChange={(e) => setMemberRole(e.target.value)}
                />
                <Button type="submit" size="sm" disabled={addMemberMutation.isPending}>
                  Assign
                </Button>
              </form>
            )}
            <div className="divide-y text-sm">
              {project.members.map((m) => (
                <div key={m.id} className="flex items-center justify-between py-2">
                  <div>
                    <div className="font-medium">{m.employee.fullName}</div>
                    <div className="text-xs text-muted-foreground">
                      {m.projectRole}
                      {m.allocationPercent ? ` • ${m.allocationPercent}%` : ''}
                    </div>
                  </div>
                  {canManage && m.employeeId !== project.projectManager.id && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => removeMemberMutation.mutate(m.id)}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Milestones & Deliverables</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {canManage && (
              <div className="space-y-2 border-b pb-4">
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addMilestoneMutation.mutate();
                  }}
                >
                  <Input
                    required
                    placeholder="New Milestone Title"
                    value={milestoneTitle}
                    onChange={(e) => setMilestoneTitle(e.target.value)}
                  />
                  <Button type="submit" size="sm">
                    + Milestone
                  </Button>
                </form>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addDeliverableMutation.mutate();
                  }}
                >
                  <Input
                    required
                    placeholder="New Deliverable Title"
                    value={deliverableTitle}
                    onChange={(e) => setDeliverableTitle(e.target.value)}
                  />
                  <Button type="submit" size="sm" variant="outline">
                    + Deliverable
                  </Button>
                </form>
              </div>
            )}

            <div className="space-y-3 text-sm">
              <div>
                <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                  Milestones ({project.milestones.length})
                </div>
                {project.milestones.map((ms) => (
                  <div key={ms.id} className="flex items-center justify-between py-1">
                    <span>{ms.title}</span>
                    <Badge variant="outline">{ms.status}</Badge>
                  </div>
                ))}
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                  Deliverables ({project.deliverables.length})
                </div>
                {project.deliverables.map((d) => (
                  <div key={d.id} className="flex items-center justify-between py-1">
                    <span>{d.title}</span>
                    <Badge variant="secondary">{d.status}</Badge>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Project Documentation</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {canManage && (
            <form
              className="flex flex-wrap gap-2 border-b pb-4"
              onSubmit={(e) => {
                e.preventDefault();
                addDocMutation.mutate();
              }}
            >
              <Input
                className="flex-1"
                required
                placeholder="Document Title"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
              />
              <Input
                className="flex-1"
                type="url"
                required
                placeholder="https://..."
                value={docUrl}
                onChange={(e) => setDocUrl(e.target.value)}
              />
              <Button type="submit" size="sm">
                Attach Link
              </Button>
            </form>
          )}
          <div className="divide-y text-sm">
            {project.documents.map((doc) => (
              <div key={doc.id} className="flex items-center justify-between py-2">
                <div>
                  <span className="font-medium">{doc.title}</span>{' '}
                  <Badge variant="outline">{doc.docType}</Badge>
                </div>
                {doc.externalUrl && (
                  <a
                    href={doc.externalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-primary hover:underline"
                  >
                    Open Link
                  </a>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
