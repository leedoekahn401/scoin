import type { Prisma, PrismaClient } from '@prisma/client';
import { RULES, SETTING_KEYS, type SchoolBankDetails, type Settings } from '@schoolcoin/types';
import { badRequest } from '../../common/errors/http-errors';
import { config } from '../../config';
import { prisma } from '../../prisma';

/** Matches PublicSettings in @schoolcoin/api-client (docs/frontend/API-NOTES.md). */
export type PublicSettings = Pick<
  Settings,
  'pinThresholdCredits' | 'topUpMinCredits' | 'topUpMaxCredits' | 'topUpExpiryMinutes'
>;

type SettingsDb = Pick<PrismaClient, 'setting'>;

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function readNonEmptyString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

function readBank(value: unknown): SchoolBankDetails {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    bankName: readNonEmptyString(raw.name ?? raw.bankName, config.schoolBank.name),
    accountNumber: readNonEmptyString(raw.account ?? raw.accountNumber, config.schoolBank.account),
    accountHolder: readNonEmptyString(raw.holder ?? raw.accountHolder, config.schoolBank.holder),
  };
}

/** BE-4 — FR-ADM-05: PIN threshold, top-up limits, top-up expiry, school bank details. */
export class SettingsService {
  constructor(private readonly prisma: PrismaClient) {}

  /** BR-05: orders above this many credits need the student's PIN. */
  async pinThreshold(): Promise<number> {
    const row = await this.prisma.setting.findUnique({ where: { key: 'pinThresholdCredits' } });
    return readNumber(row?.value, RULES.PIN_THRESHOLD_CREDITS);
  }

  /**
   * FR-ADM-05, FR-TOP-01: GET /settings/public: limits needed by POS and Parent PWA without admin
   * access.
   */
  async getPublic(): Promise<PublicSettings> {
    const all = await this.readAll(this.prisma);
    return {
      pinThresholdCredits: all.pinThresholdCredits,
      topUpMinCredits: all.topUpMinCredits,
      topUpMaxCredits: all.topUpMaxCredits,
      topUpExpiryMinutes: all.topUpExpiryMinutes,
    };
  }

  /** FR-ADM-05: GET /admin/settings. */
  async get(): Promise<Settings> {
    return this.readAll(this.prisma);
  }

  /** FR-ADM-05, FR-AUD-01: PUT /admin/settings: persists all keys and writes before/after audit. */
  async update(dto: Settings, actorId: string, ip?: string): Promise<Settings> {
    if (dto.topUpMinCredits > dto.topUpMaxCredits) {
      throw badRequest('topUpMinCredits must not exceed topUpMaxCredits', {
        field: 'topUpMinCredits',
        min: dto.topUpMinCredits,
        max: dto.topUpMaxCredits,
      });
    }

    const next: Settings = {
      pinThresholdCredits: dto.pinThresholdCredits,
      topUpMinCredits: dto.topUpMinCredits,
      topUpMaxCredits: dto.topUpMaxCredits,
      topUpExpiryMinutes: dto.topUpExpiryMinutes,
      bank: {
        bankName: dto.bank.bankName,
        accountNumber: dto.bank.accountNumber,
        accountHolder: dto.bank.accountHolder,
      },
    };

    const entries: Array<[key: (typeof SETTING_KEYS)[number], value: Prisma.InputJsonValue]> = [
      ['pinThresholdCredits', next.pinThresholdCredits],
      ['topupMinCredits', next.topUpMinCredits],
      ['topupMaxCredits', next.topUpMaxCredits],
      ['topupExpiryMinutes', next.topUpExpiryMinutes],
      [
        'schoolBank',
        {
          name: next.bank.bankName,
          account: next.bank.accountNumber,
          holder: next.bank.accountHolder,
        },
      ],
    ];

    await this.prisma.$transaction(async (tx) => {
      const before = await this.readAll(tx);
      for (const [key, value] of entries) {
        await tx.setting.upsert({
          where: { key },
          update: { value },
          create: { key, value },
        });
      }
      await tx.auditLog.create({
        data: {
          action: 'SETTINGS_UPDATED',
          entity: 'Setting',
          entityId: 'all',
          actorId,
          before: before as unknown as Prisma.InputJsonValue,
          after: next as unknown as Prisma.InputJsonValue,
          ip: ip ?? null,
        },
      });
    });

    return next;
  }

  private async readAll(db: SettingsDb): Promise<Settings> {
    const rows = await db.setting.findMany({
      where: { key: { in: [...SETTING_KEYS] } },
    });
    const byKey = new Map<string, unknown>(rows.map((row) => [row.key, row.value]));

    return {
      pinThresholdCredits: readNumber(
        byKey.get('pinThresholdCredits'),
        RULES.PIN_THRESHOLD_CREDITS,
      ),
      topUpMinCredits: readNumber(byKey.get('topupMinCredits'), RULES.TOPUP_MIN_CREDITS),
      topUpMaxCredits: readNumber(byKey.get('topupMaxCredits'), RULES.TOPUP_MAX_CREDITS),
      topUpExpiryMinutes: readNumber(byKey.get('topupExpiryMinutes'), RULES.TOPUP_EXPIRY_MINUTES),
      bank: readBank(byKey.get('schoolBank')),
    };
  }
}

export const settingsService = new SettingsService(prisma);
