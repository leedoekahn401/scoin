import { expect, test, type Locator, type Page } from './fixtures';

import { expectTouchTargets, qrMatrix, signIn, signInCashier } from './helpers';

/** Picks a seeded card from the demo list, the stand-in for a physical scan. */
async function pickDemoCard(page: Page, label: string) {
  await page.getByLabel('Thẻ demo').selectOption({ label });
}

/** The code of a seeded card, as a scanner would read it. */
async function demoCardCode(page: Page, label: string) {
  const option = page.getByLabel('Thẻ demo').locator('option', { hasText: label });
  return (await option.getAttribute('value'))!;
}

/** Holds a card in front of the webcam: the camera stream is a canvas with the card's QR code. */
async function holdCardToWebcam(page: Page, cardCode: string) {
  await page.evaluate((rows) => {
    const cell = 12;
    const margin = 4 * cell;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = rows.length * cell + 2 * margin;
    const ctx = canvas.getContext('2d')!;
    const draw = () => {
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'black';
      rows.forEach((row, y) =>
        row.forEach((dark, x) => {
          if (dark) ctx.fillRect(margin + x * cell, margin + y * cell, cell, cell);
        }),
      );
    };
    draw();
    // A canvas stream only sends a frame when something is drawn.
    setInterval(draw, 100);
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream();
  }, qrMatrix(cardCode));
}

/** Presses Tab until the element has focus, the way a cashier without a mouse reaches it. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reaches ${target}`);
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
  await page.keyboard.type(await demoCardCode(page, 'Nguyễn Minh Anh · 6A1'));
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

test('the POS refuses a wrong password and an admin account (US-AUTH-01-AC2, US-AUTH-01-AC6)', async ({
  page,
}) => {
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

test('cashier sells with the keyboard alone (US-POS-06-AC2)', async ({ page }) => {
  await signInCashier(page);
  const cardCode = await demoCardCode(page, 'Nguyễn Minh Anh · 6A1');

  await tabTo(page, page.getByRole('button', { name: /Bánh mì/ }));
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByLabel('Nhập mã thẻ'));
  await page.keyboard.type(cardCode);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Lớp 6A1')).toBeVisible();

  await tabTo(page, page.getByRole('button', { name: 'Thu 15 xu' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Đã thanh toán 15 xu')).toBeVisible();
  await tabTo(page, page.getByRole('button', { name: 'Đơn mới' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Quét thẻ học sinh')).toBeVisible();
});

test.describe('touch screen', () => {
  test.use({ hasTouch: true });

  test('cashier sells by touch alone, scanning the card with the webcam (US-POS-02-AC2, US-POS-06-AC2)', async ({
    page,
  }) => {
    await signInCashier(page);
    await holdCardToWebcam(page, await demoCardCode(page, 'Nguyễn Minh Anh · 6A1'));

    await page.getByRole('button', { name: /Bánh mì/ }).tap();
    await page.getByRole('button', { name: 'Dùng camera' }).tap();
    await expect(page.getByText('Nguyễn Minh Anh', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Lớp 6A1')).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Quét thẻ bằng camera' })).toBeHidden();

    await page.getByRole('button', { name: 'Thu 15 xu' }).tap();
    await expect(page.getByText('Đã thanh toán 15 xu')).toBeVisible();
    await page.getByRole('button', { name: 'Đơn mới' }).tap();
    await expect(page.getByText('Quét thẻ học sinh')).toBeVisible();
  });
});

test('every button of the POS is at least 48 × 48 px (NFR-USE-03-AC1)', async ({
  page,
  context,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible();
  await expectTouchTargets(page, 'sign-in');

  await signInCashier(page);
  await expectTouchTargets(page, 'sell, no card');

  // No camera on this machine, so the dialog also shows its retry button.
  await page.getByRole('button', { name: 'Dùng camera' }).click();
  await expect(page.getByRole('button', { name: 'Thử lại' })).toBeVisible();
  await expectTouchTargets(page, 'webcam');
  await page.keyboard.press('Escape');

  await pickDemoCard(page, 'Nguyễn Gia Bảo · 8A1');
  await expect(page.getByText('Lớp 8A1')).toBeVisible();
  await page.getByRole('button', { name: /Cơm gà/ }).click();
  await page.getByRole('button', { name: /Phở bò/ }).click();
  await expectTouchTargets(page, 'sell, card and cart');

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Thu 65 xu' }).click();
  await enterPin(page, '1234');
  await expect(page.getByText('Mất kết nối')).toBeVisible();
  await expectTouchTargets(page, 'connection lost');
  await context.setOffline(false);

  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByRole('dialog', { name: 'Học sinh nhập mã PIN' })).toBeVisible();
  await expectTouchTargets(page, 'PIN');
  await enterPin(page, '1234');
  await expect(page.getByText('Đã thanh toán 65 xu')).toBeVisible();
  await expectTouchTargets(page, 'paid');
  await page.getByRole('button', { name: 'Đơn mới' }).click();

  await pickDemoCard(page, 'Nguyễn Minh Anh · 6A1');
  await expect(page.getByText('Lớp 6A1')).toBeVisible();
  await page.getByRole('button', { name: /Phở bò/ }).click();
  await page.getByRole('button', { name: 'Thu 35 xu' }).click();
  const decline = page.getByRole('dialog', { name: 'Không thể thanh toán' });
  await expect(decline).toBeVisible();
  await expectTouchTargets(page, 'declined');
  await decline.getByRole('button', { name: 'Đã hiểu' }).click();

  await page.getByRole('link', { name: 'Đơn hôm nay' }).click();
  await expect(page.getByRole('button', { name: 'Hủy đơn' }).first()).toBeVisible();
  await page.getByPlaceholder('Tìm theo tên học sinh').fill('Nguyễn');
  await expect(page.getByRole('button', { name: 'Xóa tìm kiếm' })).toBeVisible();
  await expectTouchTargets(page, 'orders of today');
  await page.getByRole('button', { name: 'Hủy đơn' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Hủy đơn hàng' })).toBeVisible();
  await expectTouchTargets(page, 'void');
});
