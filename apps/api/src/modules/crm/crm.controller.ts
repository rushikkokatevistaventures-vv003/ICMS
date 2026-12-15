import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@icms/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuthContext } from '../../common/types/auth-context';
import { CrmService } from './crm.service';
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

@ApiTags('CRM')
@Controller('crm')
export class CrmController {
  constructor(private readonly crmService: CrmService) {}

  @Get('leads')
  @RequirePermissions(PERMISSIONS.CRM_READ)
  @ApiOperation({ summary: 'List CRM leads and prospects' })
  listLeads(@Query() query: LeadQueryDto) {
    return this.crmService.listLeads(query);
  }

  @Post('leads')
  @RequirePermissions(PERMISSIONS.CRM_MANAGE)
  @ApiOperation({ summary: 'Create CRM lead' })
  createLead(@CurrentUser() actor: AuthContext, @Body() dto: CreateLeadDto) {
    return this.crmService.createLead(actor, dto);
  }

  @Get('leads/:id')
  @RequirePermissions(PERMISSIONS.CRM_READ)
  @ApiOperation({ summary: 'Get CRM lead details' })
  getLead(@Param('id') id: string) {
    return this.crmService.getLeadById(id);
  }

  @Patch('leads/:id')
  @RequirePermissions(PERMISSIONS.CRM_MANAGE)
  @ApiOperation({ summary: 'Update CRM lead stage or requirements' })
  updateLead(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateLeadDto,
  ) {
    return this.crmService.updateLead(actor, id, dto);
  }

  @Post('leads/:id/convert')
  @RequirePermissions(PERMISSIONS.CRM_MANAGE)
  @ApiOperation({ summary: 'Convert WON lead into Client and primary ClientContact' })
  convertLead(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: ConvertLeadDto,
  ) {
    return this.crmService.convertLeadToClient(actor, id, dto);
  }

  @Get('clients')
  @RequirePermissions(PERMISSIONS.CRM_READ)
  @ApiOperation({ summary: 'List clients' })
  listClients(@Query() query: ClientQueryDto) {
    return this.crmService.listClients(query);
  }

  @Post('clients')
  @RequirePermissions(PERMISSIONS.CRM_MANAGE)
  @ApiOperation({ summary: 'Create client profile' })
  createClient(@CurrentUser() actor: AuthContext, @Body() dto: CreateClientDto) {
    return this.crmService.createClient(actor, dto);
  }

  @Get('clients/:id')
  @RequirePermissions(PERMISSIONS.CRM_READ)
  @ApiOperation({ summary: 'Get client profile, contacts, projects, and interactions' })
  getClient(@Param('id') id: string) {
    return this.crmService.getClientById(id);
  }

  @Patch('clients/:id')
  @RequirePermissions(PERMISSIONS.CRM_MANAGE)
  @ApiOperation({ summary: 'Update client profile or status' })
  updateClient(
    @CurrentUser() actor: AuthContext,
    @Param('id') id: string,
    @Body() dto: UpdateClientDto,
  ) {
    return this.crmService.updateClient(actor, id, dto);
  }

  @Post('clients/:id/contacts')
  @RequirePermissions(PERMISSIONS.CRM_MANAGE)
  @ApiOperation({ summary: 'Add client contact' })
  addContact(@Param('id') id: string, @Body() dto: CreateClientContactDto) {
    return this.crmService.addContact(id, dto);
  }

  @Patch('clients/:id/contacts/:contactId')
  @RequirePermissions(PERMISSIONS.CRM_MANAGE)
  @ApiOperation({ summary: 'Update client contact' })
  updateContact(
    @Param('id') id: string,
    @Param('contactId') contactId: string,
    @Body() dto: UpdateClientContactDto,
  ) {
    return this.crmService.updateContact(id, contactId, dto);
  }

  @Get('interactions')
  @RequirePermissions(PERMISSIONS.CRM_READ)
  @ApiOperation({ summary: 'List CRM interactions and follow-up reminders' })
  listInteractions(@Query() query: InteractionQueryDto) {
    return this.crmService.listInteractions(query);
  }

  @Post('interactions')
  @RequirePermissions(PERMISSIONS.CRM_MANAGE)
  @ApiOperation({ summary: 'Record client/lead interaction or meeting note' })
  createInteraction(@CurrentUser() actor: AuthContext, @Body() dto: CreateInteractionDto) {
    return this.crmService.createInteraction(actor, dto);
  }

  @Patch('interactions/:id/complete-followup')
  @RequirePermissions(PERMISSIONS.CRM_MANAGE)
  @ApiOperation({ summary: 'Mark interaction follow-up reminder completed' })
  completeFollowUp(@Param('id') id: string) {
    return this.crmService.completeFollowUp(id);
  }
}
