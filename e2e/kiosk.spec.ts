import { expect, test, type Page } from './fixtures';

import { expectTouchTargets } from './helpers';

/** Taps a demo card on the idle screen and enters the PIN on the pad. */
async function scanAndUnlock(page: Page, student: string, pin = '1234') {
  await page.goto('/');
  await page.getByRole('button', { name: student }).first().click();
  await expect(page.getByText('Nhập mã PIN', { exact: true })).toBeVisible();
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
}

test('student scans a card and sends a top-up request from the kiosk (US-KIO-03-AC1)', async ({
  page,
}) => {
  await scanAndUnlock(page, 'Nguyễn Minh Anh');

  await expect(page.getByText('Số dư của bạn')).toBeVisible();
  await page.getByRole('button', { name: 'Xin phụ huynh thêm xu' }).click();
  await page.getByRole('button', { name: /20xu/ }).click();
  await page.getByRole('button', { name: /Gửi yêu cầu 20 xu/ }).click();

  await expect(page.getByText('Đã gửi yêu cầu 20 xu')).toBeVisible();
  await expect(page.getByText('Phụ huynh sẽ nhận thông báo ngay')).toBeVisible();
});

test('kiosk shows the balance and recent transactions, then signs out (US-KIO-01-AC1, US-KIO-02-AC1, US-KIO-05-AC2)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Quét thẻ học sinh để bắt đầu' })).toBeVisible();

  await scanAndUnlock(page, 'Nguyễn Minh Anh');

  // FR-KIO-02: balance, today's spending against the limit and the last transactions.
  await expect(page.getByText('Nguyễn Minh Anh', { exact: true })).toBeVisible();
  await expect(page.getByText('Lớp 6A1')).toBeVisible();
  await expect(page.getByText('Số dư của bạn')).toBeVisible();
  await expect(page.getByText('26.000 ₫')).toBeVisible();
  await expect(page.getByText('Hạn mức 40 xu mỗi ngày')).toBeVisible();
  await expect(page.getByRole('heading', { name: '10 giao dịch gần nhất' })).toBeVisible();
  await expect(page.getByText('Cơm tấm sườn').first()).toBeVisible();

  await page.getByRole('button', { name: 'Xong' }).click();
  await expect(page.getByRole('heading', { name: 'Quét thẻ học sinh để bắt đầu' })).toBeVisible();
});

test('kiosk signs the student out after 30 seconds without input (US-KIO-05-AC1)', async ({
  page,
}) => {
  await scanAndUnlock(page, 'Nguyễn Minh Anh');
  await expect(page.getByText('Số dư của bạn')).toBeVisible();

  await page.clock.runFor(25_000);
  await expect(page.getByText(/Tự động đăng xuất sau/)).toBeVisible();
  await page.clock.runFor(6_000);
  await expect(page.getByRole('heading', { name: 'Quét thẻ học sinh để bắt đầu' })).toBeVisible();
  await expect(page.getByText('Số dư của bạn')).toHaveCount(0);
});

test('kiosk rejects a wrong PIN and lets the student back out (US-KIO-01-AC3)', async ({
  page,
}) => {
  await scanAndUnlock(page, 'Nguyễn Gia Bảo', '0000');
  // One wrong entry costs exactly one attempt.
  await expect(page.getByText(/Mã PIN không đúng\. Còn 4 lần thử/)).toBeVisible();
  await expect(page.getByText('Số dư của bạn')).toHaveCount(0);

  await page.getByRole('button', { name: 'Không phải tôi' }).click();
  await expect(page.getByRole('heading', { name: 'Quét thẻ học sinh để bắt đầu' })).toBeVisible();
});

