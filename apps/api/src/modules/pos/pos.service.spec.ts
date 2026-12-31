import type { PrismaClient } from '@prisma/client';
import { ruleViolation } from '../../common/errors/http-errors';
import type { NotificationsService } from '../notifications/notifications.service';
import type { SettingsService } from '../settings/settings.service';
import { verifyStudentPin } from '../students/student-pin';
import type { WalletService } from '../wallet/wallet.service';
import { PosService } from './pos.service';

jest.mock('../students/student-pin');
const verifyPin = jest.mocked(verifyStudentPin);

afterEach(() => {
  jest.resetAllMocks();
  jest.restoreAllMocks();
});

// The charge rules alone: daily limit and PIN threshold (50 credits here). Idempotency, voids and
// parallel charges need the real database: pos.e2e-spec.
function setup({
  price,
  dailyLimitCredits = null,
  spent = 0,
}: {
  price: number;
  dailyLimitCredits?: number | null;
  spent?: number;
}) {
  const student = { id: 'student-1', active: true, dailyLimitCredits };
  const createOrder = jest.fn(async ({ data }) => ({
    ...data,
    id: 'order-1',
    status: 'COMPLETED',
    createdAt: new Date(),
    voidedAt: null,
    student: { fullName: 'Học sinh thử', className: '6A' },
    cashier: { fullName: 'Thu ngân' },
    items: [],
  }));
  const writeAudit = jest.fn().mockResolvedValue({});
  const db = {
    auditLog: { create: writeAudit },
    order: { findUnique: jest.fn().mockResolvedValue(null), create: createOrder },
    card: {
      findUnique: jest.fn().mockResolvedValue({ id: 'card-1', status: 'ACTIVE', student }),
    },
    menuItem: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'item-1',
          name: 'Cơm gà',
          priceCredits: price,
          available: true,
          archived: false,
          soldOutDate: null,
          category: { archived: false },
        },
      ]),
    },
    $transaction: (fn: (tx: unknown) => unknown) => fn(db),
  };
  const debit = jest.fn().mockResolvedValue({ transactionId: 'transaction-1', balanceAfter: 5 });
  const checkLowBalance = jest.fn().mockResolvedValue(undefined);
  const pos = new PosService(
    db as unknown as PrismaClient,
    {
      lockWallet: jest.fn().mockResolvedValue({ id: 'wallet-1', balanceCredits: 1_000 }),
      todaySpent: jest.fn().mockResolvedValue(spent),
      debit,
    } as unknown as WalletService,
    { pinThreshold: jest.fn().mockResolvedValue(50) } as unknown as SettingsService,
    { checkLowBalance } as unknown as NotificationsService,
  );
  const charge = (pin?: string, quantity = 1) =>
    pos.charge(
      'cashier-1',
      {
        cardCode: 'CARD',
        items: [{ menuItemId: 'item-1', quantity }],
        idempotencyKey: 'key-1',
        pin,
      },
      '10.0.0.1',
    );
  const expectNothingCharged = () => {
    expect(createOrder).not.toHaveBeenCalled();
    expect(debit).not.toHaveBeenCalled();
    expect(writeAudit).not.toHaveBeenCalled();
  };
  return { charge, createOrder, debit, writeAudit, checkLowBalance, expectNothingCharged };
}

describe('PosService.charge', () => {
  describe('daily limit (BR-04)', () => {
    it('allows a total equal to what is left today', async () => {
      const { charge, debit } = setup({ price: 10, dailyLimitCredits: 50, spent: 30 });
      await expect(charge(undefined, 2)).resolves.toMatchObject({ remainingToday: 0 });
      expect(debit).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'PURCHASE', amountCredits: 20, refId: 'order-1' }),
      );
    });

    it('declines one credit more and shows what is left (US-POS-04-AC4)', async () => {
      const { charge, expectNothingCharged } = setup({
        price: 21,
        dailyLimitCredits: 50,
        spent: 30,
      });
      await expect(charge()).rejects.toMatchObject({
        code: 'DAILY_LIMIT_REACHED',
        status: 422,
        details: { remainingToday: 20, total: 21, dailyLimit: 50 },
      });
      expectNothingCharged();
    });

    it('shows 0 left, not less, when the limit was lowered below what is spent', async () => {
      const { charge, expectNothingCharged } = setup({
        price: 1,
        dailyLimitCredits: 20,
        spent: 30,
      });
      await expect(charge()).rejects.toMatchObject({
        code: 'DAILY_LIMIT_REACHED',
        details: { remainingToday: 0 },
      });
      expectNothingCharged();
    });

    it('declines nothing without a limit', async () => {
      await expect(setup({ price: 50, spent: 500 }).charge()).resolves.toMatchObject({
        remainingToday: null,
      });
    });
  });

  describe('PIN threshold (BR-05)', () => {
    it('charges a total at the threshold without a PIN (US-POS-03-AC1)', async () => {
      const { charge, createOrder } = setup({ price: 25 });
      await expect(charge(undefined, 2)).resolves.toMatchObject({
        order: { totalCredits: 50, pinVerified: false },
      });
      expect(verifyPin).not.toHaveBeenCalled();
      expect(createOrder).toHaveBeenCalledTimes(1);
    });

    it('asks for the PIN above the threshold and charges nothing (US-POS-03-AC2)', async () => {
      const { charge, expectNothingCharged } = setup({ price: 51 });
      await expect(charge()).rejects.toMatchObject({ code: 'PIN_REQUIRED', status: 422 });
      expectNothingCharged();
    });

    it('charges with the right PIN and records it as verified (US-POS-03-AC3)', async () => {
      const { charge, debit } = setup({ price: 51 });
      await expect(charge('1234')).resolves.toMatchObject({ order: { pinVerified: true } });
      expect(verifyPin).toHaveBeenCalledWith(expect.anything(), 'student-1', '1234');
      expect(debit).toHaveBeenCalledTimes(1);
    });

    it('charges nothing when the PIN is refused (US-POS-03-AC4)', async () => {
      verifyPin.mockRejectedValue(ruleViolation('PIN_INVALID', 'Wrong PIN'));
      const { charge, expectNothingCharged } = setup({ price: 51 });
      await expect(charge('0000')).rejects.toMatchObject({ code: 'PIN_INVALID' });
      expectNothingCharged();
    });
  });

  it('writes who sold what, and from which IP, to the audit log (US-ADM-08-AC1)', async () => {
    const { charge, writeAudit } = setup({ price: 10 });
    const { order } = await charge();
    expect(writeAudit).toHaveBeenCalledTimes(1);
    expect(writeAudit).toHaveBeenCalledWith({
      data: {
        action: 'order.charge',
        entity: 'Order',
        entityId: 'order-1',
        actorId: 'cashier-1',
        after: order,
        ip: '10.0.0.1',
      },
    });
  });

  it('still succeeds when the low-balance alert fails after the charge', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { charge, checkLowBalance } = setup({ price: 10 });
    checkLowBalance.mockRejectedValue(new Error('SMTP down'));

    await expect(charge()).resolves.toMatchObject({ balanceAfter: 5 });
    expect(checkLowBalance).toHaveBeenCalledWith('student-1', 5, 15);
    expect(log).toHaveBeenCalled();
  });
});
