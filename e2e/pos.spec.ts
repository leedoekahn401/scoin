import { expect, test } from '@playwright/test';

test('cashier scans a card, charges the student and voids the order', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Tên đăng nhập').fill('thungan1');
  await page.getByLabel('Mật khẩu').fill('demo1234');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();

  await expect(page.getByRole('button', { name: /Bánh mì/ })).toBeVisible();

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
