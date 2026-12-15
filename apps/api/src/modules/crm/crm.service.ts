import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClientStatus, LeadStage } from '@icms/shared';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  ClientQueryDto,
  ConvertLeadDto,
  CreateClientContactDto,
  CreateClientDto,
  CreateInteractionDto,
  CreateLeadDto,
  InteractionQueryDto,
  LeadQueryDto,
  UpdateClientContactDto,
  UpdateClientDto,
  UpdateLeadDto,
} from './dto/crm.dto';

@Injectable()
export class CrmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertEmployeeActor(actor: AuthContext): string {
    if (!actor.employeeId) {
      throw new BadRequestException({
        code: 'EMPLOYEE_LINK_REQUIRED',
        message: 'Authenticated user must be linked to an employee record.',
      });
    }
    return actor.employeeId;
  }

  // -------------------------------------------------------------------------
  // Leads
  // -------------------------------------------------------------------------

  async listLeads(query: LeadQueryDto) {
    const where: Prisma.LeadWhereInput = {
      ...(query.stage ? { stage: query.stage } : {}),
      ...(query.ownerId ? { ownerId: query.ownerId } : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { companyName: { contains: query.search, mode: 'insensitive' } },
              { contactName: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.lead.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          owner: { select: { id: true, employeeCode: true, fullName: true } },
          convertedClient: { select: { id: true, clientCode: true, name: true } },
        },
      }),
      this.prisma.lead.count({ where }),
    ]);

    return {
      data: items,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
        timestamp: new Date().toISOString(),
      },
    };
  }

  async getLeadById(id: string) {
    const lead = await this.prisma.lead.findUnique({
      where: { id },
      include: {
        owner: { select: { id: true, employeeCode: true, fullName: true } },
        convertedClient: { select: { id: true, clientCode: true, name: true } },
        interactions: {
          orderBy: { occurredAt: 'desc' },
          include: { recordedBy: { select: { id: true, fullName: true } } },
        },
      },
    });
    if (!lead) throw new NotFoundException('Lead not found.');
    return lead;
  }

  async createLead(actor: AuthContext, dto: CreateLeadDto) {
    const lead = await this.prisma.lead.create({
      data: {
        title: dto.title.trim(),
        companyName: dto.companyName.trim(),
        contactName: dto.contactName?.trim() ?? null,
        contactEmail: dto.contactEmail?.trim().toLowerCase() ?? null,
        contactPhone: dto.contactPhone?.trim() ?? null,
        source: dto.source?.trim() ?? null,
        stage: dto.stage ?? LeadStage.NEW,
        estimatedValue: dto.estimatedValue ?? null,
        currency: (dto.currency ?? 'INR').toUpperCase(),
        ownerId: dto.ownerId ?? actor.employeeId ?? null,
        requirementsSummary: dto.requirementsSummary ?? null,
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'CRM_LEAD_CREATED',
      entityType: 'Lead',
      entityId: lead.id,
      afterState: { title: lead.title, companyName: lead.companyName, stage: lead.stage },
    });

    return lead;
  }

  async updateLead(actor: AuthContext, id: string, dto: UpdateLeadDto) {
    const existing = await this.prisma.lead.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Lead not found.');

    const updated = await this.prisma.lead.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.stage !== undefined ? { stage: dto.stage } : {}),
        ...(dto.estimatedValue !== undefined ? { estimatedValue: dto.estimatedValue } : {}),
        ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId } : {}),
        ...(dto.lostReason !== undefined ? { lostReason: dto.lostReason } : {}),
        ...(dto.requirementsSummary !== undefined
          ? { requirementsSummary: dto.requirementsSummary }
          : {}),
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'CRM_LEAD_UPDATED',
      entityType: 'Lead',
      entityId: id,
      beforeState: { stage: existing.stage },
      afterState: { stage: updated.stage },
    });

    return updated;
  }

  async convertLeadToClient(actor: AuthContext, leadId: string, dto: ConvertLeadDto) {
    const lead = await this.prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead) throw new NotFoundException('Lead not found.');
    if (lead.convertedClientId) {
      throw new ConflictException({
        code: 'LEAD_ALREADY_CONVERTED',
        message: 'Lead has already been converted to a client.',
      });
    }

    const clientCode = dto.clientCode.trim().toUpperCase();
    const dupClient = await this.prisma.client.findUnique({ where: { clientCode } });
    if (dupClient) {
      throw new ConflictException({
        code: 'CLIENT_CODE_EXISTS',
        message: 'Client code already exists.',
      });
    }

    const client = await this.prisma.$transaction(async (tx) => {
      const createdClient = await tx.client.create({
        data: {
          clientCode,
          name: lead.companyName,
          industry: dto.industry ?? null,
          status: ClientStatus.ACTIVE,
          accountOwnerId: lead.ownerId ?? actor.employeeId ?? null,
          notes: lead.requirementsSummary,
        },
      });

      if (lead.contactName) {
        await tx.clientContact.create({
          data: {
            clientId: createdClient.id,
            fullName: lead.contactName,
            email: lead.contactEmail,
            phone: lead.contactPhone,
            isPrimary: true,
          },
        });
      }

      await tx.lead.update({
        where: { id: lead.id },
        data: {
          stage: LeadStage.WON,
          convertedClientId: createdClient.id,
        },
      });

      return createdClient;
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'CRM_LEAD_CONVERTED',
      entityType: 'Lead',
      entityId: lead.id,
      afterState: { clientId: client.id, clientCode: client.clientCode },
    });

    return client;
  }

  // -------------------------------------------------------------------------
  // Clients & Contacts
  // -------------------------------------------------------------------------

  async listClients(query: ClientQueryDto) {
    const where: Prisma.ClientWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { clientCode: { contains: query.search, mode: 'insensitive' } },
              { industry: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.client.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          accountOwner: { select: { id: true, employeeCode: true, fullName: true } },
          _count: { select: { contacts: true, projects: true } },
        },
      }),
      this.prisma.client.count({ where }),
    ]);

    return {
      data: items,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
        timestamp: new Date().toISOString(),
      },
    };
  }

  async getClientById(id: string) {
    const client = await this.prisma.client.findUnique({
      where: { id },
      include: {
        accountOwner: { select: { id: true, employeeCode: true, fullName: true } },
        contacts: { orderBy: [{ isPrimary: 'desc' }, { fullName: 'asc' }] },
        projects: {
          orderBy: { createdAt: 'desc' },
          select: { id: true, projectCode: true, name: true, status: true, deadline: true },
        },
        interactions: {
          orderBy: { occurredAt: 'desc' },
          include: { recordedBy: { select: { id: true, fullName: true } } },
        },
      },
    });
    if (!client) throw new NotFoundException('Client not found.');
    return client;
  }

  async createClient(actor: AuthContext, dto: CreateClientDto) {
    const clientCode = dto.clientCode.trim().toUpperCase();
    const existing = await this.prisma.client.findUnique({ where: { clientCode } });
    if (existing) {
      throw new ConflictException({
        code: 'CLIENT_CODE_EXISTS',
        message: 'Client code already exists.',
      });
    }

    const client = await this.prisma.client.create({
      data: {
        clientCode,
        name: dto.name.trim(),
        industry: dto.industry?.trim() ?? null,
        website: dto.website?.trim() ?? null,
        address: dto.address ?? null,
        status: dto.status ?? ClientStatus.PROSPECT,
        accountOwnerId: dto.accountOwnerId ?? actor.employeeId ?? null,
        notes: dto.notes ?? null,
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'CRM_CLIENT_CREATED',
      entityType: 'Client',
      entityId: client.id,
      afterState: { clientCode: client.clientCode, name: client.name },
    });

    return client;
  }

  async updateClient(actor: AuthContext, id: string, dto: UpdateClientDto) {
    const existing = await this.prisma.client.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Client not found.');

    const updated = await this.prisma.client.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.industry !== undefined ? { industry: dto.industry } : {}),
        ...(dto.website !== undefined ? { website: dto.website } : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.accountOwnerId !== undefined ? { accountOwnerId: dto.accountOwnerId } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'CRM_CLIENT_UPDATED',
      entityType: 'Client',
      entityId: id,
      beforeState: { status: existing.status },
      afterState: { status: updated.status },
    });

    return updated;
  }

  async addContact(clientId: string, dto: CreateClientContactDto) {
    const client = await this.prisma.client.findUnique({ where: { id: clientId } });
    if (!client) throw new NotFoundException('Client not found.');

    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.clientContact.updateMany({
          where: { clientId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      return tx.clientContact.create({
        data: {
          clientId,
          fullName: dto.fullName.trim(),
          roleTitle: dto.roleTitle?.trim() ?? null,
          email: dto.email?.trim().toLowerCase() ?? null,
          phone: dto.phone?.trim() ?? null,
          isPrimary: dto.isPrimary ?? false,
        },
      });
    });
  }

  async updateContact(clientId: string, contactId: string, dto: UpdateClientContactDto) {
    const contact = await this.prisma.clientContact.findFirst({
      where: { id: contactId, clientId },
    });
    if (!contact) throw new NotFoundException('Client contact not found.');

    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.clientContact.updateMany({
          where: { clientId, id: { not: contactId }, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      return tx.clientContact.update({
        where: { id: contactId },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
          ...(dto.roleTitle !== undefined ? { roleTitle: dto.roleTitle } : {}),
          ...(dto.email !== undefined
            ? { email: dto.email ? dto.email.trim().toLowerCase() : null }
            : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
          ...(dto.isPrimary !== undefined ? { isPrimary: dto.isPrimary } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
    });
  }

  // -------------------------------------------------------------------------
  // Interactions & Follow-ups
  // -------------------------------------------------------------------------

  listInteractions(query: InteractionQueryDto) {
    return this.prisma.interaction.findMany({
      where: {
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.leadId ? { leadId: query.leadId } : {}),
        ...(query.type ? { type: query.type } : {}),
        ...(query.pendingFollowUp === 'true'
          ? { followUpAt: { not: null }, followUpCompleted: false }
          : {}),
      },
      orderBy: { occurredAt: 'desc' },
      include: {
        client: { select: { id: true, clientCode: true, name: true } },
        lead: { select: { id: true, title: true, companyName: true } },
        clientContact: { select: { id: true, fullName: true } },
        recordedBy: { select: { id: true, employeeCode: true, fullName: true } },
      },
    });
  }

  async createInteraction(actor: AuthContext, dto: CreateInteractionDto) {
    const recordedById = this.assertEmployeeActor(actor);

    if (!dto.clientId && !dto.leadId) {
      throw new BadRequestException({
        code: 'INTERACTION_TARGET_REQUIRED',
        message: 'Either clientId or leadId must be specified.',
      });
    }

    return this.prisma.interaction.create({
      data: {
        clientId: dto.clientId ?? null,
        leadId: dto.leadId ?? null,
        clientContactId: dto.clientContactId ?? null,
        type: dto.type,
        subject: dto.subject.trim(),
        summary: dto.summary,
        occurredAt: dto.occurredAt ? new Date(dto.occurredAt) : new Date(),
        followUpAt: dto.followUpAt ? new Date(dto.followUpAt) : null,
        recordedById,
      },
    });
  }

  async completeFollowUp(id: string) {
    const existing = await this.prisma.interaction.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Interaction not found.');

    return this.prisma.interaction.update({
      where: { id },
      data: { followUpCompleted: true },
    });
  }
}
