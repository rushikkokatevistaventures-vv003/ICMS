import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { HealthService, HealthStatus } from './health.service';

@ApiTags('System')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Check API and database readiness' })
  @ApiResponse({ status: 200, description: 'Readiness status payload' })
  @ApiResponse({ status: 503, description: 'Database dependency unavailable' })
  async check(): Promise<HealthStatus> {
    const status = await this.healthService.getHealth();
    if (status.database !== 'up') {
      throw new ServiceUnavailableException({
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database connectivity check failed.',
        details: [status],
      });
    }
    return status;
  }

  @Public()
  @Get('live')
  @ApiOperation({ summary: 'Process liveness probe' })
  @ApiResponse({ status: 200, description: 'Process is alive' })
  live(): { status: 'ok'; service: string } {
    return { status: 'ok', service: 'icms-api' };
  }
}
