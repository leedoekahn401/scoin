import { expect, test, type Page } from '@playwright/test';

import { pinClockAfterLunch, signIn, signInCashier } from './helpers';

/** Picks a seeded card from the demo list, the stand-in for a physical scan. */
async function pickDemoCard(page: Page, label: string) {
  await page.getByLabel('Thẻ demo').selectOption({ label });
}

/** Types a PIN on the on-screen pad. */
async function enterPin(page: Page, pin: string) {
  const dialog = page.getByRole('dialog', { name: 'Học sinh nhập mã PIN' });
  for (const digit of pin) {
    await dialog.getByRole('button', { name: digit, exact: true }).click();
  }
}

test('cashier scans a card, charges the student and voids the order (US-POS-02-AC1, US-POS-06-AC1, US-POS-04-AC1, US-POS-05-AC2)', async ({
  page,
}) => {
  await signInCashier(page);

  // A USB scanner types the card code fast and presses Enter, wherever focus is (FR-POS-03/09).
  const cardCode = await page
    .getByLabel('Thẻ demo')
    .locator('option', { hasText: 'Nguyễn Minh Anh · 6A1' })
    .getAttribute('value');
  expect(cardCode).toBeTruthy();
  await page.keyboard.type(cardCode ?? '');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Nguyễn Minh Anh', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Lớp 6A1')).toBeVisible();

  await page.getByRole('button', { name: /Bánh mì/ }).click();
  await page.getByRole('button', { name: 'Thu 15 xu' }).click();

  await expect(page.getByText('Đã thanh toán 15 xu')).toBeVisible();
  await expect(page.getByText('Số dư còn lại 11 xu')).toBeVisible();

  // Today's orders: the cashier voids their own order with a reason (FR-POS-07/08).
  await page.getByRole('link', { name: 'Đơn hôm nay' }).click();
  const row = page.getByRole('row', { name: /Nguyễn Minh Anh/ }).filter({ hasText: 'Bánh mì' });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Hủy đơn' }).click();

  const dialog = page.getByRole('dialog', { name: 'Hủy đơn hàng' });
  await dialog.getByLabel('Lý do hủy').fill('Học sinh đổi món');
  await dialog.getByRole('button', { name: 'Hủy đơn' }).click();

  await expect(page.getByText('Đã hủy đơn, hoàn 15 xu cho Nguyễn Minh Anh')).toBeVisible();
  await expect(row).toContainText('Đã hủy');
});

