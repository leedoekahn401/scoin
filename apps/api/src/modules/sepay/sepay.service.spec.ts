import type { PaymentsService } from '../payments/payments.service';
import type { SepayWebhook } from './dto/sepay-webhook.dto';
import { SepayService, toIncomingTransfer } from './sepay.service';

// B6 payload; matching, crediting and dedup are covered against a real database in topup.e2e-spec.
const payload: SepayWebhook = {
  id: 92704,
  gateway: 'Vietcombank',
  transactionDate: '2026-03-25 14:02:37',
  accountNumber: '0123499999',
  code: 'SC12345678',
  content: 'NAP TIEN SC12345678',
  transferType: 'in',
  transferAmount: 50_000,
  accumulated: 19_077_000,
  subAccount: null,
  referenceCode: 'MBVCB.3278907687',
  description: 'BankAPINotify NAP TIEN SC12345678',
};

describe('SepayService', () => {
  it('maps the webhook to a transfer, reading the date as Vietnam time', () => {
    expect(toIncomingTransfer(payload)).toMatchObject({
      id: 92704n,
      gateway: 'Vietcombank',
      accountNumber: '0123499999',
      amountVnd: 50_000,
      content: 'NAP TIEN SC12345678',
      code: 'SC12345678',
      direction: 'in',
      referenceCode: 'MBVCB.3278907687',
      receivedAt: new Date('2026-03-25T07:02:37.000Z'),
      rawPayload: payload,
    });
  });

  it('keeps outgoing transfers marked as such and tolerates a missing code', () => {
    const transfer = toIncomingTransfer({ ...payload, transferType: 'out', code: undefined });
    expect(transfer).toMatchObject({ direction: 'out', code: null });
  });

  it('hands every webhook to PaymentsService.receiveTransfer', async () => {
    const receiveTransfer = jest.fn().mockResolvedValue({});
    const service = new SepayService({ receiveTransfer } as unknown as PaymentsService);

    await service.handleWebhook(payload);

    expect(receiveTransfer).toHaveBeenCalledWith(expect.objectContaining({ id: 92704n }));
  });
});
