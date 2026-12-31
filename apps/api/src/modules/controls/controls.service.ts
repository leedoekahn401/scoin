import type { PrismaClient } from '@prisma/client';
import type { ChildDetail, UpdateControlsDto } from '@schoolcoin/types';
import { forbidden } from '../../common/errors/http-errors';
import { prisma } from '../../prisma';
import { studentsService, type StudentsService } from '../students/students.service';
import { walletService, type WalletService } from '../wallet/wallet.service';

/** BE-3 — shared parental controls. */
export class ControlsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly students: StudentsService,
    private readonly wallets: WalletService,
  ) {}

  /** FR-CTL-01, FR-CTL-02, FR-CTL-03, FR-FAM-04 */
  async update(parentId: string, studentId: string, dto: UpdateControlsDto): Promise<ChildDetail> {
    const { dailyLimitCredits, lowBalanceThreshold } = dto;
    if (dailyLimitCredits === undefined && lowBalanceThreshold === undefined) {
      return this.students.getChild(parentId, studentId);
    }

    return this.prisma.$transaction(async (tx) => {
      const link = await tx.parentStudent.findUnique({
        where: { parentId_studentId: { parentId, studentId } },
        select: { studentId: true },
      });
      if (!link) throw forbidden('Not your child');

      // Serialize settings changes with POS charges against this wallet (FR-CTL-03).
      await this.wallets.lockWallet(tx, studentId);
      const current = await tx.student.findUniqueOrThrow({
        where: { id: studentId },
        select: { lowBalanceThreshold: true },
      });
      await tx.student.update({
        where: { id: studentId },
        data: {
          dailyLimitCredits,
          lowBalanceThreshold,
          ...(lowBalanceThreshold !== undefined &&
          lowBalanceThreshold !== current.lowBalanceThreshold
            ? { lowBalanceAlerted: false }
            : {}),
        },
      });
      return this.students.getChild(parentId, studentId, undefined, tx);
    });
  }
}

export const controlsService = new ControlsService(prisma, studentsService, walletService);
