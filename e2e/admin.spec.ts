import { expect, test } from '@playwright/test';

test('admin signs in and opens a student record', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@schoolcoin.vn');
  await page.getByLabel('Mật khẩu').fill('demo1234');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();

  await expect(page.getByRole('heading', { name: 'Chào Thành' })).toBeVisible();
  await page.getByRole('link', { name: 'Học sinh & ví' }).click();
  await expect(page.getByRole('heading', { name: 'Học sinh' })).toBeVisible();

  await page.getByPlaceholder('Tìm theo tên hoặc mã học sinh…').fill('Nguyễn Minh Anh');
  const row = page.getByRole('row', { name: /Nguyễn Minh Anh/ });
  await expect(row).toContainText('HS2026001');
  await row.click();

  await expect(page.getByRole('heading', { name: 'Nguyễn Minh Anh' })).toBeVisible();
  await expect(page.getByText('HS2026001 · Lớp 6A1')).toBeVisible();
});

test('accountant reviews the dashboard and exports a report as CSV', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('ketoan@schoolcoin.vn');
  await page.getByLabel('Mật khẩu').fill('demo1234');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();

  await expect(page.getByRole('heading', { name: /^Chào / })).toBeVisible();
  await expect(page.getByText('Nạp tiền 7 ngày')).toBeVisible();

  // The sidebar lists only what the accountant may use (FR-AUTH-04).
  await expect(page.getByRole('link', { name: /Giao dịch chưa khớp/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Hoàn tiền & điều chỉnh/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Thực đơn & giá' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Nhật ký thao tác' })).toHaveCount(0);

  // Sales report, then the reconciliation report exported as CSV (FR-RPT-01, FR-RPT-04).
  await page.getByRole('link', { name: 'Báo cáo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Báo cáo', exact: true })).toBeVisible();
  await expect(page.getByText('Doanh thu theo ngày')).toBeVisible();

  await page.getByRole('tab', { name: 'Đối soát' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Xuất CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^schoolcoin-reconciliation-.+\.csv$/);
  await expect(page.getByText('Đã xuất báo cáo CSV')).toBeVisible();
});

test('admin previews printable cards, updates settings and filters audit logs', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@schoolcoin.vn');
  await page.getByLabel('Mật khẩu').fill('demo1234');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();

  await expect(page.getByRole('heading', { name: 'Chào Thành' })).toBeVisible();

  // Printable card preview (FR-ADM-02, demo step 1).
  await page.getByRole('link', { name: 'In thẻ học sinh' }).click();
  await expect(page.getByRole('heading', { name: 'In thẻ học sinh' })).toBeVisible();
  await page.getByLabel('Chọn Nguyễn Minh Anh').check();
  await expect(page.getByRole('button', { name: 'In 1 thẻ' })).toBeEnabled();

  // System settings update (FR-ADM-05).
  await page.getByRole('link', { name: 'Cài đặt', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cài đặt', exact: true })).toBeVisible();
  const pinThreshold = page.getByLabel('Ngưỡng yêu cầu mã PIN');
  await pinThreshold.fill('60');
  await page.getByRole('button', { name: 'Lưu cài đặt' }).click();
  await expect(page.getByText('Đã lưu cài đặt')).toBeVisible();

  // Audit log grouped filter shows the settings update (FR-AUD-02, demo step 8).
  await page.getByRole('link', { name: 'Nhật ký thao tác' }).click();
  await expect(page.getByRole('heading', { name: 'Nhật ký thao tác' })).toBeVisible();
  await page.getByLabel('Nhóm thao tác').selectOption('settings');
  await expect(page.getByRole('cell', { name: 'Cập nhật cài đặt' }).first()).toBeVisible();
});
