import { LedgerType, Prisma } from '@prisma/client';
import { postLedgerTransaction, schoolWalletId, type Posting } from './ledger.service';

// The checks made before a posting is written. The database guards, locking and
// checkConsistency() are SQL, so ledger.e2e-spec covers them against a real database.
const student = { id: 'student-wallet', kind: 'STUDENT', balanceCredits: 30 };
const cafeteria = { id: 'cafeteria-wallet', kind: 'CAFETERIA', balanceCredits: 0 };

function setup(wallets: object[] = [student, cafeteria]) {
  const queryRaw = jest.fn().mockResolvedValue(wallets);
  const create = jest.fn().mockResolvedValue({ id: 'transaction-1', entries: [] });
  const tx = { $queryRaw: queryRaw, ledgerTransaction: { create } };
  return { tx: tx as unknown as Prisma.TransactionClient, queryRaw, create };
}

const purchase: Posting = {
  type: LedgerType.PURCHASE,
  fromWalletId: student.id,
  toWalletId: cafeteria.id,
  amountCredits: 30,
  refType: 'ORDER',
  refId: 'order-1',
  actorId: 'cashier-1',
};

describe('postLedgerTransaction (ADR 0006)', () => {
  it('writes one transaction with two entries that cancel out (US-SYS-03-AC1)', async () => {
    const { tx, create } = setup();
    const at = new Date('2026-03-10T01:00:00Z');

    await postLedgerTransaction(tx, { ...purchase, at });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data).toEqual({
      type: 'PURCHASE',
      amountCredits: 30,
      refType: 'ORDER',
      refId: 'order-1',
      actorId: 'cashier-1',
      note: null,
      createdAt: at,
      entries: {
        create: [
          { walletId: student.id, amountCredits: -30, createdAt: at },
          { walletId: cafeteria.id, amountCredits: 30, createdAt: at },
        ],
      },
    });
  });

  it.each([0, -1, 1.5, NaN, Infinity])('refuses an amount of %s', async (amountCredits) => {
    const { tx, queryRaw, create } = setup();
    await expect(postLedgerTransaction(tx, { ...purchase, amountCredits })).rejects.toThrow(
      'positive whole number',
    );
    expect(queryRaw).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a movement within one wallet', async () => {
    const { tx, create } = setup();
    await expect(
      postLedgerTransaction(tx, { ...purchase, toWalletId: student.id }),
    ).rejects.toThrow('two different wallets');
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a wallet that does not exist', async () => {
    const { tx, create } = setup([student]);
    await expect(postLedgerTransaction(tx, purchase)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses to take a student below 0 (US-SYS-03-AC4)', async () => {
    const { tx, create } = setup();
    await expect(
      postLedgerTransaction(tx, { ...purchase, amountCredits: 31 }),
    ).rejects.toMatchObject({
      code: 'INSUFFICIENT_BALANCE',
      status: 422,
      details: { balance: 30, total: 31 },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('lets a school wallet go below 0', async () => {
    const { tx, create } = setup();
    await postLedgerTransaction(tx, {
      ...purchase,
      type: LedgerType.VOID_REVERSAL,
      fromWalletId: cafeteria.id,
      toWalletId: student.id,
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('reports an event posted twice as a conflict (US-SYS-03-AC5)', async () => {
    const { tx, create } = setup();
    create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(postLedgerTransaction(tx, purchase)).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
  });

  it('passes any other database error on unchanged', async () => {
    const { tx, create } = setup();
    const failure = new Error('connection lost');
    create.mockRejectedValue(failure);
    await expect(postLedgerTransaction(tx, purchase)).rejects.toBe(failure);
  });
});

describe('schoolWalletId', () => {
  it('finds the wallet by kind, and fails loudly when it is missing', async () => {
    const findFirst = jest.fn().mockResolvedValueOnce({ id: 'bank-wallet' });
    const tx = { wallet: { findFirst } } as unknown as Prisma.TransactionClient;

    await expect(schoolWalletId(tx, 'BANK')).resolves.toBe('bank-wallet');
    expect(findFirst).toHaveBeenCalledWith({ where: { kind: 'BANK' }, select: { id: true } });

    findFirst.mockResolvedValueOnce(null);
    await expect(schoolWalletId(tx, 'BANK')).rejects.toThrow('BANK wallet is missing');
  });
});
