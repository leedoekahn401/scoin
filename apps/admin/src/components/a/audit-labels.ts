import { formatNumber } from '@schoolcoin/ui';

const ACTION_LABELS: Record<string, string> = {
  // MockEngine dot-case actions
  'card.issue': 'Cấp thẻ mới',
  'card.lock': 'Khóa thẻ',
  'card.replace': 'Thay thẻ',
  'controls.update': 'Cập nhật giới hạn chi tiêu',
  'family.link': 'Liên kết phụ huynh',
  'family.unlink': 'Gỡ liên kết phụ huynh',
  'invite.create': 'Tạo mã mời',
  'kiosk.register': 'Đăng ký kiosk',
  'kiosk.revoke': 'Thu hồi kiosk',
  'menu.category_create': 'Tạo danh mục',
  'menu.category_update': 'Sửa danh mục',
  'menu.item_create': 'Tạo món mới',
  'menu.item_update': 'Sửa món',
  'menu.price_change': 'Đổi giá món',
  'order.charge': 'Tính tiền đơn hàng',
  'order.void': 'Hủy đơn hàng',
  'parent.create': 'Tạo tài khoản phụ huynh',
  'pin.reset': 'Đặt lại mã PIN',
  'pin.set': 'Đặt mã PIN',
  'sepay.assign': 'Gán giao dịch chuyển khoản',
  'sepay.ignore': 'Bỏ qua giao dịch chuyển khoản',
  'settings.update': 'Cập nhật cài đặt',
  'student.create': 'Thêm học sinh',
  'student.deactivate': 'Ngừng kích hoạt học sinh',
  'student.import': 'Nhập danh sách học sinh',
  'student.update': 'Sửa thông tin học sinh',
  'topup.cash': 'Nạp tiền mặt',
  'topup.reviewed': 'Duyệt lượt nạp',
  'user.create': 'Tạo nhân viên',
  'user.role_change': 'Đổi vai trò',
  'user.update': 'Sửa nhân viên',
  'wallet.adjust': 'Điều chỉnh số dư',
  'wallet.refund': 'Hoàn tiền',
  // Express API UPPER_SNAKE_CASE actions
  ADJUSTMENT_CREATED: 'Điều chỉnh số dư',
  CARD_ISSUED: 'Cấp thẻ mới',
  CARD_LOCKED: 'Khóa thẻ',
  CASH_TOPUP_CREATED: 'Nạp tiền mặt',
  CONSISTENCY_CHECK: 'Kiểm tra đối chiếu sổ cái',
  KIOSK_REGISTERED: 'Đăng ký kiosk',
  KIOSK_REVOKED: 'Thu hồi kiosk',
  MENU_CATEGORY_CREATED: 'Tạo danh mục',
  MENU_CATEGORY_UPDATED: 'Sửa danh mục',
  MENU_ITEM_CREATED: 'Tạo món mới',
  MENU_ITEM_UPDATED: 'Sửa món',
  PARENT_CREATED: 'Tạo tài khoản phụ huynh',
  PARENT_LINKED: 'Liên kết phụ huynh',
  PARENT_UNLINKED: 'Gỡ liên kết phụ huynh',
  PIN_SET: 'Đặt mã PIN',
  REFUND_CREATED: 'Hoàn tiền',
  SEPAY_TX_ASSIGNED: 'Gán giao dịch chuyển khoản',
  SEPAY_TX_IGNORED: 'Bỏ qua giao dịch chuyển khoản',
  SETTINGS_UPDATED: 'Cập nhật cài đặt',
  STUDENT_CREATED: 'Thêm học sinh',
  STUDENT_UPDATED: 'Sửa thông tin học sinh',
  STUDENTS_IMPORTED: 'Nhập danh sách học sinh',
  TOPUP_REVIEWED: 'Duyệt lượt nạp',
  USER_CREATED: 'Tạo nhân viên',
  USER_UPDATED: 'Sửa nhân viên',
};

export function auditActionLabel(action: string): string | null {
  return ACTION_LABELS[action] ?? null;
}

/** Vietnamese names for the record types an audit entry can point at. */
const ENTITY_LABELS: Record<string, string> = {
  Adjustment: 'Điều chỉnh',
  Card: 'Thẻ',
  KioskDevice: 'Thiết bị kiosk',
  LedgerEntry: 'Bút toán ví',
  MenuCategory: 'Danh mục',
  MenuItem: 'Món',
  Order: 'Đơn hàng',
  Refund: 'Hoàn tiền',
  SepayTransaction: 'Giao dịch chuyển khoản',
  Setting: 'Cài đặt',
  Settings: 'Cài đặt',
  Student: 'Học sinh',
  TopUp: 'Lượt nạp',
  User: 'Tài khoản',
  Wallet: 'Ví',
};

export function auditEntityLabel(entity: string): string {
  return ENTITY_LABELS[entity] ?? entity;
}

export interface ChangeEntry {
  key: string;
  from: string;
  to: string;
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (typeof value === 'number') return formatNumber(value);
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

export function changedEntries(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): ChangeEntry[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const entries: ChangeEntry[] = [];
  for (const key of keys) {
    const oldValue = before?.[key];
    const newValue = after?.[key];
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
    entries.push({ key, from: displayValue(oldValue), to: displayValue(newValue) });
  }
  return entries;
}
