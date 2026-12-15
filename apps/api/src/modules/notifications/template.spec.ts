import { escapeHtml, renderEmailTemplate } from './template';

describe('UC-NOT / AC-6: HTML email template rendering and XSS escaping', () => {
  it('escapes &, <, >, ", and single quotes in escapeHtml', () => {
    expect(escapeHtml(`<script>alert("x" & 'y')</script>`)).toBe(
      '&#60;script&#62;alert(&#34;x&#34; &#38; &#39;y&#39;)&#60;/script&#62;',
    );
  });

  it('renders all four email templates with escaped variables and empty fallback for missing keys', () => {
    const newRequest = renderEmailTemplate('new-request', {
      studentName: 'An <6A1>',
      amountCredits: 50,
      noteText: 'Mua "cơm" & sữa',
      actionUrl: 'https://parent.schoolcoin.local/requests',
    });
    expect(newRequest).toContain('An &#60;6A1&#62; xin thêm 50 xu');
    expect(newRequest).toContain('Mua &#34;cơm&#34; &#38; sữa');
    expect(newRequest).not.toContain('<6A1>');

    const lowBalance = renderEmailTemplate('low-balance', {
      studentName: 'Bình',
      balanceCredits: 12,
      thresholdCredits: 20,
      actionUrl: 'https://parent.schoolcoin.local/children/1',
    });
    expect(lowBalance).toContain('Số dư của Bình sắp hết');
    expect(lowBalance).toContain('12 xu');
    expect(lowBalance).toContain('(20 xu)');

    const topUpPaid = renderEmailTemplate('topup-paid', {
      studentName: 'Chi',
      amountCredits: 100,
      amountVnd: '100.000',
      detailText: 'Đã cộng qua SePay.',
      actionUrl: 'https://parent.schoolcoin.local/children/2',
    });
    expect(topUpPaid).toContain('Đã nạp 100 xu cho Chi');
    expect(topUpPaid).toContain('100.000 ₫');
    expect(topUpPaid).toContain('Đã cộng qua SePay.');

    const cardLocked = renderEmailTemplate('card-locked', {
      studentName: "Dũng '7A2'",
      // Omit reasonText intentionally to verify missing placeholder resolves to "".
      actionUrl: 'https://parent.schoolcoin.local/children/3',
    });
    expect(cardLocked).toContain('Thẻ của Dũng &#39;7A2&#39; đã bị khóa');
    expect(cardLocked).not.toContain('{{reasonText}}');
  });
});
