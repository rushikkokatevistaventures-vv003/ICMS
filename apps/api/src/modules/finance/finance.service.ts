import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ExpenseStatus, InvoiceStatus, PERMISSIONS, RoleCode } from '@icms/shared';
import { Prisma } from '@prisma/client';
import path from 'node:path';
import { AuthContext } from '../../common/types/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { inferMimeTypeFromKey, validateUploadedFile } from '../storage/file-validation.util';
import { StorageService } from '../storage/storage.service';
import {
  CreateExpenseDto,
  CreateInvoiceDto,
  CreateQuotationDto,
  RecordPaymentDto,
  UpsertBillingConfigDto,
  UpsertProjectBudgetDto,
} from './dto/finance.dto';

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  private assertEmployeeActor(actor: AuthContext): string {
    if (!actor.employeeId) {
      throw new BadRequestException('Linked employee record is required.');
    }
    return actor.employeeId;
  }

  // -------------------------------------------------------------------------
  // Billing Configurations (Configurable / Model-Agnostic)
  // -------------------------------------------------------------------------

  listBillingConfigs() {
    return this.prisma.billingConfiguration.findMany({
      include: { project: { select: { id: true, projectCode: true, name: true } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async upsertBillingConfig(actor: AuthContext, dto: UpsertBillingConfigDto) {
    if (dto.projectId) {
      const project = await this.prisma.project.findUnique({ where: { id: dto.projectId } });
      if (!project) throw new NotFoundException('Project not found.');
    }

    const existing = await this.prisma.billingConfiguration.findFirst({
      where: { projectId: dto.projectId ?? null },
    });

    const data = {
      projectId: dto.projectId ?? null,
      billingModel: dto.billingModel,
      currency: (dto.currency ?? 'INR').toUpperCase(),
      defaultHourlyRate: dto.defaultHourlyRate ?? null,
      fixedContractValue: dto.fixedContractValue ?? null,
      taxConfig: dto.taxConfig ? (dto.taxConfig as Prisma.InputJsonValue) : Prisma.JsonNull,
      notes: dto.notes ?? null,
    };

    const result = existing
      ? await this.prisma.billingConfiguration.update({ where: { id: existing.id }, data })
      : await this.prisma.billingConfiguration.create({ data });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'FINANCE_BILLING_CONFIG_UPSERTED',
      entityType: 'BillingConfiguration',
      entityId: result.id,
      afterState: { projectId: result.projectId, billingModel: result.billingModel },
    });

    return result;
  }

  // -------------------------------------------------------------------------
  // Project Budgets (Hours & Spend Utilization)
  // -------------------------------------------------------------------------

  async listProjectBudgets(auth: AuthContext) {
    const canManage = auth.permissions.includes(PERMISSIONS.FINANCE_MANAGE);
    const isSuperAdmin = auth.roles.includes(RoleCode.SUPER_ADMIN);

    const budgets = await this.prisma.projectBudget.findMany({
      where:
        canManage || isSuperAdmin
          ? {}
          : auth.employeeId
            ? { project: { projectManagerId: auth.employeeId } }
            : { id: '00000000-0000-0000-0000-000000000000' },
      include: {
        project: {
          select: {
            id: true,
            projectCode: true,
            name: true,
            workLogs: { select: { totalSeconds: true } },
            expenses: {
              where: { status: { not: ExpenseStatus.REJECTED } },
              select: { amount: true },
            },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return budgets.map((b) => {
      const actualSeconds = b.project.workLogs.reduce((s, w) => s + w.totalSeconds, 0);
      const actualHours = Number((actualSeconds / 3600).toFixed(2));
      const actualExpenses = Number(
        b.project.expenses.reduce((s, e) => s + Number(e.amount), 0).toFixed(2),
      );
      const budgetedHours = b.budgetedHours ? Number(b.budgetedHours) : null;
      const hoursUtilizationPct =
        budgetedHours && budgetedHours > 0 ? Math.round((actualHours / budgetedHours) * 100) : null;

      return {
        id: b.id,
        projectId: b.projectId,
        projectCode: b.project.projectCode,
        projectName: b.project.name,
        budgetedHours,
        actualHours,
        hoursUtilizationPct,
        budgetedAmount: b.budgetedAmount ? Number(b.budgetedAmount) : null,
        actualExpenses,
        currency: b.currency,
        alertThresholdPct: b.alertThresholdPct,
        thresholdExceeded:
          hoursUtilizationPct !== null && hoursUtilizationPct >= b.alertThresholdPct,
      };
    });
  }

  async upsertProjectBudget(actor: AuthContext, dto: UpsertProjectBudgetDto) {
    const project = await this.prisma.project.findUnique({ where: { id: dto.projectId } });
    if (!project) throw new NotFoundException('Project not found.');

    const budget = await this.prisma.projectBudget.upsert({
      where: { projectId: dto.projectId },
      create: {
        projectId: dto.projectId,
        budgetedHours: dto.budgetedHours ?? null,
        budgetedAmount: dto.budgetedAmount ?? null,
        currency: (dto.currency ?? 'INR').toUpperCase(),
        alertThresholdPct: dto.alertThresholdPct ?? 80,
      },
      update: {
        ...(dto.budgetedHours !== undefined ? { budgetedHours: dto.budgetedHours } : {}),
        ...(dto.budgetedAmount !== undefined ? { budgetedAmount: dto.budgetedAmount } : {}),
        ...(dto.currency !== undefined ? { currency: dto.currency.toUpperCase() } : {}),
        ...(dto.alertThresholdPct !== undefined
          ? { alertThresholdPct: dto.alertThresholdPct }
          : {}),
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'FINANCE_PROJECT_BUDGET_UPSERTED',
      entityType: 'ProjectBudget',
      entityId: budget.id,
      afterState: { projectId: dto.projectId },
    });

    return budget;
  }

  // -------------------------------------------------------------------------
  // Expenses & Receipts
  // -------------------------------------------------------------------------

  listExpenses(auth: AuthContext) {
    const canSeeAll = auth.permissions.includes(PERMISSIONS.FINANCE_READ);
    return this.prisma.expense.findMany({
      where: canSeeAll
        ? {}
        : auth.employeeId
          ? { incurredById: auth.employeeId }
          : { id: '00000000-0000-0000-0000-000000000000' },
      orderBy: { expenseDate: 'desc' },
      take: 100,
      include: {
        project: { select: { id: true, projectCode: true, name: true } },
        incurredBy: { select: { id: true, employeeCode: true, fullName: true } },
      },
    });
  }

  async createExpense(actor: AuthContext, dto: CreateExpenseDto) {
    const incurredById = this.assertEmployeeActor(actor);
    if (dto.projectId) {
      const project = await this.prisma.project.findUnique({ where: { id: dto.projectId } });
      if (!project) throw new NotFoundException('Project not found.');
    }

    const created = await this.prisma.expense.create({
      data: {
        projectId: dto.projectId ?? null,
        incurredById,
        category: dto.category.trim().toUpperCase(),
        description: dto.description.trim(),
        amount: dto.amount,
        currency: (dto.currency ?? 'INR').toUpperCase(),
        expenseDate: new Date(dto.expenseDate.slice(0, 10)),
        isBillable: dto.isBillable ?? false,
        status: ExpenseStatus.RECORDED,
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'FINANCE_EXPENSE_RECORDED',
      entityType: 'Expense',
      entityId: created.id,
      afterState: { amount: dto.amount, category: created.category },
    });

    return created;
  }

  async updateExpenseStatus(actor: AuthContext, id: string, status: ExpenseStatus) {
    const existing = await this.prisma.expense.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Expense not found.');

    const updated = await this.prisma.expense.update({
      where: { id },
      data: { status },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'FINANCE_EXPENSE_STATUS_UPDATED',
      entityType: 'Expense',
      entityId: id,
      beforeState: { status: existing.status },
      afterState: { status },
    });

    return updated;
  }

  async uploadReceipt(
    actor: AuthContext,
    id: string,
    file: { buffer: Buffer; originalname: string; size: number } | undefined,
  ) {
    const expense = await this.prisma.expense.findUnique({ where: { id } });
    if (!expense) throw new NotFoundException('Expense not found.');
    const canManage = actor.permissions.includes(PERMISSIONS.FINANCE_MANAGE);
    if (expense.incurredById !== actor.employeeId && !canManage) {
      throw new ForbiddenException('You can only upload receipts for your own expenses.');
    }

    const maxBytes = this.config.get<number>('MAX_UPLOAD_BYTES', 10485760);
    const validated = validateUploadedFile(file, maxBytes);
    const storageKey = await this.storage.putObject(file!.buffer, validated.extension, {
      prefix: `finance/expenses/${id}`,
      contentType: validated.verifiedMimeType,
    });

    const updated = await this.prisma.expense.update({
      where: { id },
      data: { receiptStorageKey: storageKey },
    });

    if (expense.receiptStorageKey && expense.receiptStorageKey !== storageKey) {
      await this.storage.deleteObject(expense.receiptStorageKey);
    }

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'EXPENSE_RECEIPT_UPLOADED',
      entityType: 'Expense',
      entityId: id,
      afterState: { fileName: validated.safeName, mimeType: validated.verifiedMimeType },
    });

    return updated;
  }

  async downloadReceipt(auth: AuthContext, id: string) {
    const expense = await this.prisma.expense.findUnique({ where: { id } });
    if (!expense || !expense.receiptStorageKey) {
      throw new NotFoundException('Expense receipt not found.');
    }
    const canSeeAll = auth.permissions.includes(PERMISSIONS.FINANCE_READ);
    if (expense.incurredById !== auth.employeeId && !canSeeAll) {
      throw new ForbiddenException('Access denied to expense receipt.');
    }
    const buffer = await this.storage.getObject(expense.receiptStorageKey);
    return {
      filename: path.posix.basename(expense.receiptStorageKey),
      mimeType: inferMimeTypeFromKey(expense.receiptStorageKey),
      buffer,
    };
  }

  async deleteReceipt(actor: AuthContext, id: string) {
    const expense = await this.prisma.expense.findUnique({ where: { id } });
    if (!expense || !expense.receiptStorageKey) {
      throw new NotFoundException('Expense receipt not found.');
    }
    const canManage = actor.permissions.includes(PERMISSIONS.FINANCE_MANAGE);
    if (expense.incurredById !== actor.employeeId && !canManage) {
      throw new ForbiddenException('You can only delete receipts for your own expenses.');
    }

    const oldKey = expense.receiptStorageKey;
    await this.prisma.expense.update({
      where: { id },
      data: { receiptStorageKey: null },
    });
    await this.storage.deleteObject(oldKey);

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'EXPENSE_RECEIPT_DELETED',
      entityType: 'Expense',
      entityId: id,
    });

    return { deleted: true, id };
  }

  // -------------------------------------------------------------------------
  // Quotations, Invoices & Payments
  // -------------------------------------------------------------------------

  listQuotations() {
    return this.prisma.quotation.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        client: { select: { id: true, clientCode: true, name: true } },
        project: { select: { id: true, projectCode: true, name: true } },
      },
    });
  }

  async createQuotation(actor: AuthContext, dto: CreateQuotationDto) {
    const quotationNumber = dto.quotationNumber.trim().toUpperCase();
    const dup = await this.prisma.quotation.findUnique({ where: { quotationNumber } });
    if (dup) throw new ConflictException('Quotation number already exists.');

    const client = await this.prisma.client.findUnique({ where: { id: dto.clientId } });
    if (!client) throw new NotFoundException('Client not found.');

    const created = await this.prisma.quotation.create({
      data: {
        quotationNumber,
        clientId: dto.clientId,
        leadId: dto.leadId ?? null,
        projectId: dto.projectId ?? null,
        title: dto.title.trim(),
        currency: (dto.currency ?? 'INR').toUpperCase(),
        totalAmount: dto.totalAmount,
        lineItems: (dto.lineItems ?? []) as Prisma.InputJsonValue,
        validUntil: dto.validUntil ? new Date(dto.validUntil.slice(0, 10)) : null,
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'FINANCE_QUOTATION_CREATED',
      entityType: 'Quotation',
      entityId: created.id,
      afterState: { quotationNumber, totalAmount: dto.totalAmount },
    });

    return created;
  }

  async updateQuotationStatus(id: string, status: string) {
    const existing = await this.prisma.quotation.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Quotation not found.');
    return this.prisma.quotation.update({
      where: { id },
      data: { status: status.trim().toUpperCase() },
    });
  }

  listInvoices() {
    return this.prisma.invoice.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        client: { select: { id: true, clientCode: true, name: true } },
        project: { select: { id: true, projectCode: true, name: true } },
        payments: { orderBy: { paymentDate: 'desc' } },
      },
    });
  }

  async createInvoice(actor: AuthContext, dto: CreateInvoiceDto) {
    const invoiceNumber = dto.invoiceNumber.trim().toUpperCase();
    const dup = await this.prisma.invoice.findUnique({ where: { invoiceNumber } });
    if (dup) throw new ConflictException('Invoice number already exists.');

    const client = await this.prisma.client.findUnique({ where: { id: dto.clientId } });
    if (!client) throw new NotFoundException('Client not found.');

    const taxAmount = dto.taxAmount ?? 0;
    const totalAmount = Number((dto.subtotalAmount + taxAmount).toFixed(2));

    const created = await this.prisma.invoice.create({
      data: {
        invoiceNumber,
        clientId: dto.clientId,
        projectId: dto.projectId ?? null,
        quotationId: dto.quotationId ?? null,
        issueDate: dto.issueDate ? new Date(dto.issueDate.slice(0, 10)) : null,
        dueDate: dto.dueDate ? new Date(dto.dueDate.slice(0, 10)) : null,
        currency: (dto.currency ?? 'INR').toUpperCase(),
        subtotalAmount: dto.subtotalAmount,
        taxAmount,
        totalAmount,
        lineItems: (dto.lineItems ?? []) as Prisma.InputJsonValue,
        status: dto.status ?? InvoiceStatus.DRAFT,
      },
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'FINANCE_INVOICE_CREATED',
      entityType: 'Invoice',
      entityId: created.id,
      afterState: { invoiceNumber, totalAmount },
    });

    return created;
  }

  async recordPayment(actor: AuthContext, invoiceId: string, dto: RecordPaymentDto) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { payments: true },
    });
    if (!invoice) throw new NotFoundException('Invoice not found.');
    if (invoice.status === InvoiceStatus.VOID) {
      throw new BadRequestException('Cannot record payment against a VOID invoice.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          invoiceId,
          amount: dto.amount,
          currency: (dto.currency ?? invoice.currency).toUpperCase(),
          paymentDate: new Date(dto.paymentDate.slice(0, 10)),
          paymentMethod: dto.paymentMethod?.trim().toUpperCase() ?? null,
          referenceNumber: dto.referenceNumber?.trim() ?? null,
          notes: dto.notes ?? null,
        },
      });

      const paidTotal = invoice.payments.reduce((s, p) => s + Number(p.amount), 0) + dto.amount;
      const invoiceTotal = Number(invoice.totalAmount);

      const nextStatus =
        paidTotal >= invoiceTotal ? InvoiceStatus.PAID : InvoiceStatus.PARTIALLY_PAID;

      const updatedInvoice = await tx.invoice.update({
        where: { id: invoiceId },
        data: { status: nextStatus },
      });

      return { payment, invoice: updatedInvoice };
    });

    await this.audit.log({
      actorUserId: actor.userId,
      action: 'FINANCE_PAYMENT_RECORDED',
      entityType: 'Payment',
      entityId: result.payment.id,
      afterState: {
        invoiceId,
        amount: dto.amount,
        invoiceStatus: result.invoice.status,
      },
    });

    return result;
  }
}
