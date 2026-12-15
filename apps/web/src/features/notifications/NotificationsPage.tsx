import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiFetch } from '@/lib/api-client';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  linkPath: string | null;
  isRead: boolean;
  createdAt: string;
}

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const notifQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<{ items: NotificationItem[]; unreadCount: number }>('/notifications'),
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiFetch('/notifications/read-all', { method: 'PATCH' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markOneMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const items = notifQuery.data?.data.items ?? [];
  const unread = notifQuery.data?.data.unreadCount ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
          <p className="text-sm text-muted-foreground">{unread} unread alerts</p>
        </div>
        {unread > 0 && (
          <Button variant="outline" size="sm" onClick={() => markAllMutation.mutate()}>
            Mark all read
          </Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Inbox</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="divide-y text-sm">
            {items.map((n) => (
              <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <div className="flex items-center gap-2 font-medium">
                    {!n.isRead && <Badge variant="default">New</Badge>}
                    <span>{n.title}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{n.message}</p>
                  {n.linkPath && (
                    <Link to={n.linkPath} className="text-xs text-primary hover:underline">
                      Open →
                    </Link>
                  )}
                </div>
                {!n.isRead && (
                  <Button variant="ghost" size="sm" onClick={() => markOneMutation.mutate(n.id)}>
                    Mark read
                  </Button>
                )}
              </div>
            ))}
            {items.length === 0 && (
              <p className="py-6 text-center text-muted-foreground">No notifications yet.</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
