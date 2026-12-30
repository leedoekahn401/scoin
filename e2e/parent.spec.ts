import { expect, seedTime, test, type Page } from './fixtures';

import { DEMO_PASSWORD, expectFitsAndReadable, signIn, signInParent } from './helpers';

/** Requests a reset link and follows the demo stand-in for the email (FR-AUTH-03). */
async function openResetLink(page: Page, email: string) {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Quên mật khẩu?' }).click();
  await expect(page.getByRole('heading', { name: 'Quên mật khẩu' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Gửi liên kết đặt lại' }).click();
  await expect(page.getByText(/Nếu email này có tài khoản/)).toBeVisible();
  await page.getByRole('link', { name: 'Mở liên kết trong email (demo)' }).click();
  await expect(page).toHaveURL(/\/reset-password\?token=[A-Za-z0-9_-]{43}$/);
}

test('parent tops up a child and sees the credited balance (US-PAR-03-AC5)', async ({ page }) => {
  await signInParent(page);

  await expect(page.getByRole('heading', { name: 'Chào Lan' })).toBeVisible();
  await page.getByRole('link', { name: 'Nạp xu', exact: true }).first().click();

  await expect(page.getByRole('heading', { name: 'Nạp xu', exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Nguyễn Minh Anh/ })).toBeChecked();
  await page.getByRole('button', { name: /50xu/ }).click();
  await page.getByRole('button', { name: 'Tạo mã QR' }).click();

  await expect(page.getByText('Chờ thanh toán')).toBeVisible();
  await page.getByRole('button', { name: /Giả lập chuyển khoản/ }).click();

  await expect(page.getByRole('heading', { name: 'Đã nạp 50 xu' })).toBeVisible();
  await expect(page.getByText('Số dư mới: 76 xu')).toBeVisible();
});

test('parent recovers a forgotten password and signs in with the new one (US-AUTH-03-AC3)', async ({
  page,
}) => {
  await openResetLink(page, 'lan.nguyen@gmail.com');

  await expect(page.getByRole('heading', { name: 'Đặt mật khẩu' })).toBeVisible();
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('matkhaumoi1');
  await page.getByLabel('Nhập lại mật khẩu mới').fill('matkhaumoi1');
  await page.getByRole('button', { name: 'Cập nhật mật khẩu' }).click();

  await expect(page.getByText('Mật khẩu đã được cập nhật.')).toBeVisible();
  await page.getByRole('link', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);

  // The demo shortcut still sends the seeded password, so it explains what changed.
  await page.getByRole('button', { name: /Phụ huynh \(2 con\)/ }).click();
  await expect(
    page.getByText('Tài khoản demo này đã đổi mật khẩu.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue('lan.nguyen@gmail.com');
  await expect(page.getByLabel('Mật khẩu')).toHaveValue('');

  // The old password no longer works; the new one does.
  await page.getByLabel('Email').fill('lan.nguyen@gmail.com');
  await page.getByLabel('Mật khẩu').fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page.getByText('Tên đăng nhập hoặc mật khẩu không đúng.')).toBeVisible();

  await page.getByLabel('Mật khẩu').fill('matkhaumoi1');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page.getByRole('heading', { name: 'Chào Lan' })).toBeVisible();
});

test('password reset validates the form and rejects bad or reused links (US-AUTH-02-AC3, US-AUTH-03-AC1, US-AUTH-03-AC4)', async ({
  page,
}) => {
  // No token in the link.
  await page.goto('/reset-password');
  await expect(page.getByText(/không hợp lệ hoặc bị thiếu mã xác nhận/)).toBeVisible();

  // A token the server never issued.
  await page.goto(`/reset-password?token=${'a'.repeat(43)}`);
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('matkhaumoi1');
  await page.getByLabel('Nhập lại mật khẩu mới').fill('matkhaumoi1');
  await page.getByRole('button', { name: 'Cập nhật mật khẩu' }).click();
  await expect(page.getByText(/đã hết hạn hoặc đã được sử dụng/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Yêu cầu liên kết mới' })).toBeVisible();

  // Malformed email never reaches the server.
  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill('khong-phai-email');
  await page.getByRole('button', { name: 'Gửi liên kết đặt lại' }).click();
  await expect(page.getByText('Nhập email hợp lệ')).toBeVisible();

  // An unknown address gets the same neutral answer and no link (no account enumeration).
  await page.getByLabel('Email').fill('khong.co@gmail.com');
  await page.getByRole('button', { name: 'Gửi liên kết đặt lại' }).click();
  await expect(page.getByText(/Nếu email này có tài khoản/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mở liên kết trong email (demo)' })).toHaveCount(0);

  // A real link: client-side validation first, then single use.
  await openResetLink(page, 'minh.tran@gmail.com');
  const resetUrl = page.url();
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('ngan');
  await page.getByRole('button', { name: 'Cập nhật mật khẩu' }).click();
  await expect(page.getByText('Mật khẩu tối thiểu 8 ký tự')).toBeVisible();

  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('matkhaumoi1');
  await page.getByLabel('Nhập lại mật khẩu mới').fill('matkhaukhac1');
  await page.getByRole('button', { name: 'Cập nhật mật khẩu' }).click();
  await expect(page.getByText('Hai mật khẩu không khớp')).toBeVisible();

  await page.getByLabel('Nhập lại mật khẩu mới').fill('matkhaumoi1');
  await page.getByRole('button', { name: 'Cập nhật mật khẩu' }).click();
  await expect(page.getByText('Mật khẩu đã được cập nhật.')).toBeVisible();

  await page.goto(resetUrl);
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('matkhaumoi2');
  await page.getByLabel('Nhập lại mật khẩu mới').fill('matkhaumoi2');
  await page.getByRole('button', { name: 'Cập nhật mật khẩu' }).click();
  await expect(page.getByText(/đã hết hạn hoặc đã được sử dụng/)).toBeVisible();
});

test('sign-in rejects a wrong password and protects signed-in pages (US-AUTH-01-AC2, US-AUTH-01-AC7)', async ({
  page,
}) => {
  await page.goto('/account');
  await expect(page).toHaveURL(/\/login/);

  await signIn(page, 'lan.nguyen@gmail.com', 'sai-mat-khau');
  await expect(page.getByText('Tên đăng nhập hoặc mật khẩu không đúng.')).toBeVisible();

  await page.getByLabel('Mật khẩu').fill('');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page.getByText('Nhập mật khẩu')).toBeVisible();
});

test('parent resumes a pending top-up, cancels it and sees the history (US-PAR-03-AC9, US-PAR-04-AC1)', async ({
  page,
}) => {
  await signInParent(page);

  await expect(page.getByText('Bạn có một giao dịch nạp đang chờ thanh toán')).toBeVisible();
  await page.getByRole('link', { name: 'Tiếp tục' }).click();
  await expect(page.getByText('Nguyễn Gia Bảo', { exact: true })).toBeVisible();
  await expect(page.getByText('Nội dung chuyển khoản', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Hủy giao dịch' }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await dialog.getByRole('button', { name: 'Hủy giao dịch' }).click();
  await expect(page.getByText('Đã hủy giao dịch')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Giao dịch đã hủy' })).toBeVisible();

  // The closed screen offers a fresh code for the same child.
  await page.getByRole('button', { name: 'Tạo mã mới' }).click();
  await expect(page.getByRole('radio', { name: /Nguyễn Gia Bảo/ })).toBeChecked();

  // A custom amount outside the allowed range cannot be submitted.
  await page.getByLabel('Hoặc nhập số khác').fill('5');
  await expect(page.getByRole('button', { name: 'Tạo mã QR' })).toBeDisabled();
  await page.getByLabel('Hoặc nhập số khác').fill('120');
  await expect(page.getByRole('button', { name: 'Tạo mã QR' })).toBeEnabled();

  await page.goto('/topups');
  await expect(page.getByRole('heading', { name: 'Lịch sử nạp xu' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Nguyễn Gia Bảo .* 200 xu Đã hủy/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /300 xu Đã thanh toán/ })).toBeVisible();
});

/** The mock API keeps its whole database here; tests read it, or change it and reload. */
const mockTopUps = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('schoolcoin.mock.db')!).topUps as {
        studentName: string;
        amountCredits: number;
        status: string;
      }[],
  );

test('parent repeats a paid top-up with the child and amount already chosen (US-PAR-04-AC3)', async ({
  page,
}) => {
  // The narrowest supported phone (NFR-USE-04): the link must not hide past the table's edge.
  await page.setViewportSize({ width: 360, height: 1000 });
  await signInParent(page);
  await page.goto('/topups');
  const before = await mockTopUps(page);

  const row = page.getByRole('row', { name: /Nguyễn Minh Anh .* 300 xu Đã thanh toán/ });
  await expect(row).toBeVisible();
  await expect(row.getByRole('link')).toHaveText('Nạp lại');
  await expect(row.getByRole('link')).toBeInViewport({ ratio: 1 });
  await row.getByRole('link').click();
  await expect(page.getByRole('radio', { name: /Nguyễn Minh Anh/ })).toBeChecked();
  await expect(page.getByLabel('Hoặc nhập số khác')).toHaveValue('300');
  expect(await mockTopUps(page)).toHaveLength(before.length);

  await page.getByRole('button', { name: 'Tạo mã QR' }).click();
  await expect(page.getByText('Chờ thanh toán')).toBeVisible();
  const after = await mockTopUps(page);
  expect(after).toHaveLength(before.length + 1);
  expect(after.at(-1)).toMatchObject({
    studentName: 'Nguyễn Minh Anh',
    amountCredits: 300,
    status: 'PENDING',
  });
});

test('repeating a top-up above the current maximum needs a new amount (US-PAR-04-AC4)', async ({
  page,
}) => {
  await signInParent(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('schoolcoin.mock.db')!);
    db.settings.topUpMaxCredits = 299;
    localStorage.setItem('schoolcoin.mock.db', JSON.stringify(db));
  });
  await page.goto('/topups');
  const row = page.getByRole('row', { name: /300 xu Đã thanh toán/ });
  await expect(row).toBeVisible();
  await expect(row.getByRole('link')).toHaveText('Nạp lại');
  await row.getByRole('link').click();

  const amount = page.getByLabel('Hoặc nhập số khác');
  const confirm = page.getByRole('button', { name: 'Tạo mã QR' });
  await expect(amount).toHaveValue('300');
  await expect(page.getByText('Số xu phải từ 10 đến 299.')).toBeVisible();
  await expect(confirm).toBeDisabled();

  await amount.fill('299');
  await expect(confirm).toBeEnabled();
});

test('only paid top-ups can be repeated (US-PAR-04-AC5)', async ({ page }) => {
  await signInParent(page);
  // The seed has pending, expired and paid top-ups; turn one paid top-up into a cancelled one.
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('schoolcoin.mock.db')!);
    db.topUps.find(
      (t: { studentName: string; status: string }) =>
        t.studentName === 'Nguyễn Gia Bảo' && t.status === 'PAID',
    ).status = 'CANCELLED';
    localStorage.setItem('schoolcoin.mock.db', JSON.stringify(db));
  });
  await page.goto('/topups');

  const repeat = page.getByRole('link', { name: /^Nạp lại/ });
  const paid = page.getByRole('row', { name: /Đã thanh toán/ });
  await expect(paid.first()).toBeVisible();
  await expect(paid.filter({ has: repeat })).toHaveCount(await paid.count());
  for (const status of ['Chờ thanh toán', 'Hết hạn', 'Đã hủy']) {
    const rows = page.getByRole('row', { name: new RegExp(status) });
    await expect(rows.first()).toBeVisible();
    await expect(rows.filter({ has: repeat })).toHaveCount(0);
  }
  await page
    .getByRole('row', { name: /Chờ thanh toán/ })
    .getByRole('link', { name: 'Nguyễn Gia Bảo' })
    .click();
  await expect(page).toHaveURL(/\/topup\/top_pending_demo$/);
});

test('parent sees how to pay and reopens the same pending top-up (US-PAR-03-AC4, US-PAR-03-AC7)', async ({
  page,
}) => {
  await signInParent(page);
  await page.getByRole('link', { name: 'Nạp xu', exact: true }).first().click();
  await page.getByRole('button', { name: /50xu/ }).click();
  await page.getByRole('button', { name: 'Tạo mã QR' }).click();

  const details = page.getByRole('group', { name: 'Thông tin chuyển khoản' });
  for (const label of ['Ngân hàng', 'Số tài khoản', 'Chủ tài khoản', 'Nội dung chuyển khoản']) {
    await expect(details.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(details).toContainText(/50\.000/);
  await expect(page.getByAltText('Mã QR chuyển khoản')).toBeAttached();
  await expect(page.getByText(/Mã hết hạn sau (30:00|29:\d\d)/)).toBeVisible();
  const code = (await details.textContent())!.match(/SC\d{8}/)![0];
  const topUpUrl = page.url();

  await page.goto('/topups');
  await page.goto(topUpUrl);
  await expect(details).toContainText(code);
  await expect(page.getByText('Chờ thanh toán')).toBeVisible();
});

test('pending request shows the amount, note and current balance (US-PAR-05-AC1)', async ({
  page,
}) => {
  await signInParent(page);
  await page.goto('/requests');
  await expect(page.getByRole('heading', { name: 'Yêu cầu xin xu' })).toBeVisible();

  await expect(page.getByText('Nguyễn Gia Bảo')).toBeVisible();
  await expect(page.getByText('100xu')).toBeVisible();
  await expect(page.getByText('100.000 ₫')).toBeVisible();
  await expect(page.getByText('“Con muốn mua thêm sữa buổi sáng ạ”')).toBeVisible();
  await expect(page.getByText('Số dư hiện tại: 123 xu (123.000 ₫)')).toBeVisible();
});

test('parent approves a coin request with a different amount (US-PAR-05-AC2, US-PAR-05-AC3)', async ({
  page,
}) => {
  await signInParent(page);
  await page.getByRole('link', { name: /^Yêu cầu/ }).click();
  await expect(page.getByRole('heading', { name: 'Yêu cầu xin xu' })).toBeVisible();
  await expect(page.getByText('“Con muốn mua thêm sữa buổi sáng ạ”')).toBeVisible();

  await page.getByRole('button', { name: 'Đồng ý & nạp' }).click();
  const dialog = page.getByRole('dialog', { name: 'Đồng ý và nạp xu' });
  await dialog.getByRole('button', { name: /200xu/ }).click();
  await dialog.getByRole('button', { name: 'Tiếp tục' }).click();

  // Approval creates a top-up for the chosen amount and opens its QR.
  await expect(page).toHaveURL(/\/topup\/.+/);
  await expect(page.getByText('Chờ thanh toán')).toBeVisible();
  await page.getByRole('button', { name: /Giả lập chuyển khoản/ }).click();
  await expect(page.getByRole('heading', { name: 'Đã nạp 200 xu' })).toBeVisible();
  await expect(page.getByText('Số dư mới: 323 xu')).toBeVisible();

  await page.goto('/requests');
  await expect(page.getByText('Không có yêu cầu nào đang chờ')).toBeVisible();
  await page.getByRole('radio', { name: 'Tất cả' }).click();
  await expect(page.getByText(/Nguyễn Thị Lan đã đồng ý · vừa/)).toBeVisible();
});

test('parent declines a coin request with a reason (US-PAR-05-AC5)', async ({ page }) => {
  await signInParent(page);
  await page.goto('/requests');

  await page.getByRole('button', { name: 'Từ chối' }).click();
  const dialog = page.getByRole('dialog', { name: 'Từ chối yêu cầu' });
  await dialog.getByLabel('Lý do').fill('Tuần này con đã đủ xu');
  await dialog.getByRole('button', { name: 'Từ chối' }).click();

  await expect(page.getByText('Đã từ chối yêu cầu')).toBeVisible();
  await expect(page.getByText('Không có yêu cầu nào đang chờ')).toBeVisible();
  await page.getByRole('radio', { name: 'Tất cả' }).click();
  await expect(page.getByText(/Nguyễn Thị Lan đã từ chối · vừa/)).toBeVisible();
});

test('parent reads notifications and marks them all as read (US-PAR-09-AC2, US-PAR-09-AC3)', async ({
  page,
}) => {
  await signInParent(page);

  const navLink = page.getByRole('navigation').getByRole('link', { name: /^Thông báo/ });
  await expect(navLink).toHaveText(/1/);
  await navLink.click();
  await expect(page.getByRole('heading', { name: 'Thông báo' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Nguyễn Gia Bảo xin thêm 100 xu/ })).toBeVisible();

  await page.getByRole('button', { name: 'Đánh dấu đã đọc' }).click();
  await expect(page.getByText('Đã đánh dấu tất cả đã đọc')).toBeVisible();
  await expect(navLink).toHaveText('Thông báo');

  // A request notification leads to the request list.
  await page.getByRole('button', { name: /Nguyễn Gia Bảo xin thêm 100 xu/ }).click();
  await expect(page).toHaveURL(/\/requests/);
});

test('parent sets the daily limit and low-balance alert for a child (US-PAR-06-AC2, US-PAR-07-AC1)', async ({
  page,
}) => {
  await signInParent(page);
  await page.getByRole('link', { name: 'Chi tiết' }).first().click();
  await expect(page.getByRole('heading', { name: 'Nguyễn Minh Anh' })).toBeVisible();
  await expect(page.getByText('Còn lại hôm nay 40 xu')).toBeVisible();

  // Transaction history with its filter (FR-PAR-03).
  await page.getByRole('radio', { name: 'Nạp tiền' }).click();
  await expect(page.getByText('Nạp chuyển khoản')).toBeVisible();
  await expect(page.getByText('Cơm tấm sườn')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Mua hàng' }).click();
  await expect(page.getByText('Phở bò')).toBeVisible();

  await page.getByRole('tab', { name: 'Hạn mức & cảnh báo' }).click();
  const limit = page.getByLabel('Giới hạn chi tiêu mỗi ngày', { exact: true });
  const alert = page.getByLabel('Cảnh báo khi số dư dưới', { exact: true });
  await expect(limit).toHaveValue('40');
  await expect(alert).toHaveValue('20');
  await expect(page.getByRole('button', { name: 'Lưu thiết lập' })).toBeDisabled();

  await limit.fill('60');
  await alert.fill('30');
  await page.getByRole('button', { name: 'Lưu thiết lập' }).click();
  await expect(page.getByText('Đã lưu thiết lập')).toBeVisible();
  await expect(page.getByText('Còn lại hôm nay 60 xu')).toBeVisible();

  // Turning the limit off removes it entirely.
  await page.getByRole('switch', { name: 'Bật giới hạn chi tiêu mỗi ngày' }).click();
  await expect(limit).toBeDisabled();
  await page.getByRole('button', { name: 'Lưu thiết lập' }).click();
  await expect(page.getByText('Còn lại hôm nay không giới hạn')).toBeVisible();

  await page.reload();
  await page.getByRole('tab', { name: 'Hạn mức & cảnh báo' }).click();
  await expect(page.getByLabel('Cảnh báo khi số dư dưới', { exact: true })).toHaveValue('30');
  await expect(
    page.getByRole('switch', { name: 'Bật giới hạn chi tiêu mỗi ngày' }),
  ).not.toBeChecked();
});

test('parent locks a lost card (US-PAR-08-AC3)', async ({ page }) => {
  await signInParent(page);
  await page.goto('/children/stu_01');

  await page.getByRole('tab', { name: 'Thẻ' }).click();
  await expect(page.getByText('Đang dùng')).toBeVisible();
  await page.getByRole('button', { name: 'Khóa thẻ ngay' }).click();

  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(dialog.getByText(/Khóa thẻ của Nguyễn Minh Anh\?/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Khóa thẻ' }).click();

  await expect(page.getByText('Đã khóa thẻ', { exact: true })).toBeVisible();
  await expect(page.getByText('Thẻ đã khóa. Liên hệ văn phòng để được cấp thẻ mới.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Khóa thẻ ngay' })).toHaveCount(0);
});

test('parent chooses which emails to receive, per event type (US-PAR-10-AC2)', async ({ page }) => {
  await signInParent(page);
  await page.getByRole('link', { name: 'Tài khoản' }).click();
  await expect(page.getByRole('heading', { name: 'Email thông báo' })).toBeVisible();

  // FR-NOT-04: each of the four event types has its own switch.
  const names = [
    'Nạp xu thành công',
    'Số dư xuống thấp',
    'Con gửi yêu cầu xin xu',
    'Thẻ của con bị khóa',
  ];
  for (const name of names) {
    await expect(page.getByRole('switch', { name })).toBeChecked();
  }

  await page.getByRole('switch', { name: 'Số dư xuống thấp' }).click();
  await expect(page.getByText('Đã lưu tùy chọn thông báo')).toBeVisible();
  await page.getByRole('switch', { name: 'Thẻ của con bị khóa' }).click();
  await expect(page.getByText('Đã lưu tùy chọn thông báo')).toHaveCount(2);
  await expect(page.getByRole('switch', { name: 'Thẻ của con bị khóa' })).not.toBeChecked();

  await page.reload();
  await expect(page.getByRole('switch', { name: 'Nạp xu thành công' })).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Số dư xuống thấp' })).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Con gửi yêu cầu xin xu' })).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Thẻ của con bị khóa' })).not.toBeChecked();
});

test('parent edits the profile, changes the password and signs out (US-AUTH-06-AC1, US-AUTH-06-AC2)', async ({
  page,
}) => {
  await signInParent(page);
  await page.goto('/account');

  await page.getByLabel('Số điện thoại').fill('0987654321');
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click();
  await expect(page.getByText('Đã lưu hồ sơ')).toBeVisible();

  // Wrong current password is refused.
  await page.getByLabel('Mật khẩu hiện tại').fill('sai-mat-khau');
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('matkhaumoi1');
  await page.getByLabel('Nhập lại mật khẩu mới').fill('matkhaumoi1');
  await page.getByRole('button', { name: 'Đổi mật khẩu' }).click();
  await expect(page.getByText('Mật khẩu hiện tại không đúng', { exact: false })).toBeVisible();

  await page.getByLabel('Mật khẩu hiện tại').fill(DEMO_PASSWORD);
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('matkhaumoi1');
  await page.getByLabel('Nhập lại mật khẩu mới').fill('matkhaumoi1');
  await page.getByRole('button', { name: 'Đổi mật khẩu' }).click();
  await expect(page.getByText('Đã đổi mật khẩu')).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Số điện thoại')).toHaveValue('0987654321');

  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await expect(page).toHaveURL(/\/login/);

  await signIn(page, 'lan.nguyen@gmail.com', 'matkhaumoi1');
  await expect(page.getByRole('heading', { name: 'Chào Lan' })).toBeVisible();
});

test('the parent app has no sign-up screen and asks for no invite code (US-AUTH-02-AC4)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('textbox')).toHaveCount(2);
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByLabel('Mật khẩu')).toBeVisible();
  await expect(page.getByRole('link')).toHaveText(['Quên mật khẩu?']);
  await expect(page.getByText(/đăng ký|tạo tài khoản|mã mời|mã liên kết/i)).toHaveCount(0);

  for (const path of ['/register', '/signup', '/sign-up']) {
    expect((await page.goto(path))?.status(), path).toBe(404);
  }
});

test('transactions are grouped by day, newest first (US-PAR-02-AC5)', async ({ page }) => {
  await signInParent(page);
  await page.goto('/children/stu_01');

  const days = page.locator('section').filter({ has: page.getByRole('heading', { level: 3 }) });
  await expect(days.nth(1)).toBeVisible();

  const shown: number[] = [];
  for (const day of await days.all()) {
    const [date, month] = (await day.getByRole('heading').innerText()).match(/\d+/g)!.map(Number);
    const times = (await day.getByRole('listitem').allInnerTexts()).map((row) =>
      row.match(/(\d{2}):(\d{2})/)!,
    );
    const year = seedTime.getUTCFullYear();
    for (const [, hour, minute] of times) {
      const at = new Date(Date.UTC(year, month - 1, date, Number(hour) - 7, Number(minute)));
      // Headings carry no year: a date that is still ahead belongs to last year.
      if (at.getTime() > seedTime.getTime()) at.setUTCFullYear(year - 1);
      shown.push(at.getTime());
    }
  }
  expect(shown).toEqual([...shown].sort((a, b) => b - a));
  const headings = await days.getByRole('heading').allInnerTexts();
  expect(new Set(headings).size).toBe(headings.length);
});

test.describe('phone 360 px wide', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('every screen fits and has readable text (NFR-USE-04-AC1)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const heading = (name: string | RegExp) => page.getByRole('heading', { name }).first();

    for (const [path, title] of [
      ['/login', 'Đăng nhập'],
      ['/forgot-password', 'Quên mật khẩu'],
      ['/reset-password?token=' + 'a'.repeat(43), 'Đặt mật khẩu'],
    ] as const) {
      await page.goto(path);
      await expect(heading(title)).toBeVisible();
      await expectFitsAndReadable(page, path);
    }

    await signInParent(page);
    await expect(page.getByText('Nguyễn Minh Anh').first()).toBeVisible();
    await expectFitsAndReadable(page, 'home');

    // Each screen with a text that only shows once its data has loaded.
    for (const [path, loaded] of [
      ['/topup', page.getByRole('radio', { name: /Nguyễn Minh Anh/ })],
      ['/topup/top_pending_demo', page.getByText('Chờ thanh toán')],
      ['/topups', page.getByRole('link', { name: 'Nạp lại' }).first()],
      ['/requests', page.getByText('“Con muốn mua thêm sữa buổi sáng ạ”')],
      ['/notifications', page.getByRole('button', { name: /Đánh dấu/ })],
      ['/account', page.getByRole('button', { name: 'Đăng xuất' }).last()],
    ] as const) {
      await page.goto(path);
      await expect(loaded).toBeVisible();
      await expectFitsAndReadable(page, path);
    }

    await page.goto('/requests');
    for (const [button, title] of [
      ['Đồng ý & nạp', 'Đồng ý và nạp xu'],
      ['Từ chối', 'Từ chối yêu cầu'],
    ] as const) {
      await page.getByRole('button', { name: button }).click();
      await expect(page.getByRole('dialog', { name: title })).toBeVisible();
      await expectFitsAndReadable(page, title);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: title })).toBeHidden();
    }

    await page.getByRole('radio', { name: 'Tất cả' }).click();
    await expectFitsAndReadable(page, 'all requests');

    await page.goto('/topup/top_pending_demo');
    await page.getByRole('button', { name: /Giả lập chuyển khoản/ }).click();
    await expect(heading(/^Đã nạp/)).toBeVisible();
    await expectFitsAndReadable(page, 'top-up paid');

    await page.goto('/children/stu_01');
    const tabs = page.getByRole('tab');
    await expect(tabs.first()).toBeVisible();
    for (const tab of await tabs.all()) {
      await tab.click();
      await expectFitsAndReadable(page, `child, ${await tab.textContent()}`);
    }
    await page.getByRole('button', { name: 'Khóa thẻ ngay' }).click();
    await expect(page.getByText(/Khóa thẻ của Nguyễn Minh Anh\?/)).toBeVisible();
    await expectFitsAndReadable(page, 'lock the card');
  });
});
