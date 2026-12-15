import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_DEV_MFA_POLICY,
  DEFAULT_PRODUCTION_MFA_POLICY,
  MFA_POLICY_SETTING_KEY,
  MfaEnforcementMode,
  MfaPolicyConfig,
  RoleCode,
  isMfaRequiredForRoles,
} from '@icms/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface ResolvedMfaPolicy extends MfaPolicyConfig {
  source: 'COMPANY_SETTING' | 'ENVIRONMENT_OVERRIDE' | 'ENVIRONMENT_DEFAULT';
  environmentDefault: MfaPolicyConfig;
  nodeEnv: string;
}

const VALID_MODES = new Set<MfaEnforcementMode>(['OPTIONAL', 'ROLE_BASED', 'ALL_USERS']);
const VALID_ROLES = new Set<string>(Object.values(RoleCode));

@Injectable()
export class MfaPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  getEnvironmentDefaultPolicy(): MfaPolicyConfig {
    const nodeEnv = this.config.get<string>('NODE_ENV', 'development');
    const envOverride = this.config.get<string>('MFA_ENFORCEMENT_MODE');

    if (envOverride === 'optional') {
      return {
        ...DEFAULT_DEV_MFA_POLICY,
        mandatoryRoles: [...DEFAULT_DEV_MFA_POLICY.mandatoryRoles],
      };
    }
    if (envOverride === 'role_based') {
      return {
        ...DEFAULT_PRODUCTION_MFA_POLICY,
        mandatoryRoles: [...DEFAULT_PRODUCTION_MFA_POLICY.mandatoryRoles],
      };
    }
    if (envOverride === 'all_users') {
      return { mode: 'ALL_USERS', mandatoryRoles: [] };
    }

    return nodeEnv === 'production'
      ? {
          mode: 'OPTIONAL',
          mandatoryRoles: [],
        }
      : { ...DEFAULT_DEV_MFA_POLICY, mandatoryRoles: [...DEFAULT_DEV_MFA_POLICY.mandatoryRoles] };
  }

  private parseStoredPolicy(value: unknown): MfaPolicyConfig | null {
    if (!value || typeof value !== 'object') {
      return null;
    }
    const raw = value as Record<string, unknown>;
    if (typeof raw.mode !== 'string' || !VALID_MODES.has(raw.mode as MfaEnforcementMode)) {
      return null;
    }
    const rolesRaw = Array.isArray(raw.mandatoryRoles) ? raw.mandatoryRoles : [];
    const mandatoryRoles = Array.from(
      new Set(rolesRaw.filter((r): r is RoleCode => typeof r === 'string' && VALID_ROLES.has(r))),
    );
    return {
      mode: raw.mode as MfaEnforcementMode,
      mandatoryRoles,
    };
  }

  async getEffectivePolicy(): Promise<ResolvedMfaPolicy> {
    const nodeEnv = this.config.get<string>('NODE_ENV', 'development');
    const environmentDefault = this.getEnvironmentDefaultPolicy();
    const envOverride = this.config.get<string>('MFA_ENFORCEMENT_MODE');

    if (envOverride) {
      return {
        ...environmentDefault,
        source: 'ENVIRONMENT_OVERRIDE',
        environmentDefault,
        nodeEnv,
      };
    }

    const setting = await this.prisma.companySetting?.findUnique({
      where: { key: MFA_POLICY_SETTING_KEY },
    });

    const parsed = this.parseStoredPolicy(setting?.value);
    if (parsed) {
      return {
        ...parsed,
        source: 'COMPANY_SETTING',
        environmentDefault,
        nodeEnv,
      };
    }

    return {
      ...environmentDefault,
      source: 'ENVIRONMENT_DEFAULT',
      environmentDefault,
      nodeEnv,
    };
  }

  async isMfaRequiredForUserRoles(roles: readonly RoleCode[]): Promise<boolean> {
    const policy = await this.getEffectivePolicy();
    return isMfaRequiredForRoles(roles, policy);
  }

  async updateCompanyPolicy(
    actorUserId: string,
    nextPolicy: MfaPolicyConfig,
  ): Promise<{ before: MfaPolicyConfig | null; after: ResolvedMfaPolicy }> {
    const existing = await this.prisma.companySetting.findUnique({
      where: { key: MFA_POLICY_SETTING_KEY },
    });
    const before = this.parseStoredPolicy(existing?.value);

    const normalized: MfaPolicyConfig = {
      mode: nextPolicy.mode,
      mandatoryRoles:
        nextPolicy.mode === 'ROLE_BASED' ? Array.from(new Set(nextPolicy.mandatoryRoles)) : [],
    };

    await this.prisma.companySetting.upsert({
      where: { key: MFA_POLICY_SETTING_KEY },
      create: {
        key: MFA_POLICY_SETTING_KEY,
        value: normalized as unknown as Prisma.InputJsonValue,
        description: 'Company-wide MFA enforcement policy (OPTIONAL, ROLE_BASED, ALL_USERS)',
        updatedById: actorUserId,
      },
      update: {
        value: normalized as unknown as Prisma.InputJsonValue,
        updatedById: actorUserId,
      },
    });

    const after = await this.getEffectivePolicy();
    return { before, after };
  }
}
