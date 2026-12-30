import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { expect, test, type Locator, type Page } from './fixtures';

import { DEMO_PASSWORD, readQr, signIn, signInAdmin } from './helpers';

/** Picks a student in the shared search-as-you-type picker. */
async function pickStudent(scope: Page | Locator, query: string, fullName: string) {
  await scope.getByPlaceholder('Tìm học sinh theo tên hoặc mã…').fill(query);
  await scope.getByRole('option', { name: new RegExp(fullName) }).click();
}

test('admin signs in and opens a student record', async ({ page }) => {
  await signInAdmin(page);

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

test('accountant reviews the dashboard and exports a report as CSV (US-AUTH-01-AC5)', async ({
  page,
}) => {
  await signInAdmin(page, 'ketoan@schoolcoin.vn');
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
  await signInAdmin(page);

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

test('dashboard shows today at a glance and links to pending work (US-ACC-06-AC4)', async ({
  page,
}) => {
  await signInAdmin(page);

  // FR-RPT-05: revenue, top-ups, pending work and total balance for today.
  for (const label of [
    'Doanh thu hôm nay',
    'Nạp tiền hôm nay',
    'Chờ xử lý',
    'Tổng số dư học sinh',
  ]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByText('2 chưa khớp · 1 cần kiểm tra')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Doanh thu 7 ngày' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nạp tiền 7 ngày' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Đơn hàng gần đây' })).toBeVisible();

  await expect(page.getByText('2 giao dịch chuyển khoản chưa khớp')).toBeVisible();
  await page.getByRole('link', { name: 'Xử lý ngay' }).click();
  await expect(page.getByRole('heading', { name: 'Giao dịch chuyển khoản' })).toBeVisible();

  await page.getByRole('link', { name: 'Tổng quan' }).click();
  await page.getByRole('link', { name: 'Xem báo cáo' }).click();
  await expect(page.getByRole('heading', { name: 'Báo cáo', exact: true })).toBeVisible();
});

test('accountant assigns an unmatched transfer to a student (US-ACC-02-AC1, US-ACC-02-AC2)', async ({
  page,
}) => {
  await signInAdmin(page, 'ketoan@schoolcoin.vn');
  await page.getByRole('link', { name: /Giao dịch chưa khớp/ }).click();
  await expect(page.getByRole('heading', { name: 'Giao dịch chuyển khoản' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Chưa khớp/ })).toContainText('2');

  // FR-TOP-07: assign the 150.000 ₫ transfer, which becomes 150 xu.
  const row = page.getByRole('row', { name: /150\.000/ });
  await row.getByRole('button', { name: 'Gán cho học sinh' }).click();

  const dialog = page.getByRole('dialog', { name: 'Gán cho học sinh' });
  await expect(dialog.getByText('NGUYEN VAN A chuyen tien an trua con lop 6A2')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Xác nhận gán' })).toBeDisabled();
  await pickStudent(dialog, 'Minh Anh', 'Nguyễn Minh Anh');
  await expect(dialog.getByText('Sẽ cộng 150 xu')).toBeVisible();
  await dialog.getByLabel('Ghi chú').fill('Phụ huynh xác nhận qua điện thoại');
  await dialog.getByRole('button', { name: 'Xác nhận gán' }).click();

  await expect(page.getByText('Đã gán khoản chuyển khoản cho học sinh')).toBeVisible();
  await expect(page.getByRole('row', { name: /150\.000/ })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /Chưa khớp/ })).toContainText('1');

  await page.getByRole('radio', { name: 'Đã gán' }).click();
  await expect(page.getByRole('row', { name: /150\.000/ })).toContainText(
    '→ Nguyễn Minh Anh · Trần Thị Hồng',
  );

  // The wallet was credited: 26 + 150 xu.
  await page.getByRole('link', { name: /Hoàn tiền & điều chỉnh/ }).click();
  await pickStudent(page, 'HS2026001', 'Nguyễn Minh Anh');
  await expect(page.getByText('Số dư hiện tại: 176 xu')).toBeVisible();
});

test('accountant ignores an unmatched transfer with a reason (US-ACC-02-AC3, US-ACC-06-AC3)', async ({
  page,
}) => {
  await signInAdmin(page, 'ketoan@schoolcoin.vn');
  await page.goto('/money/unmatched');

  const row = page.getByRole('row', { name: /200\.000/ });
  await row.getByRole('button', { name: 'Bỏ qua' }).click();

  // FR-TOP-07: ignoring requires a reason.
  const dialog = page.getByRole('dialog', { name: 'Bỏ qua giao dịch' });
  await expect(dialog.getByRole('button', { name: 'Bỏ qua' })).toBeDisabled();
  await dialog.getByLabel('Lý do bỏ qua').fill('Học phí, không phải SchoolCoin');
  await dialog.getByRole('button', { name: 'Bỏ qua' }).click();

  await expect(page.getByText('Đã bỏ qua giao dịch')).toBeVisible();
  await expect(page.getByRole('row', { name: /200\.000/ })).toHaveCount(0);

  await page.getByRole('radio', { name: 'Bỏ qua' }).click();
  await expect(page.getByRole('row', { name: /200\.000/ })).toContainText(
    'Lý do: Học phí, không phải SchoolCoin',
  );

  // The reconciliation report lists it with the reason (FR-RPT-04).
  await page.getByRole('link', { name: 'Báo cáo', exact: true }).click();
  await page.getByRole('tab', { name: 'Đối soát' }).click();
  await expect(page.getByRole('heading', { name: 'Đã bỏ qua' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Học phí, không phải SchoolCoin' })).toBeVisible();
});

test('accountant simulates a transfer and closes a top-up review (US-ACC-03-AC3)', async ({
  page,
}) => {
  await signInAdmin(page, 'ketoan@schoolcoin.vn');
  await page.goto('/money/unmatched');

  await page.getByRole('button', { name: 'Giả lập chuyển khoản (demo)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Giả lập chuyển khoản (demo)' });
  await dialog.getByLabel('Số tiền (₫)').fill('180000');
  await dialog.getByLabel('Nội dung chuyển khoản').fill('CK khong ro noi dung');
  await expect(dialog.getByText('Số xu tương ứng: 180 xu')).toBeVisible();
  await dialog.getByRole('button', { name: 'Giả lập', exact: true }).click();

  await expect(page.getByText('Đã tạo chuyển khoản giả lập')).toBeVisible();
  await expect(page.getByRole('row', { name: /180\.000 ₫ CK khong ro noi dung/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Chưa khớp/ })).toContainText('3');

  // Top-ups paid with a different amount wait for the accountant to check them.
  await page.getByRole('link', { name: /Nạp cần kiểm tra/ }).click();
  await expect(page.getByRole('heading', { name: 'Nạp cần kiểm tra' })).toBeVisible();
  const review = page.getByRole('row', { name: /Đặng Quang Vinh/ });
  await expect(review).toContainText('100.000 ₫');
  await expect(review).toContainText('95.500 ₫');
  await expect(review.getByRole('link', { name: 'Điều chỉnh ví' })).toHaveAttribute(
    'href',
    '/money/refunds?studentId=stu_08&tab=adjust',
  );
  await review.getByRole('button', { name: 'Đã kiểm tra' }).click();
  await expect(page.getByText('Đã đánh dấu đã kiểm tra')).toBeVisible();
  await expect(page.getByText('Không có giao dịch cần kiểm tra')).toBeVisible();
});

test('admin records a refund and sees it in the history and audit log (US-ACC-04-AC1, US-ACC-04-AC2, US-ADM-08-AC3)', async ({
  page,
}) => {
  await signInAdmin(page);
  await page.getByRole('link', { name: /Hoàn tiền & điều chỉnh/ }).click();
  await expect(page.getByRole('heading', { name: 'Hoàn tiền & điều chỉnh' })).toBeVisible();
  await expect(page.getByText('Chưa có lượt hoàn tiền')).toBeVisible();

  await pickStudent(page, 'Gia Bảo', 'Nguyễn Gia Bảo');
  await expect(page.getByText('Số dư hiện tại: 123 xu')).toBeVisible();

  // FR-RFD-01: a refund can never exceed the balance.
  await page.getByLabel('Số xu hoàn').fill('500');
  await page.getByRole('button', { name: 'Tiếp tục hoàn tiền' }).click();
  await expect(page.getByText('Số xu hoàn không được vượt quá số dư hiện có')).toBeVisible();

  await page.getByRole('button', { name: 'Hoàn toàn bộ' }).click();
  await expect(page.getByLabel('Số xu hoàn')).toHaveValue('123');
  await page.getByLabel('Số xu hoàn').fill('23');
  await page.getByRole('radio', { name: 'Chuyển khoản' }).click();
  await page.getByLabel('Ghi chú').fill('Hoàn theo đề nghị của phụ huynh');
  await page.getByRole('button', { name: 'Tiếp tục hoàn tiền' }).click();

  const dialog = page.getByRole('dialog', { name: 'Xác nhận hoàn tiền' });
  await expect(dialog).toContainText('Nguyễn Gia Bảo');
  await dialog.getByRole('button', { name: 'Xác nhận hoàn tiền' }).click();
  await expect(page.getByText('Đã ghi nhận hoàn tiền')).toBeVisible();
  await expect(page.getByText('Số dư hiện tại: 100 xu')).toBeVisible();

  const history = page.getByRole('row', { name: /Nguyễn Gia Bảo/ });
  await expect(history).toContainText('23 xu');
  await expect(history).toContainText('Chuyển khoản');
  await expect(history).toContainText('Hoàn theo đề nghị của phụ huynh');
  await expect(history).toContainText('Nguyễn Văn Thành');

  // The balance dropped to 100 xu on the student record.
  await page.goto('/students/stu_02');
  await expect(page.getByText('Hoàn tiền', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('Còn 100 xu')).toBeVisible();

  // And the refund is in the audit log under "Ví & tiền" (FR-AUD-01, FR-AUD-02).
  await page.getByRole('link', { name: 'Nhật ký thao tác' }).click();
  await page.getByLabel('Nhóm thao tác').selectOption({ label: 'Ví & tiền' });
  await expect(page.getByRole('row', { name: /Hoàn tiền/ }).first()).toBeVisible();
  await page.getByLabel('Người thực hiện').selectOption({ label: 'Nguyễn Văn Thành' });
  await expect(page.getByRole('row', { name: /Hoàn tiền/ }).first()).toContainText(
    'Nguyễn Văn Thành',
  );
});

test('admin adjusts a balance up and down with a reason (US-ACC-05-AC1, US-ACC-05-AC2, US-ACC-05-AC3)', async ({
  page,
}) => {
  await signInAdmin(page);
  await page.goto('/money/refunds?studentId=stu_01&tab=adjust');

  await expect(page.getByRole('tab', { name: 'Điều chỉnh số dư' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText('Nguyễn Minh Anh').first()).toBeVisible();

  // A reason is mandatory.
  await page.getByLabel('Số xu', { exact: true }).fill('14');
  await page.getByRole('button', { name: 'Lưu điều chỉnh' }).click();
  await expect(page.getByText('Nhập lý do điều chỉnh')).toBeVisible();

  await page.getByLabel('Lý do điều chỉnh').fill('Cộng bù do máy POS tính nhầm');
  await page.getByRole('button', { name: 'Lưu điều chỉnh' }).click();
  await expect(page.getByText('Đã điều chỉnh số dư')).toBeVisible();

  const history = page.getByRole('row', { name: /Cộng bù do máy POS tính nhầm/ });
  await expect(history).toContainText('Nguyễn Minh Anh');
  await expect(history).toContainText('14 xu');
  // The form keeps the student selected and shows the new balance straight away.
  await expect(page.getByText('Số dư hiện tại: 40 xu')).toBeVisible();

  // Debits cannot take the wallet below zero.
  await page.getByRole('radio', { name: 'Trừ xu' }).click();
  await page.getByLabel('Số xu', { exact: true }).fill('999');
  await page.getByLabel('Lý do điều chỉnh').fill('Thử trừ quá số dư');
  await page.getByRole('button', { name: 'Lưu điều chỉnh' }).click();
  await expect(page.getByText('Điều chỉnh này sẽ làm số dư âm.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Thử trừ quá số dư/ })).toHaveCount(0);

  await page.getByLabel('Số xu', { exact: true }).fill('10');
  await page.getByLabel('Lý do điều chỉnh').fill('Trừ lại khoản cộng thừa');
  await page.getByRole('button', { name: 'Lưu điều chỉnh' }).click();
  await expect(page.getByRole('row', { name: /Trừ lại khoản cộng thừa/ })).toBeVisible();
  await expect(page.getByText('Số dư hiện tại: 30 xu')).toBeVisible();

  await page.goto('/students/stu_01');
  await expect(page.getByText('30xu')).toBeVisible();
});

test('every report tab renders for any range and exports CSV', async ({ page }) => {
  await signInAdmin(page);
  await page.getByRole('link', { name: 'Báo cáo', exact: true }).click();

  // FR-RPT-01: sales.
  await expect(page.getByText('Doanh thu theo ngày')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Món bán chạy' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Theo danh mục' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Cơm tấm sườn/ }).first()).toBeVisible();

  const exportCsv = async (name: RegExp) => {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Xuất CSV' }).click();
    expect((await download).suggestedFilename()).toMatch(name);
  };
  await exportCsv(/^schoolcoin-sales-.+\.csv$/);

  // Range presets and a custom range.
  await page.getByRole('radio', { name: '30 ngày' }).click();
  await expect(page.getByText('Doanh thu theo ngày')).toBeVisible();
  await page.getByRole('radio', { name: 'Tháng này' }).click();
  await expect(page.getByText(/^Từ 01\/\d{2}\/\d{4} đến /)).toBeVisible();
  await page.getByRole('radio', { name: 'Tùy chọn' }).click();
  await expect(page.getByLabel('Từ ngày')).toBeVisible();
  await expect(page.getByLabel('Đến ngày')).toBeVisible();
  await page.getByRole('radio', { name: '7 ngày' }).click();

  // FR-RPT-02: top-ups by method.
  await page.getByRole('tab', { name: 'Nạp tiền' }).click();
  await expect(page.getByRole('heading', { name: 'Chuyển khoản SePay' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tiền mặt' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nạp tiền theo ngày' })).toBeVisible();
  await exportCsv(/^schoolcoin-topups-.+\.csv$/);

  // FR-RPT-03: outstanding balances.
  await page.getByRole('tab', { name: 'Số dư' }).click();
  await expect(page.getByRole('heading', { name: 'Số dư theo lớp' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Số dư cao nhất' })).toBeVisible();
  await expect(page.getByText('Tổng số dư học sinh')).toBeVisible();
  await exportCsv(/^schoolcoin-balances-.+\.csv$/);

  // FR-RPT-04: reconciliation.
  await page.getByRole('tab', { name: 'Đối soát' }).click();
  await expect(page.getByText('Tiền nhận')).toBeVisible();
  await expect(page.getByText('Xu đã cộng')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Chưa khớp' })).toBeVisible();
  await exportCsv(/^schoolcoin-reconciliation-.+\.csv$/);
});

test('admin records a cash top-up and gets a receipt (US-ACC-01-AC1)', async ({ page }) => {
  await signInAdmin(page);
  await page.getByRole('link', { name: 'Nạp tiền mặt' }).click();
  await expect(page.getByRole('heading', { name: 'Nạp tiền mặt', exact: true })).toBeVisible();

  // The form starts clean: no error before the user touches it.
  await expect(page.getByText('Số xu phải từ 1 đến 100.000.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Nạp xu', exact: true })).toBeDisabled();

  await pickStudent(page, 'minh anh', 'Nguyễn Minh Anh');
  await page.getByRole('button', { name: /100xu/ }).click();
  await page.getByLabel('Ghi chú').fill('Phụ huynh nộp tại văn phòng');
  await page.getByRole('button', { name: 'Nạp 100 xu' }).click();

  await expect(page.getByText('Đã nạp xu cho học sinh')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Biên nhận nạp tiền' })).toBeVisible();
  await expect(page.getByText('Số dư sau nạp')).toBeVisible();
  await expect(page.getByRole('button', { name: 'In biên nhận' })).toBeVisible();

  await page.getByRole('button', { name: 'Nạp lượt khác' }).click();
  await expect(page.getByRole('heading', { name: 'Thông tin nạp' })).toBeVisible();

  await page.goto('/students/stu_01');
  await expect(page.getByText('126xu')).toBeVisible();
});

test('admin adds, edits and deactivates a student (US-ADM-01-AC2, US-ADM-01-AC4, US-ADM-01-AC5)', async ({
  page,
}) => {
  await signInAdmin(page);
  await page.getByRole('link', { name: 'Học sinh & ví' }).click();

  await page.getByRole('button', { name: 'Thêm học sinh' }).click();
  const dialog = page.getByRole('dialog', { name: 'Thêm học sinh' });
  await dialog.getByLabel('Mã học sinh').fill('HS2026999');
  await dialog.getByLabel('Họ và tên').fill('Trần Thử Nghiệm');
  await dialog.getByLabel('Lớp').fill('6A2');
  await dialog.getByRole('button', { name: 'Thêm học sinh' }).click();
  await expect(page.getByText('Đã thêm học sinh')).toBeVisible();

  // A duplicate student code is refused.
  await page.goto('/students');
  await page.getByRole('button', { name: 'Thêm học sinh' }).click();
  await dialog.getByLabel('Mã học sinh').fill('HS2026999');
  await dialog.getByLabel('Họ và tên').fill('Trùng Mã');
  await dialog.getByLabel('Lớp').fill('6A2');
  await dialog.getByRole('button', { name: 'Thêm học sinh' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Hủy' }).click();

  await page.getByPlaceholder('Tìm theo tên hoặc mã học sinh…').fill('HS2026999');
  await page.getByRole('row', { name: /Trần Thử Nghiệm/ }).click();
  await expect(page.getByRole('heading', { name: 'Trần Thử Nghiệm' })).toBeVisible();
  await expect(page.getByText('HS2026999 · Lớp 6A2')).toBeVisible();

  await page.getByRole('button', { name: 'Sửa thông tin' }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('Lớp').fill('7A2');
  await edit.locator('[data-primary]').click();
  await expect(page.getByText('Đã lưu thông tin học sinh')).toBeVisible();
  await expect(page.getByText('HS2026999 · Lớp 7A2')).toBeVisible();

  await page.getByRole('button', { name: 'Ngừng kích hoạt' }).click();
  await page.getByRole('dialog').locator('[data-primary]').click();
  await expect(page.getByText('Đã ngừng kích hoạt học sinh')).toBeVisible();

  await page.goto('/students');
  await page.getByRole('radio', { name: 'Ngừng' }).click();
  await expect(page.getByRole('row', { name: /Trần Thử Nghiệm/ })).toBeVisible();
});

test('admin imports students from CSV', async ({ page }) => {
  await signInAdmin(page);
  await page.goto('/students');

  await page.getByRole('button', { name: 'Nhập CSV' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nhập danh sách học sinh' });
  await dialog
    .getByLabel('Hoặc dán nội dung')
    .fill('HS2026901,Lý Thị Một,6A1\nHS2026902,Lý Văn Hai,6A2\nHS2026001,Trùng Mã Cũ,6A1');
  await dialog.getByRole('button', { name: 'Nhập học sinh' }).click();
  await expect(page.getByText('Đã thêm 2 học sinh').first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Đóng' }).first().click();

  await page.getByPlaceholder('Tìm theo tên hoặc mã học sinh…').fill('Lý');
  await expect(page.getByRole('row', { name: /Lý Thị Một/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Lý Văn Hai/ })).toBeVisible();
});

test('printing gives each student with an active card a complete card (US-ADM-02-AC5)', async ({
  page,
}) => {
  await signInAdmin(page);

  // The demo students have no photo, so give one to the first.
  const photo = 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=';
  await page.goto('/students/stu_01');
  await page.getByRole('button', { name: 'Sửa thông tin' }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('Ảnh').fill(photo);
  await edit.locator('[data-primary]').click();
  await expect(page.getByText('Đã lưu thông tin học sinh')).toBeVisible();

  await page.goto('/cards');
  await page.getByLabel('Chọn Nguyễn Minh Anh').check();
  await page.getByLabel('Chọn Trần Khánh Linh').check();
  await page.getByLabel('Chọn Lý Hải Đăng').check(); // their card is locked
  await expect(page.getByText('Đã chọn 3 học sinh')).toBeVisible();
  await expect(page.getByRole('button', { name: 'In 2 thẻ' })).toBeEnabled();

  // What the printer gets: the cards alone.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'In 2 thẻ' })).toBeHidden();
  const cards = page.locator('.break-inside-avoid').filter({ visible: true });
  await expect(cards).toHaveCount(2);
  for (const [i, name] of ['Nguyễn Minh Anh', 'Trần Khánh Linh'].entries()) {
    const card = cards.nth(i);
    await expect(card.getByText(name, { exact: true })).toBeVisible();
    await expect(card.getByText('Lớp 6A1')).toBeVisible();
    const code = await readQr(card.locator('svg[height="84"]'));
    await expect(
      card.getByText(code.replace(/(.{4})(?=.)/g, '$1 '), { exact: true }),
    ).toBeVisible();
  }
  await expect(cards.first().locator('img')).toHaveAttribute('src', photo);
});

test('admin resets a PIN, locks a card and issues a new one (US-ADM-02-AC2)', async ({ page }) => {
  await signInAdmin(page);
  await page.goto('/students/stu_01');
  await expect(page.getByRole('heading', { name: 'Nguyễn Minh Anh' })).toBeVisible();

  await page.getByRole('button', { name: 'Đặt lại mã PIN' }).click();
  const pin = page.getByRole('dialog', { name: 'Đặt lại mã PIN' });
  await pin.getByLabel('Mã PIN mới').fill('4321');
  await pin.getByLabel('Nhập lại mã PIN').fill('1111');
  await pin.getByRole('button', { name: 'Lưu mã PIN' }).click();
  await expect(pin.getByText('Hai mã PIN không khớp')).toBeVisible();
  await pin.getByLabel('Nhập lại mã PIN').fill('4321');
  await pin.getByRole('button', { name: 'Lưu mã PIN' }).click();
  await expect(page.getByText('Đã cập nhật mã PIN')).toBeVisible();

  await page.getByRole('button', { name: 'Khóa thẻ', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Khóa thẻ đang dùng' })
    .getByRole('button', { name: 'Khóa thẻ' })
    .click();
  await expect(page.getByText('Đã khóa thẻ', { exact: true })).toBeVisible();
  await expect(page.getByText('Đã khóa', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Cấp thẻ mới' }).click();
  await page
    .getByRole('dialog', { name: 'Cấp thẻ mới' })
    .getByRole('button', { name: 'Cấp thẻ' })
    .click();
  await expect(page.getByText('Đã cấp thẻ mới')).toBeVisible();
  await expect(page.getByText('Đang dùng', { exact: true })).toBeVisible();
});

test('admin creates a parent account for a student and unlinks it (US-ADM-04-AC4, US-ADM-04-AC5)', async ({
  page,
}) => {
  await signInAdmin(page);
  await page.goto('/students/stu_01');
  await expect(page.getByText('1/2 phụ huynh đã liên kết')).toBeVisible();

  // FR-FAM-01: the school creates the parent account; the parent gets a set-password link.
  await page.getByRole('button', { name: 'Thêm phụ huynh' }).click();
  const dialog = page.getByRole('dialog', { name: 'Thêm phụ huynh' });
  await dialog.getByLabel('Họ và tên').fill('Nguyễn Văn Bình');
  await dialog.getByLabel('Email').fill('binh.nguyen@gmail.com');
  await dialog.getByLabel('Điện thoại').fill('0909000111');
  await dialog.getByRole('button', { name: 'Tạo & gửi liên kết' }).click();

  await expect(page.getByText('Đã tạo tài khoản và gửi email thiết lập mật khẩu')).toBeVisible();
  await expect(page.getByText('2/2 phụ huynh đã liên kết')).toBeVisible();
  await expect(page.getByRole('row', { name: /binh\.nguyen@gmail\.com/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Thêm phụ huynh' })).toBeDisabled();

  await page
    .getByRole('row', { name: /binh\.nguyen@gmail\.com/ })
    .getByRole('button', { name: 'Gỡ liên kết' })
    .click();
  await page
    .getByRole('dialog', { name: 'Gỡ liên kết phụ huynh' })
    .getByRole('button', { name: 'Gỡ liên kết' })
    .click();
  await expect(page.getByText('Đã gỡ liên kết phụ huynh')).toBeVisible();
  await expect(page.getByText('1/2 phụ huynh đã liên kết')).toBeVisible();

  // An existing parent account can be linked instead of creating a new one.
  await page.getByRole('button', { name: 'Thêm phụ huynh' }).click();
  await dialog.getByRole('radio', { name: 'Phụ huynh đã có' }).click();
  await dialog.getByRole('option', { name: /Nguyễn Văn Bình/ }).click();
  await dialog.getByRole('button', { name: 'Liên kết phụ huynh' }).click();
  await expect(page.getByText('Đã liên kết phụ huynh')).toBeVisible();
  await expect(page.getByText('2/2 phụ huynh đã liên kết')).toBeVisible();
});

test('manager maintains the menu (US-MGR-01-AC1, US-AUTH-01-AC5)', async ({ page }) => {
  await signInAdmin(page, 'quanly@schoolcoin.vn');
  await page.getByRole('link', { name: 'Thực đơn & giá' }).click();
  await expect(page.getByRole('heading', { name: 'Thực đơn & giá' })).toBeVisible();

  await page.getByRole('button', { name: 'Thêm danh mục' }).click();
  const category = page.getByRole('dialog', { name: 'Thêm danh mục' });
  await category.getByLabel('Tên danh mục').fill('Tráng miệng thử');
  await category.getByRole('button', { name: 'Thêm danh mục' }).click();
  await expect(page.getByText('Đã thêm danh mục')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tráng miệng thử' })).toBeVisible();

  await page.getByRole('button', { name: 'Thêm món' }).first().click();
  const item = page.getByRole('dialog', { name: 'Thêm món' });
  await item.getByLabel('Tên món').fill('Chè khúc bạch');
  await item.getByLabel('Danh mục').selectOption({ label: 'Tráng miệng thử' });
  await item.getByLabel('Giá').fill('12');
  await item.getByRole('button', { name: 'Thêm món' }).click();
  await expect(page.getByText('Đã thêm món')).toBeVisible();

  const row = page.getByRole('row', { name: /Chè khúc bạch/ });
  await expect(row).toContainText('12 xu');

  // Price change (FR-MENU-02) and "sold out today" (FR-MENU-03).
  await row.getByRole('button', { name: 'Sửa' }).click();
  const edit = page.getByRole('dialog', { name: 'Sửa món' });
  await edit.getByLabel('Giá').fill('15');
  await edit.getByRole('button', { name: 'Lưu món' }).click();
  await expect(page.getByText('Đã lưu món')).toBeVisible();
  await expect(row).toContainText('15 xu');

  await row.getByRole('switch', { name: 'Hết hôm nay Chè khúc bạch' }).click();
  await expect(row.getByRole('switch', { name: 'Hết hôm nay Chè khúc bạch' })).toBeChecked();
  await row.getByRole('switch', { name: 'Đang bán Chè khúc bạch' }).click();
  await expect(row.getByRole('switch', { name: 'Đang bán Chè khúc bạch' })).not.toBeChecked();

  // The manager has no access to money screens or the audit log.
  await expect(page.getByRole('link', { name: /Hoàn tiền & điều chỉnh/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Nhật ký thao tác' })).toHaveCount(0);
  await page.goto('/money/refunds');
  await expect(page.getByRole('heading', { name: 'Hoàn tiền & điều chỉnh' })).toBeVisible();
  await expect(page.getByPlaceholder('Tìm học sinh theo tên hoặc mã…')).toHaveCount(0);
});

// Every page of the admin app, read from its route folders, so a new page is checked too.
const STUDENT_PAGE = '/students/stu_01';
const ADMIN_PATHS = readdirSync(join(__dirname, '../apps/admin/src/app/(app)'), {
  recursive: true,
  encoding: 'utf8',
})
  .filter((file) => basename(file) === 'page.tsx')
  .map((file) => (file === 'page.tsx' ? '/' : `/${dirname(file)}`))
  .map((path) => (path === '/students/[id]' ? STUDENT_PAGE : path));

// The pages each role may use (SRS 4.12), written out apart from the code that enforces them.
const MONEY_PATHS = ['/money/cash', '/money/unmatched', '/money/review', '/money/refunds'];
for (const [email, allowed] of Object.entries<string[]>({
  'admin@schoolcoin.vn': ADMIN_PATHS,
  'ketoan@schoolcoin.vn': ['/', '/students', STUDENT_PAGE, ...MONEY_PATHS, '/reports'],
  'quanly@schoolcoin.vn': ['/', '/menu', '/orders', '/reports', '/staff'],
})) {
  const denied = ADMIN_PATHS.filter((path) => !allowed.includes(path));

  test(`${email} has a menu of exactly the allowed sections and can open each (US-AUTH-01-AC5)`, async ({
    page,
  }) => {
    await signInAdmin(page, email);
    const links = await page
      .getByRole('navigation')
      .getByRole('link')
      .evaluateAll((all) => all.map((link) => link.getAttribute('href')));
    // A student's page opens from the list, not from the menu.
    expect
      .soft(links.sort(), 'menu')
      .toEqual(allowed.filter((path) => path !== STUDENT_PAGE).sort());

    const main = page.getByRole('main');
    for (const path of allowed) {
      await page.goto(path);
      await expect.soft(main.getByRole('heading', { level: 1 }), path).toBeVisible();
      // A refusal from the server shows only after loading.
      await expect.soft(main.locator('.animate-spin'), path).toHaveCount(0);
      await expect.soft(main.getByText(/^Bạn không có quyền/), path).toHaveCount(0);
    }
  });

  if (denied.length === 0) continue;
  test(`${email} finds no data or form at any other address (US-AUTH-01-AC5)`, async ({ page }) => {
    await signInAdmin(page, email);
    const main = page.getByRole('main');
    for (const path of denied) {
      await page.goto(path);
      await expect.soft(main.getByText(/^Bạn không có quyền/), path).toBeVisible();
      await expect.soft(main.locator('input, select, textarea, table'), path).toHaveCount(0);
      // "Thử lại" only repeats the refused request; any other button could open a form.
      await expect
        .soft(main.getByRole('button').filter({ hasNotText: 'Thử lại' }), path)
        .toHaveCount(0);
    }
  });
}

test('only the admin gets the print link and wallet history on a student page', async ({
  page,
}) => {
  const printLink = page.getByRole('main').getByRole('link', { name: 'In thẻ' });
  const history = page.getByRole('heading', { name: 'Lịch sử ví' });
  await signInAdmin(page);
  await page.goto(STUDENT_PAGE);
  await expect(printLink).toHaveAttribute('href', '/cards?ids=stu_01');
  await expect(history).toBeVisible();

  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await expect(page).toHaveURL(/\/login/);
  await signInAdmin(page, 'ketoan@schoolcoin.vn');
  await page.goto(STUDENT_PAGE);
  await expect(page.getByText('Mỗi học sinh có một thẻ đang dùng')).toBeVisible();
  await expect(printLink).toHaveCount(0);
  // The API gives the history to the admin only; the mock API would let the accountant read it.
  await expect(history).toHaveCount(0);
});

test('manager filters today orders and voids one with a reason (US-MGR-03-AC1, US-MGR-03-AC3)', async ({
  page,
}) => {
  await signInAdmin(page, 'quanly@schoolcoin.vn');
  await page.getByRole('link', { name: 'Đơn hàng hôm nay' }).click();
  await expect(page.getByRole('heading', { name: 'Đơn hàng hôm nay' })).toBeVisible();

  await page.getByRole('radio', { name: 'Đã hủy' }).click();
  await expect(page.getByText('1 đơn', { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'Hoàn tất' }).click();

  await page.getByPlaceholder('Tìm học sinh hoặc lớp…').fill('Phạm Thu Hà');
  const row = page.getByRole('row', { name: /Phạm Thu Hà/ }).first();
  await row.getByRole('button', { name: 'Hủy đơn' }).click();

  const dialog = page.getByRole('dialog', { name: 'Hủy đơn hàng' });
  await expect(dialog.getByRole('button', { name: 'Hủy đơn' })).toBeDisabled();
  await dialog.getByLabel('Lý do hủy').fill('Bấm nhầm món');
  await dialog.getByRole('button', { name: 'Hủy đơn' }).click();
  await expect(page.getByText('Đã hủy đơn hàng')).toBeVisible();

  await page.getByRole('radio', { name: 'Đã hủy' }).click();
  await expect(page.getByRole('row', { name: /Phạm Thu Hà/ }).first()).toContainText('Đã hủy');
});

test('admin adds a cashier, then deactivates the account', async ({ page }) => {
  await signInAdmin(page);
  await page.getByRole('link', { name: 'Nhân sự & vai trò' }).click();
  await expect(page.getByRole('heading', { name: 'Nhân sự & vai trò' })).toBeVisible();

  await page.getByRole('button', { name: 'Thêm nhân viên' }).click();
  const dialog = page.getByRole('dialog', { name: 'Thêm nhân viên' });
  await dialog.getByLabel('Vai trò').selectOption({ label: 'Thu ngân' });
  await dialog.getByLabel('Họ và tên').fill('Đỗ Thị Thử');
  await dialog.getByLabel('Tên đăng nhập').fill('thungan9');
  await dialog.getByLabel('Mật khẩu tạm').fill('ngan');
  await dialog.getByRole('button', { name: 'Thêm nhân viên' }).click();
  await expect(dialog.getByText('Mật khẩu tối thiểu 8 ký tự')).toBeVisible();
  await dialog.getByLabel('Mật khẩu tạm').fill('matkhau123');
  await dialog.getByRole('button', { name: 'Thêm nhân viên' }).click();
  await expect(page.getByText('Đã thêm nhân viên')).toBeVisible();

  await page.getByRole('radio', { name: 'Thu ngân' }).click();
  const row = page.getByRole('row', { name: /Đỗ Thị Thử/ });
  await expect(row).toContainText('thungan9');
  await expect(page.getByRole('row', { name: /Trần Thị Hồng/ })).toHaveCount(0);

  await row.getByRole('button', { name: 'Sửa' }).click();
  const edit = page.getByRole('dialog', { name: 'Sửa nhân viên' });
  await edit.getByRole('button', { name: 'Ngừng hoạt động' }).click();
  await expect(page.getByText('Đã ngừng hoạt động')).toBeVisible();
});

test('admin registers a kiosk device and revokes it (US-ADM-07-AC1)', async ({ page }) => {
  await signInAdmin(page);
  await page.getByRole('link', { name: 'Thiết bị kiosk' }).click();
  await expect(page.getByRole('heading', { name: 'Thiết bị kiosk' })).toBeVisible();

  await page.getByRole('button', { name: 'Đăng ký kiosk' }).click();
  const dialog = page.getByRole('dialog', { name: 'Đăng ký kiosk' });
  await dialog.getByLabel('Tên thiết bị').fill('Kiosk căng tin tầng 2');
  await dialog.getByRole('button', { name: 'Đăng ký', exact: true }).click();

  // The device key is shown exactly once.
  const created = page.getByRole('dialog', { name: 'Thiết bị đã đăng ký' });
  await expect(created.getByText(/^kd_[0-9a-f]{32}$/)).toBeVisible();
  await created.getByRole('button', { name: 'Đã lưu khóa' }).click();

  const row = page.getByRole('row', { name: /Kiosk căng tin tầng 2/ });
  await expect(row).toContainText('Đang hoạt động');
  await expect(row).toContainText('Chưa kết nối');

  await row.getByRole('button', { name: 'Thu hồi' }).click();
  await page
    .getByRole('dialog', { name: 'Thu hồi thiết bị' })
    .getByRole('button', { name: 'Thu hồi' })
    .click();
  await expect(page.getByText('Đã thu hồi thiết bị')).toBeVisible();
  await expect(row).toContainText('Đã thu hồi');
});

test('staff recover a forgotten password; parents and cashiers cannot sign in here (US-AUTH-03-AC3, US-AUTH-01-AC6)', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Quên mật khẩu?' }).click();
  await expect(page.getByRole('heading', { name: 'Quên mật khẩu' })).toBeVisible();
  await page.getByLabel('Email').fill('ketoan@schoolcoin.vn');
  await page.getByRole('button', { name: 'Gửi liên kết đặt lại' }).click();
  await page.getByRole('link', { name: 'Mở liên kết trong email (demo)' }).click();

  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('ketoanmoi1');
  await page.getByLabel('Nhập lại mật khẩu mới').fill('ketoanmoi1');
  await page.getByRole('button', { name: 'Cập nhật mật khẩu' }).click();
  await expect(page.getByText('Mật khẩu đã được cập nhật.')).toBeVisible();

  await signIn(page, 'ketoan@schoolcoin.vn', 'ketoanmoi1');
  await expect(page.getByRole('heading', { name: /^Chào / })).toBeVisible();
  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await expect(page).toHaveURL(/\/login/);

  // A parent's link belongs to the parent app, so the admin app does not offer it.
  await page.goto('/forgot-password');
  await expect(page.getByRole('heading', { name: 'Quên mật khẩu' })).toBeVisible();
  await page.getByLabel('Email').fill('lan.nguyen@gmail.com');
  await page.getByRole('button', { name: 'Gửi liên kết đặt lại' }).click();
  await expect(page.getByText(/Nếu email này có tài khoản/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mở liên kết trong email (demo)' })).toHaveCount(0);

  // A parent account has no place in the admin app.
  await signIn(page, 'lan.nguyen@gmail.com', DEMO_PASSWORD);
  await expect(page.getByRole('heading', { name: /^Chào / })).toHaveCount(0);
  await expect(page).toHaveURL(/\/login/);
});
