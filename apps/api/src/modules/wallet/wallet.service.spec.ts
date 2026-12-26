import { LedgerType, type Prisma } from '@prisma/client';
import type { LedgerService } from './ledger.service';
import { WalletService, type WalletMovement } from './wallet.service';

// The rules of credit() and debit() alone, with the ledger and the database faked. Row locks,
// rollback and the stored balance are covered against a real database in ledger.e2e-spec.
function setup(balanceCredits: number | null) {
  const queryRaw = jest
    .fn()
    .mockResolvedValue(balanceCredits === null ? [] : [{ id: 'student-wallet', balanceCredits }]);
  const aggregate = jest.fn();
  const tx = { $queryRaw: queryRaw, ledgerEntry: { aggregate } };

  const post = jest.fn().mockResolvedValue({
    id: 'transaction-1',
    entries: [
      { walletId: 'school-wallet', balanceAfter: -999 },
      { walletId: 'student-wallet', balanceAfter: 70 },
    ],
  });
  const schoolWalletId = jest.fn().mockResolvedValue('school-wallet');
  const wallets = new WalletService({ post, schoolWalletId } as unknown as LedgerService);

  return {
    wallets,
    tx: tx as unknown as Prisma.TransactionClient,
    queryRaw,
    aggregate,
    post,
    schoolWalletId,
  };
}

const move = (type: LedgerType, amountCredits: number): WalletMovement => ({
  studentId: 'student-1',
  type,
  amountCredits,
  refType: 'ORDER',
  refId: 'ref-1',
  actorId: 'actor-1',
  note: 'ghi chú',
});

describe('WalletService (FR-WAL-02…04, B5)', () => {
  describe('lockWallet', () => {
    it('reads the wallet with a row lock', async () => {
      const { wallets, tx, queryRaw } = setup(100);

      await expect(wallets.lockWallet(tx, 'student-1')).resolves.toEqual({
        id: 'student-wallet',
        balanceCredits: 100,
      });
      const [sql, studentId] = queryRaw.mock.calls[0];
      expect(sql.join('?')).toContain('FOR UPDATE');
      expect(studentId).toBe('student-1');
    });

    it('rejects a student without a wallet', async () => {
      const { wallets, tx } = setup(null);
      await expect(wallets.lockWallet(tx, 'student-1')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    });
  });

  describe('credit', () => {
    it.each([
      [LedgerType.TOPUP_SEPAY, 'BANK'],
      [LedgerType.TOPUP_CASH, 'CASH_OFFICE'],
      [LedgerType.VOID_REVERSAL, 'CAFETERIA'],
      [LedgerType.ADJUSTMENT, 'ADJUSTMENT'],
    ])('%s moves credits from the %s wallet to the student', async (type, school) => {
      const { wallets, tx, post, schoolWalletId } = setup(0);

      await expect(wallets.credit(tx, move(type, 70))).resolves.toEqual({
        transactionId: 'transaction-1',
        balanceAfter: 70, // the student's entry, not the school's
      });
      expect(schoolWalletId).toHaveBeenCalledWith(tx, school);
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith(tx, {
        type,
        fromWalletId: 'school-wallet',
        toWalletId: 'student-wallet',
        amountCredits: 70,
        refType: 'ORDER',
        refId: 'ref-1',
        actorId: 'actor-1',
        note: 'ghi chú',
      });
    });

    it.each([LedgerType.PURCHASE, LedgerType.REFUND])('refuses %s', async (type) => {
      const { wallets, tx, post } = setup(100);
      await expect(wallets.credit(tx, move(type, 10))).rejects.toThrow('does not add credits');
      expect(post).not.toHaveBeenCalled();
    });
  });

  describe('debit', () => {
    it.each([
      [LedgerType.PURCHASE, 'CAFETERIA'],
      [LedgerType.REFUND, 'CASH_OFFICE'],
      [LedgerType.ADJUSTMENT, 'ADJUSTMENT'],
    ])('%s moves credits from the student to the %s wallet', async (type, school) => {
      const { wallets, tx, post, schoolWalletId } = setup(100);

      await expect(wallets.debit(tx, move(type, 30))).resolves.toEqual({
        transactionId: 'transaction-1',
        balanceAfter: 70,
      });
      expect(schoolWalletId).toHaveBeenCalledWith(tx, school);
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          type,
          fromWalletId: 'student-wallet',
          toWalletId: 'school-wallet',
          amountCredits: 30,
        }),
      );
    });

    it('pays a bank-transfer refund from the wallet the caller names', async () => {
      const { wallets, tx, schoolWalletId } = setup(100);
      await wallets.debit(tx, { ...move(LedgerType.REFUND, 30), counterparty: 'BANK' });
      expect(schoolWalletId).toHaveBeenCalledWith(tx, 'BANK');
    });

    it('allows a debit of the whole balance (US-POS-04-AC3)', async () => {
      const { wallets, tx, post } = setup(30);
      await wallets.debit(tx, move(LedgerType.PURCHASE, 30));
      expect(post).toHaveBeenCalledTimes(1);
    });

    it.each([
      [LedgerType.PURCHASE, 'INSUFFICIENT_BALANCE'],
      [LedgerType.REFUND, 'REFUND_EXCEEDS_BALANCE'],
      [LedgerType.ADJUSTMENT, 'ADJUSTMENT_NEGATIVE_BALANCE'],
    ])('refuses a %s one credit above the balance with %s (US-SYS-03-AC4)', async (type, code) => {
      const { wallets, tx, post } = setup(30);
      await expect(wallets.debit(tx, move(type, 31))).rejects.toMatchObject({
        code,
        status: 422,
        details: { balance: 30, total: 31 },
      });
      expect(post).not.toHaveBeenCalled();
    });

    it.each([LedgerType.TOPUP_SEPAY, LedgerType.TOPUP_CASH, LedgerType.VOID_REVERSAL])(
      'refuses %s',
      async (type) => {
        const { wallets, tx, post } = setup(100);
        await expect(wallets.debit(tx, move(type, 10))).rejects.toThrow('does not take credits');
        expect(post).not.toHaveBeenCalled();
      },
    );
  });

  describe('todaySpent (BR-04)', () => {
    it('sums purchases and reversals since midnight in Vietnam', async () => {
      const { wallets, tx, aggregate } = setup(100);
      aggregate.mockResolvedValue({ _sum: { amountCredits: -45 } });

      // 23:30 UTC on 10 March is 06:30 on 11 March in Vietnam.
      const now = new Date('2026-03-10T23:30:00Z');
      await expect(wallets.todaySpent(tx, 'student-wallet', now)).resolves.toBe(45);
      expect(aggregate).toHaveBeenCalledWith({
        where: {
          walletId: 'student-wallet',
          createdAt: { gte: new Date('2026-03-10T17:00:00Z') },
          transaction: { type: { in: [LedgerType.PURCHASE, LedgerType.VOID_REVERSAL] } },
        },
        _sum: { amountCredits: true },
      });
    });

    it.each([null, 0])('is 0 when the entries sum to %s', async (amountCredits) => {
      const { wallets, tx, aggregate } = setup(100);
      aggregate.mockResolvedValue({ _sum: { amountCredits } });
      await expect(wallets.todaySpent(tx, 'student-wallet')).resolves.toBe(0);
    });
  });
});
