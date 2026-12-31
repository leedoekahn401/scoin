import type { Prisma } from '@prisma/client';
import { paymentsService, type PaymentsService } from '../payments/payments.service';
import type { IncomingTransfer } from '../payments/payment-provider';
import type { SepayWebhook } from './dto/sepay-webhook.dto';

/** SePay sends "2023-03-25 14:02:37" in Vietnam time, without an offset (B6). */
function vnTime(text: string): Date {
  const date = new Date(`${text.trim().replace(' ', 'T')}+07:00`);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

/** SePay webhook payload → the provider-neutral transfer PaymentsService understands (ADR 0007). */
export function toIncomingTransfer(payload: SepayWebhook): IncomingTransfer {
  return {
    id: BigInt(payload.id),
    gateway: payload.gateway,
    accountNumber: payload.accountNumber,
    amountVnd: payload.transferAmount,
    content: payload.content,
    code: payload.code ?? null,
    direction: payload.transferType,
    description: payload.description,
    referenceCode: payload.referenceCode,
    receivedAt: vnTime(payload.transactionDate),
    rawPayload: payload as Prisma.InputJsonValue,
  };
}

/** BE-1 — B5 "SePay webhook": dedup on id, match the code, credit the wallet. */
export class SepayService {
  constructor(private readonly payments: PaymentsService) {}

  /** FR-TOP-03, FR-TOP-04: PaymentsService.receiveTransfer() does the work. */
  async handleWebhook(payload: SepayWebhook): Promise<void> {
    await this.payments.receiveTransfer(toIncomingTransfer(payload));
  }
}

export const sepayService = new SepayService(paymentsService);
