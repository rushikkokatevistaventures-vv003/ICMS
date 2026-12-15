import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@icms/shared';
import { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuthContext } from '../../common/types/auth-context';
import { MAX_MULTIPART_BUFFER_BYTES } from '../storage/file-validation.util';
import {
  CreateExpenseDto,
  CreateInvoiceDto,
  CreateQuotationDto,
  RecordPaymentDto,
  UpdateExpenseStatusDto,
  UpdateQuotationStatusDto,
  UpsertBillingConfigDto,
  UpsertProjectBudgetDto,
} from './dto/finance.dto';
import { FinanceService } from './finance.service';

@ApiTags('Finance Foundation')
@Controller('finance')
export class FinanceController {
  constructor(private readonly financeService: FinanceService) {}

  @Get('billing-configs')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'List organization and project billing configurations' })
  listBillingConfigs() {
    return this.financeService.listBillingConfigs();
  }

  @Put('billing-configs')
  @RequirePermissions(PERMISSIONS.FINANCE_MANAGE)
  @ApiOperation({ summary: 'Upsert organization or project billing configuration' })
  upsertBillingConfig(@CurrentUser() actor: AuthContext, @Body() dto: UpsertBillingConfigDto) {
    return this.financeService.upsertBillingConfig(actor, dto);
  }

  @Get('budgets')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'List project budgets with actual hours and expense utilization' })
  listBudgets(@CurrentUser() auth: AuthContext) {
    return this.financeService.listProjectBudgets(auth);
  }

  @Put('budgets')
  @RequirePermissions(PERMISSIONS.FINANCE_MANAGE)
  @ApiOperation({ summary: 'Create or update project budget' })
  upsertBudget(@CurrentUser() actor: AuthContext, @Body() dto: UpsertProjectBudgetDto) {
    return this.financeService.upsertProjectBudget(actor, dto);
  }

  @Get('expenses')
  @RequirePermissions(PERMISSIONS.EXPENSES_OWN)
  @ApiOperation({ summary: 'List own or all expenses (RBAC scoped)' })
  listExpenses(@CurrentUser() auth: AuthContext) {
    return this.financeService.listExpenses(auth);
  }

  @Post('expenses')
  @RequirePermissions(PERMISSIONS.EXPENSES_OWN)
  @ApiOperation({ summary: 'Record an expense' })
  createExpense(@CurrentUser() actor: AuthContext, @Body() dto: CreateExpenseDto) {
    return this.financeService.createExpense(actor, dto);
  }

  @Patch('expenses/:id/status')
  @RequirePermissions(PERMISSIONS.FINANCE_MANAGE)
  @ApiOperation({ summary: 'Update expense approval/reimbursement status' })
  updateExpenseStatus(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateExpenseStatusDto,
  ) {
    return this.financeService.updateExpenseStatus(actor, id, dto.status);
  }

  @Post('expenses/:id/receipt')
  @RequirePermissions(PERMISSIONS.EXPENSES_OWN)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_MULTIPART_BUFFER_BYTES } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload expense receipt' })
  uploadReceipt(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @UploadedFile()
    file?: { buffer: Buffer; originalname: string; mimetype?: string; size: number },
  ) {
    return this.financeService.uploadReceipt(actor, id, file);
  }

  @Get('expenses/:id/receipt/download')
  @RequirePermissions(PERMISSIONS.EXPENSES_OWN)
  @ApiOperation({ summary: 'Download expense receipt' })
  async downloadReceipt(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.financeService.downloadReceipt(auth, id);
    res.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.buffer);
  }

  @Delete('expenses/:id/receipt')
  @RequirePermissions(PERMISSIONS.EXPENSES_OWN)
  @ApiOperation({ summary: 'Delete expense receipt and stored object' })
  deleteReceipt(@CurrentUser() actor: AuthContext, @Param('id') id: string) {
    return this.financeService.deleteReceipt(actor, id);
  }

  @Get('quotations')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'List quotation records' })
  listQuotations() {
    return this.financeService.listQuotations();
  }

  @Post('quotations')
  @RequirePermissions(PERMISSIONS.FINANCE_MANAGE)
  @ApiOperation({ summary: 'Create quotation record' })
  createQuotation(@CurrentUser() actor: AuthContext, @Body() dto: CreateQuotationDto) {
    return this.financeService.createQuotation(actor, dto);
  }

  @Patch('quotations/:id/status')
  @RequirePermissions(PERMISSIONS.FINANCE_MANAGE)
  @ApiOperation({ summary: 'Update quotation status' })
  updateQuotationStatus(@Param('id') id: string, @Body() dto: UpdateQuotationStatusDto) {
    return this.financeService.updateQuotationStatus(id, dto.status);
  }

  @Get('invoices')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'List invoice foundation records and payments' })
  listInvoices() {
    return this.financeService.listInvoices();
  }

  @Post('invoices')
  @RequirePermissions(PERMISSIONS.FINANCE_MANAGE)
  @ApiOperation({ summary: 'Create invoice foundation record' })
  createInvoice(@CurrentUser() actor: AuthContext, @Body() dto: CreateInvoiceDto) {
    return this.financeService.createInvoice(actor, dto);
  }

  @Post('invoices/:id/payments')
  @RequirePermissions(PERMISSIONS.FINANCE_MANAGE)
  @ApiOperation({ summary: 'Record payment against invoice and auto-update invoice status' })
  recordPayment(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: RecordPaymentDto,
  ) {
    return this.financeService.recordPayment(actor, id, dto);
  }
}
