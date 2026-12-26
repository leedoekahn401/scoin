import type { PrismaClient } from '@prisma/client';
import { hashSecret } from '../../common/utils/hash';
import { verifyStudentPin } from './student-pin';

const now = new Date('2026-03-10T01:00:00Z');
let pinHash: string;
beforeAll(async () => {
  pinHash = await hashSecret('1234');
});

interface PinState {
  pinHash: string | null;
  pinFailedCount: number;
  pinLockedUntil: Date | null;
}

/** One student kept in memory, so a test can enter several PINs in a row. */
function setup(initial: Partial<PinState> = {}) {
  const student: PinState = { pinHash, pinFailedCount: 0, pinLockedUntil: null, ...initial };
  type Data = Partial<Omit<PinState, 'pinFailedCount'>> & {
    pinFailedCount: number | { increment: number };
  };
  const prisma = {
    student: {
      findUnique: async () => ({ ...student }),
      update: async ({ data: { pinFailedCount, ...rest } }: { data: Data }) => {
        Object.assign(student, rest, {
          pinFailedCount:
            typeof pinFailedCount === 'number'
              ? pinFailedCount
              : student.pinFailedCount + pinFailedCount.increment,
        });
        return { ...student };
      },
    },
  } as unknown as PrismaClient;
  return { student, enter: (pin: string, at = now) => verifyStudentPin(prisma, 's1', pin, at) };
}

describe('verifyStudentPin (BR-11)', () => {
  it('accepts the right PIN and clears earlier wrong tries', async () => {
    const { student, enter } = setup({ pinFailedCount: 4 });
    await enter('1234');
    expect(student).toMatchObject({ pinFailedCount: 0, pinLockedUntil: null });
  });

  it('counts a wrong PIN and says how many tries are left (US-POS-03-AC4)', async () => {
    const { student, enter } = setup();
    for (const attemptsLeft of [4, 3, 2, 1]) {
      await expect(enter('0000')).rejects.toMatchObject({
        code: 'PIN_INVALID',
        status: 422,
        details: { attemptsLeft },
      });
    }
    expect(student).toMatchObject({ pinFailedCount: 4, pinLockedUntil: null });
  });

  it('locks for 15 minutes on the 5th wrong PIN, even for the right one (US-POS-03-AC5)', async () => {
    const { enter } = setup({ pinFailedCount: 4 });
    const locked = {
      code: 'PIN_LOCKED',
      status: 422,
      details: { lockedUntil: '2026-03-10T01:15:00.000Z' },
    };

    await expect(enter('0000')).rejects.toMatchObject(locked);
    await expect(enter('1234', new Date('2026-03-10T01:14:59.999Z'))).rejects.toMatchObject(locked);
    await expect(enter('1234', new Date('2026-03-10T01:15:00Z'))).resolves.toBeUndefined();
  });

  it('gives 5 new tries once the lock is over', async () => {
    const { enter } = setup({ pinFailedCount: 4 });
    await expect(enter('0000')).rejects.toMatchObject({ code: 'PIN_LOCKED' });
    await expect(enter('0000', new Date('2026-03-10T01:15:00Z'))).rejects.toMatchObject({
      code: 'PIN_INVALID',
      details: { attemptsLeft: 4 },
    });
  });

  it('refuses a student without a PIN and counts no try', async () => {
    const { student, enter } = setup({ pinHash: null });
    await expect(enter('1234')).rejects.toMatchObject({ code: 'PIN_NOT_SET', status: 422 });
    expect(student.pinFailedCount).toBe(0);
  });
});
