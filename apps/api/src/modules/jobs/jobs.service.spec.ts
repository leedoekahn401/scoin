import { Role, UserStatus } from '@prisma/client';
import { prisma } from '../../prisma';
import type { MailService } from '../notifications/mail.service';
import type { ConsistencyReport, LedgerService } from '../wallet/ledger.service';
import { JobsService } from './jobs.service';

afterEach(() => jest.restoreAllMocks());

describe('JobsService (B9, FR-REQ-04, FR-WAL-05)', () => {
  it('expireRequests expires stale PENDING and APPROVED credit requests (US-SYS-02-AC2)', async () => {
    const updateMany = jest
      .spyOn(prisma.creditRequest, 'updateMany')
      .mockResolvedValue({ count: 2 });
    const jobs = new JobsService(prisma);
    const now = new Date('2026-04-01T00:00:00.000Z');

    await jobs.expireRequests(now);

    expect(updateMany).toHaveBeenCalledWith({
      where: { status: { in: ['PENDING', 'APPROVED'] }, expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
  });

  it('consistencyCheck stays quiet when all wallets and transactions balance (US-SYS-03-AC6)', async () => {
    const cleanReport: ConsistencyReport = {
      walletMismatches: [],
      unbalancedTransactionIds: [],
      totalCredits: 0,
    };
    const ledger = {
      checkConsistency: jest.fn().mockResolvedValue(cleanReport),
    } as unknown as LedgerService;
    const mail = { send: jest.fn() } as unknown as MailService;
    const findAdmins = jest.spyOn(prisma.user, 'findMany');

    const jobs = new JobsService(prisma, ledger, mail);
    await expect(jobs.consistencyCheck()).resolves.toEqual(cleanReport);

    expect(findAdmins).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('consistencyCheck logs and emails active council admins when mismatches exist (US-SYS-03-AC6)', async () => {
    const brokenReport: ConsistencyReport = {
      walletMismatches: [{ walletId: 'wal_<1>', balance: 100, ledgerSum: 90 }],
      unbalancedTransactionIds: ['tx_bad'],
      totalCredits: 10,
    };
    const ledger = {
      checkConsistency: jest.fn().mockResolvedValue(brokenReport),
    } as unknown as LedgerService;
    const send = jest.fn().mockResolvedValue(undefined);
    const mail = { send } as unknown as MailService;

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const findAdmins = jest
      .spyOn(prisma.user, 'findMany')
      .mockResolvedValue([{ email: 'admin@schoolcoin.local' }] as never);

    const jobs = new JobsService(prisma, ledger, mail);
    const result = await jobs.consistencyCheck();

    expect(result).toEqual(brokenReport);
    expect(errorSpy).toHaveBeenCalledWith(
      '[jobs] Wallet/ledger consistency mismatch detected',
      brokenReport,
    );
    expect(findAdmins).toHaveBeenCalledWith({
      where: { role: Role.ADMIN, status: UserStatus.ACTIVE, email: { not: null } },
      select: { email: true },
    });
    expect(send).toHaveBeenCalledTimes(1);
    const [to, subject, html] = send.mock.calls[0]!;
    expect(to).toBe('admin@schoolcoin.local');
    expect(subject).toContain('Cảnh báo lệch đối soát');
    expect(html).toContain('wal_&#60;1&#62;');
    expect(html).toContain('tx_bad');
  });
});
