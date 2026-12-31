import { Role, UserStatus, type PrismaClient } from '@prisma/client';
import { CronJob } from 'cron';
import { prisma } from '../../prisma';
import { mailService, type MailService } from '../notifications/mail.service';
import { emitTopUpEvent } from '../payments/payment-events';
import { escapeHtml } from '../notifications/template';
import {
  ledgerService,
  type ConsistencyReport,
  type LedgerService,
} from '../wallet/ledger.service';

/** BE-1, BE-2 (expiry) and BE-4 (nightly check) — B9 background jobs. */
export class JobsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly ledger: LedgerService = ledgerService,
    private readonly mail: MailService = mailService,
  ) {}

  /** FR-TOP-09, FR-TOP-05: PENDING top-ups past expiresAt → EXPIRED; push the SSE event. */
  async expireTopUps(now: Date = new Date()): Promise<string[]> {
    // RETURNING: only the rows this update changed, so a top-up paid meanwhile is left alone.
    const expired = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE top_ups SET status = 'EXPIRED', "updatedAt" = ${now}
      WHERE status = 'PENDING' AND "expiresAt" <= ${now}
      RETURNING id`;
    for (const { id } of expired) emitTopUpEvent({ type: 'EXPIRED', topUpId: id });
    return expired.map(({ id }) => id);
  }

  /** FR-REQ-04: PENDING or APPROVED requests past expiresAt (7 days) → EXPIRED. */
  async expireRequests(now: Date = new Date()) {
    await this.prisma.creditRequest.updateMany({
      where: { status: { in: ['PENDING', 'APPROVED'] }, expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
  }

  /** FR-WAL-05: balance vs ledger sum for every wallet; log and email active admins on mismatch (B9). */
  async consistencyCheck(): Promise<ConsistencyReport> {
    const report = await this.ledger.checkConsistency();
    const hasMismatch =
      report.walletMismatches.length > 0 ||
      report.unbalancedTransactionIds.length > 0 ||
      report.totalCredits !== 0;

    if (!hasMismatch) return report;

    console.error('[jobs] Wallet/ledger consistency mismatch detected', report);

    const admins = await this.prisma.user.findMany({
      where: { role: Role.ADMIN, status: UserStatus.ACTIVE, email: { not: null } },
      select: { email: true },
    });
    if (admins.length === 0) return report;

    const walletRows =
      report.walletMismatches.length === 0
        ? '<li>Không có ví lệch số dư</li>'
        : report.walletMismatches
            .map(
              (m) =>
                `<li>Ví <code>${escapeHtml(m.walletId)}</code>: balance=${m.balance}, ledgerSum=${m.ledgerSum}</li>`,
            )
            .join('');

    const unbalancedRows =
      report.unbalancedTransactionIds.length === 0
        ? '<li>Không có giao dịch lệch vế</li>'
        : report.unbalancedTransactionIds
            .map((id) => `<li>Giao dịch <code>${escapeHtml(id)}</code></li>`)
            .join('');

    const html = [
      '<h2>Cảnh báo đối soát sổ cái SchoolCoin (FR-WAL-05)</h2>',
      `<p>Tổng số dư toàn hệ thống (kỳ vọng = 0): <strong>${report.totalCredits}</strong></p>`,
      '<h3>Ví lệch số dư</h3>',
      `<ul>${walletRows}</ul>`,
      '<h3>Giao dịch bút toán kép không cân bằng</h3>',
      `<ul>${unbalancedRows}</ul>`,
    ].join('');

    await Promise.all(
      admins.map(async ({ email }) => {
        if (!email) return;
        try {
          await this.mail.send(email, '[SchoolCoin] Cảnh báo lệch đối soát ví & sổ cái', html);
        } catch {
          console.error('[jobs] Could not send consistency alert email');
        }
      }),
    );

    return report;
  }
}

export const jobsService = new JobsService(prisma);

/** Called from main.ts only, so tests never start timers. */
export function startJobs(jobs = jobsService): CronJob[] {
  const run = (name: string, fn: () => Promise<unknown>) => async () => {
    await fn().catch((err) => console.error(`[jobs] ${name} failed`, err));
  };
  return [
    CronJob.from({
      cronTime: '0 * * * * *',
      onTick: run('expireTopUps', () => jobs.expireTopUps()),
      start: true,
    }),
    CronJob.from({
      cronTime: '0 0 * * * *',
      onTick: run('expireRequests', () => jobs.expireRequests()),
      start: true,
    }),
    CronJob.from({
      cronTime: '0 2 * * *',
      timeZone: 'Asia/Ho_Chi_Minh',
      onTick: run('consistencyCheck', () => jobs.consistencyCheck()),
      start: true,
    }),
  ];
}
