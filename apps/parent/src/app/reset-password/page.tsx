'use client';

import { ResetPasswordScreen } from '@schoolcoin/ui';

// One page for both emailed links: the first-time setup link the school sends with a new
// parent account (FR-AUTH-02, FR-FAM-01) and the forgotten-password link (FR-AUTH-03).
export default function ResetPasswordPage() {
  return (
    <ResetPasswordScreen
      product="Phụ huynh"
      title="Đặt mật khẩu"
      description="Tạo mật khẩu mới để đăng nhập ứng dụng phụ huynh."
    />
  );
}
