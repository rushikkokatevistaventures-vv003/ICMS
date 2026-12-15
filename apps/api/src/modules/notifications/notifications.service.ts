import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async createNotification(input: {
    recipientUserId: string;
    type: string;
    title: string;
    message: string;
    linkPath?: string;
  }): Promise<void> {
    await this.prisma.notification.create({
      data: {
        recipientUserId: input.recipientUserId,
        type: input.type,
        title: input.title,
        message: input.message,
        linkPath: input.linkPath ?? null,
      },
    });
  }

  async listForUser(userId: string) {
    const [items, unreadCount] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where: { recipientUserId: userId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.notification.count({
        where: { recipientUserId: userId, isRead: false },
      }),
    ]);

    return { items, unreadCount };
  }

  async markRead(userId: string, id: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id, recipientUserId: userId },
    });
    if (!existing) throw new NotFoundException('Notification not found.');

    return this.prisma.notification.update({
      where: { id },
      data: { isRead: true, readAt: existing.readAt ?? new Date() },
    });
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.notification.updateMany({
      where: { recipientUserId: userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { updatedCount: res.count };
  }
}