test('an order above the PIN threshold asks the student for a PIN (US-POS-03-AC2, US-POS-03-AC3, US-POS-03-AC4)', async ({
  page,
}) => {
  await signInCashier(page);
  await pickDemoCard(page, 'Nguyễn Gia Bảo · 8A1');
  await expect(page.getByText('Lớp 8A1')).toBeVisible();

  // 30 + 35 = 65 xu, above the 50 xu threshold (FR-POS-05).
  await page.getByRole('button', { name: /Cơm gà/ }).click();
  await page.getByRole('button', { name: /Phở bò/ }).click();
  await page.getByRole('button', { name: 'Thu 65 xu' }).click();

  const pin = page.getByRole('dialog', { name: 'Học sinh nhập mã PIN' });
  await expect(pin).toBeVisible();
  await enterPin(page, '0000');
  // One wrong entry costs exactly one attempt.
  await expect(pin.getByText(/Mã PIN không đúng\. Còn 4 lần thử/)).toBeVisible();

  await enterPin(page, '1234');
  await expect(page.getByText('Đã thanh toán 65 xu')).toBeVisible();
  await expect(page.getByText('Số dư còn lại 58 xu')).toBeVisible();

  // The result screen hands over to the next order on its own.
  await page.getByRole('button', { name: 'Đơn mới' }).click();
  await expect(page.getByText('Quét thẻ học sinh')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Thu tiền' })).toBeDisabled();
});

test('the POS declines an order the wallet cannot cover (US-POS-04-AC2)', async ({ page }) => {
  await signInCashier(page);
  await pickDemoCard(page, 'Nguyễn Minh Anh · 6A1');
  await expect(page.getByText('Lớp 6A1')).toBeVisible();

  // 26 xu in the wallet, 35 xu on the order.
  await page.getByRole('button', { name: /Phở bò/ }).click();
  await page.getByRole('button', { name: 'Thu 35 xu' }).click();

  const decline = page.getByRole('dialog', { name: 'Không thể thanh toán' });
  await expect(decline.getByText('Không đủ xu: số dư 26 xu, đơn 35 xu.')).toBeVisible();
  await decline.getByRole('button', { name: 'Đã hiểu' }).click();

  // The cart survives the decline, so the cashier can swap for something cheaper.
  await page.getByRole('button', { name: 'Bớt một Phở bò' }).click();
  await page.getByRole('button', { name: /Bánh bao/ }).click();
  await page.getByRole('button', { name: 'Thu 12 xu' }).click();
  await expect(page.getByText('Đã thanh toán 12 xu')).toBeVisible();
  await expect(page.getByText('Số dư còn lại 14 xu')).toBeVisible();
});

test('cashier builds a cart, changes quantities and switches student (US-POS-01-AC1, US-POS-01-AC3, US-POS-02-AC4)', async ({
  page,
}) => {
  await signInCashier(page);

  // Category filter.
  await page.getByRole('radio', { name: 'Đồ uống' }).click();
  await expect(page.getByRole('button', { name: /Trà sữa/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Phở bò/ })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Tất cả' }).click();

  // The cart can be prepared before a card is scanned, but not charged.
  await page.getByRole('button', { name: /Nước suối/ }).click();
  await page.getByRole('button', { name: 'Thêm một Nước suối' }).click();
  await page.getByRole('button', { name: /Sữa chua/ }).click();
  await expect(page.getByRole('button', { name: 'Thu 20 xu' })).toBeDisabled();

  await page.getByRole('button', { name: 'Bớt một Nước suối' }).click();
  await expect(page.getByRole('button', { name: 'Thu 15 xu' })).toBeDisabled();

  // Manual entry: an unknown code is refused; a real one finds the student.
  await page.getByLabel('Nhập mã thẻ').fill('KHONG-CO-THE-NAY');
  await page.getByRole('button', { name: 'Tìm' }).click();
  await expect(page.getByText('Thẻ không hợp lệ — vui lòng đến văn phòng.')).toBeVisible();

  await pickDemoCard(page, 'Trần Khánh Linh · 6A1');
  await expect(page.getByText('Trần Khánh Linh', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Thu 15 xu' })).toBeEnabled();

  // Esc (or the button) clears the student and keeps the cart.
  await page.getByRole('button', { name: 'Đổi học sinh (Esc)' }).click();
  await expect(page.getByText('Quét thẻ học sinh')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Thu 15 xu' })).toBeDisabled();

  await page.getByRole('button', { name: 'Xóa tất cả' }).click();
  await expect(page.getByText('Chạm vào món ở bên trái để thêm vào giỏ')).toBeVisible();

  // The webcam scanner opens as a fallback for a missing USB scanner (FR-POS-03).
  await page.getByRole('button', { name: 'Dùng camera' }).click();
  const webcam = page.getByRole('dialog', { name: 'Quét thẻ bằng camera' });
  await expect(webcam).toBeVisible();
  await webcam.getByRole('button', { name: 'Đóng' }).first().click();
  await expect(webcam).toBeHidden();
});

test('cashier reviews today orders, searches them and ends the shift (US-AUTH-01-AC7)', async ({
  page,
}) => {
  await pinClockAfterLunch(page);
  await signInCashier(page, 'thungan2');
  await page.getByRole('link', { name: 'Đơn hôm nay' }).click();

  await expect(page.getByText('Doanh thu')).toBeVisible();
  await expect(page.getByRole('row', { name: /Lê Hoàng Nam/ })).toBeVisible();

  await page.getByPlaceholder('Tìm theo tên học sinh').fill('Bùi Thảo My');
  await expect(page.getByRole('row', { name: /Bùi Thảo My/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Lê Hoàng Nam/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Kết ca' }).click();
  await expect(page).toHaveURL(/\/login/);

  // Signed out: the sell screen is protected again.
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/);
});

test('only cashier accounts can use the POS (US-AUTH-01-AC2, US-AUTH-01-AC6)', async ({ page }) => {
  await signIn(page, 'thungan1', 'sai-mat-khau', 'Tên đăng nhập');
  await expect(page.getByText('Tên đăng nhập hoặc mật khẩu không đúng.')).toBeVisible();

  await signIn(page, 'admin@schoolcoin.vn', 'demo1234', 'Tên đăng nhập');
  await expect(page.getByText('Tài khoản này không dùng được máy POS.')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test('a retry after a lost connection charges the student once (US-POS-04-AC7)', async ({
  page,
  context,
}) => {
  await signInCashier(page);
  await pickDemoCard(page, 'Nguyễn Minh Anh · 6A1');
  await expect(page.getByText('Lớp 6A1')).toBeVisible();
  await page.getByRole('button', { name: /Bánh mì/ }).click();

  // The charge reaches the server but its answer does not come back.
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Thu 15 xu' }).click();
  await expect(page.getByText('Mất kết nối')).toBeVisible();

  await context.setOffline(false);
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByText('Đã thanh toán 15 xu')).toBeVisible();
  await expect(page.getByText('Số dư còn lại 11 xu')).toBeVisible();

  await page.getByRole('link', { name: 'Đơn hôm nay' }).click();
  await expect(
    page.getByRole('row', { name: /Nguyễn Minh Anh/ }).filter({ hasText: 'Bánh mì' }),
  ).toHaveCount(1);
});

test('a retry of an order with a PIN charges the student once (US-POS-04-AC7)', async ({
  page,
  context,
}) => {
  await signInCashier(page);
  await pickDemoCard(page, 'Nguyễn Gia Bảo · 8A1');
  await expect(page.getByText('Lớp 8A1')).toBeVisible();
  await page.getByRole('button', { name: /Cơm gà/ }).click();
  await page.getByRole('button', { name: /Mì xào hải sản/ }).click();
  await page.getByRole('button', { name: 'Thu 58 xu' }).click();

  await context.setOffline(true);
  await enterPin(page, '1234');
  const pin = page.getByRole('dialog', { name: 'Học sinh nhập mã PIN' });
  await expect(page.getByText('Mất kết nối')).toBeVisible();
  await expect(pin).toBeHidden();

  // Closing the PIN pad must not turn the retry into a new purchase.
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await page.keyboard.press('Escape');
  await expect(pin).toBeHidden();
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await enterPin(page, '1234');
  await expect(page.getByText('Đã thanh toán 58 xu')).toBeVisible();
  await expect(page.getByText('Số dư còn lại 65 xu')).toBeVisible();
});