test('student adds a note to a request and sees it listed afterwards (US-KIO-03-AC1)', async ({
  page,
}) => {
  await scanAndUnlock(page, 'Nguyễn Minh Anh');
  await page.getByRole('button', { name: 'Xin phụ huynh thêm xu' }).click();

  // Nothing can be sent before an amount is chosen.
  await expect(page.getByRole('button', { name: 'Chọn số xu' })).toBeDisabled();
  await page.getByRole('button', { name: /50xu/ }).click();
  await page.getByLabel(/Lời nhắn cho phụ huynh/).fill('Con cần mua thêm vở');
  await page.getByRole('button', { name: 'Gửi yêu cầu 50 xu' }).click();
  await expect(page.getByText('Đã gửi yêu cầu 50 xu')).toBeVisible();

  await page.getByRole('button', { name: 'Về trang chính' }).click();
  await expect(page.getByRole('heading', { name: 'Yêu cầu 7 ngày qua' })).toBeVisible();
  await expect(page.getByText('Đang chờ')).toBeVisible();

  // Backing out of the request screen returns to the balance.
  await page.getByRole('button', { name: 'Xin phụ huynh thêm xu' }).click();
  await page.getByRole('button', { name: 'Quay lại' }).click();
  await expect(page.getByText('Số dư của bạn')).toBeVisible();
});

test('kiosk blocks a fourth request on the same day and says why (US-KIO-03-AC5)', async ({
  page,
}) => {
  await scanAndUnlock(page, 'Nguyễn Minh Anh');
  for (let sent = 0; sent < 3; sent++) {
    await page.getByRole('button', { name: 'Xin phụ huynh thêm xu' }).click();
    await page.getByRole('button', { name: /20xu/ }).click();
    await page.getByRole('button', { name: 'Gửi yêu cầu 20 xu' }).click();
    await expect(page.getByText('Đã gửi yêu cầu 20 xu')).toBeVisible();
    await page.getByRole('button', { name: 'Về trang chính' }).click();
  }

  await page.getByRole('button', { name: 'Xin phụ huynh thêm xu' }).click();
  await expect(page.getByText(/tối đa 3 yêu cầu mỗi ngày/)).toBeVisible();
  await page.getByRole('button', { name: /20xu/ }).click();
  await expect(page.getByRole('button', { name: 'Gửi yêu cầu 20 xu' })).toBeDisabled();
});

test('kiosk offers the webcam scanner as a fallback', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Quét bằng camera' }).click();

  const webcam = page.getByRole('dialog', { name: 'Quét thẻ bằng camera' });
  await expect(webcam).toBeVisible();
  await webcam.getByRole('button', { name: 'Đóng' }).first().click();
  await expect(webcam).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Quét thẻ học sinh để bắt đầu' })).toBeVisible();
});

test('every button of the kiosk is at least 48 × 48 px (NFR-USE-03-AC1)', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Nguyễn Minh Anh' })).toBeVisible();
  await expectTouchTargets(page, 'scan');

  // No camera on this machine, so the dialog also shows its retry button.
  await page.getByRole('button', { name: 'Quét bằng camera' }).click();
  await expect(page.getByRole('button', { name: 'Thử lại' })).toBeVisible();
  await expectTouchTargets(page, 'webcam');

  await page.goto('/');
  await page.getByRole('button', { name: 'Nguyễn Minh Anh' }).click();
  await expect(page.getByText('Nhập mã PIN', { exact: true })).toBeVisible();
  await expectTouchTargets(page, 'PIN');

  await scanAndUnlock(page, 'Nguyễn Minh Anh');
  await expect(page.getByText('Số dư của bạn')).toBeVisible();
  await expectTouchTargets(page, 'balance');

  await page.getByRole('button', { name: 'Xin phụ huynh thêm xu' }).click();
  await page.getByRole('button', { name: /20xu/ }).click();
  await expectTouchTargets(page, 'request');
  await page.getByRole('button', { name: 'Gửi yêu cầu 20 xu' }).click();
  await expect(page.getByText('Đã gửi yêu cầu 20 xu')).toBeVisible();
  await expectTouchTargets(page, 'sent');

  // An unknown card ends on the message screen.
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Nguyễn Minh Anh' })).toBeVisible();
  await page.keyboard.type('khong-co-the-nay');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Quay lại' })).toBeVisible();
  await expectTouchTargets(page, 'message');
});
