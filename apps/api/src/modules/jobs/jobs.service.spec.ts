import { Role, UserStatus } from '@prisma/client';
import type { TopUpEvent } from '@schoolcoin/types';
import { prisma } from '../../prisma';
import type { MailService } from '../notifications/mail.service';
import { topUpEvents } from '../payments/payment-events';
import type { ConsistencyReport, LedgerService } from '../wallet/ledger.service';
import { JobsService, startJobs } from './jobs.service';

afterEach(() => jest.restoreAllMocks());

describe('Background expiry jobs and consistency check (FR-TOP-09, FR-REQ-04, FR-WAL-05)', () => {
  describe('expire overdue PENDING top-ups and emit EXPIRED SSE events (FR-TOP-09)', () => {
    it('returns expired top-up IDs and emits one EXPIRED event per updated row (US-SYS-02-AC1)', async () => {
      const received: TopUpEvent[] = [];
      const onEvent = (event: TopUpEvent) => received.push(event);
      topUpEvents.on('event', onEvent);

      try {
        jest
          .spyOn(prisma, '$queryRaw')
          .mockResolvedValueOnce([{ id: 'topup-1' }, { id: 'topup-2' }] as never)
          .mockResolvedValueOnce([] as never);

        const jobs = new JobsService(prisma);
        const now = new Date('2026-04-01T00:30:00.000Z');

        await expect(jobs.expireTopUps(now)).resolves.toEqual(['topup-1', 'topup-2']);
        expect(received).toEqual([
          { type: 'EXPIRED', topUpId: 'topup-1' },
          { type: 'EXPIRED', topUpId: 'topup-2' },
        ]);

        // Zero expired rows -> emits nothing.
        received.length = 0;
        await expect(jobs.expireTopUps(now)).resolves.toEqual([]);
        expect(received).toEqual([]);
      } finally {
        topUpEvents.off('event', onEvent);
      }
    });
  });

  describe('expire overdue PENDING and APPROVED credit requests (FR-REQ-04)', () => {
    it('updates PENDING and APPROVED requests past expiresAt to EXPIRED (US-SYS-02-AC2)', async () => {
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
  });

  describe('stay silent when ledger consistency check is clean (FR-WAL-05)', () => {
    it('does not query admins or send email when mismatches are empty and totalCredits is 0 (US-SYS-03-AC6)', async () => {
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
  });

  describe('log and alert active ADMIN users on any mismatch (FR-WAL-05)', () => {
    it('logs and emails active council admins with HTML-escaped details on wallet/tx mismatch (US-SYS-03-AC6)', async () => {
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

    it('alerts when only totalCredits != 0, tolerates zero admins, and continues past individual SMTP errors (US-SYS-03-AC6)', async () => {
      const totalOnlyReport: ConsistencyReport = {
        walletMismatches: [],
        unbalancedTransactionIds: [],
        totalCredits: 5,
      };
      const ledger = {
        checkConsistency: jest.fn().mockResolvedValue(totalOnlyReport),
      } as unknown as LedgerService;
      const send = jest
        .fn()
        .mockRejectedValueOnce(new Error('SMTP fail'))
        .mockResolvedValueOnce(undefined);
      const mail = { send } as unknown as MailService;
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

      // Zero active admins -> returns report without emailing.
      jest.spyOn(prisma.user, 'findMany').mockResolvedValueOnce([] as never);
      const jobs = new JobsService(prisma, ledger, mail);
      await expect(jobs.consistencyCheck()).resolves.toEqual(totalOnlyReport);
      expect(send).not.toHaveBeenCalled();

      // Partial SMTP failure -> still emails remaining active admin and logs error.
      jest
        .spyOn(prisma.user, 'findMany')
        .mockResolvedValueOnce([
          { email: 'admin1@schoolcoin.local' },
          { email: 'admin2@schoolcoin.local' },
        ] as never);
      await expect(jobs.consistencyCheck()).resolves.toEqual(totalOnlyReport);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1]![2]).toContain('Không có ví lệch số dư');
      expect(send.mock.calls[1]![2]).toContain('Không có giao dịch lệch vế');
      expect(errorSpy).toHaveBeenCalledWith('[jobs] Could not send consistency alert email');
    });
  });

  describe('startJobs schedule (B9)', () => {
    it('expires top-ups every minute and requests every hour, and checks the ledger at 02:00 Vietnam time (US-SYS-02-AC1, US-SYS-02-AC2, US-SYS-03-AC6)', () => {
      const jobs = {
        expireTopUps: jest.fn().mockResolvedValue([]),
        expireRequests: jest.fn().mockResolvedValue(undefined),
        consistencyCheck: jest.fn().mockResolvedValue(undefined),
      };
      const runs = () => Object.values(jobs).map((job) => job.mock.calls.length);

      jest.useFakeTimers({ now: new Date('2026-03-01T00:30:30+07:00') });
      const handles = startJobs(jobs as unknown as JobsService);
      try {
        jest.advanceTimersByTime(60_000); // 00:31:30
        expect(runs()).toEqual([1, 0, 0]);
        jest.advanceTimersByTime(88 * 60_000); // 01:59:30
        expect(runs()).toEqual([89, 1, 0]);
        jest.advanceTimersByTime(60_000); // 02:00:30
        expect(runs()).toEqual([90, 2, 1]);
      } finally {
        for (const job of handles) void job.stop();
        jest.useRealTimers();
      }
    });
  });
});
