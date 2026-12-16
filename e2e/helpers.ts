import { expect, type Locator, type Page } from '@playwright/test';
import {
  BinaryBitmap,
  HybridBinarizer,
  QRCodeDecoderErrorCorrectionLevel,
  QRCodeEncoder,
  QRCodeReader,
  RGBLuminanceSource,
} from '@zxing/library';

/** Every seeded demo account shares this password. */
export const DEMO_PASSWORD = 'demo1234';

/** Signs in through the shared login screen (email for parent/admin, username for the POS). */
export async function signIn(
  page: Page,
  identifier: string,
  password: string = DEMO_PASSWORD,
  identifierLabel: 'Email' | 'Tên đăng nhập' = 'Email',
) {
  await page.goto('/login');
  await page.getByLabel(identifierLabel).fill(identifier);
  await page.getByLabel('Mật khẩu').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
}

/** Signs in to the admin app and waits for the dashboard greeting. */
export async function signInAdmin(page: Page, email = 'admin@schoolcoin.vn') {
  await signIn(page, email);
  await expect(page.getByRole('heading', { name: /^Chào / })).toBeVisible();
}

/** Signs in to the parent app as the seeded two-child parent. */
export async function signInParent(page: Page, email = 'lan.nguyen@gmail.com') {
  await signIn(page, email);
  await expect(page.getByRole('heading', { name: /^Chào / })).toBeVisible();
}

/** Signs in to the POS and waits for the menu grid. */
export async function signInCashier(page: Page, username = 'thungan1') {
  await signIn(page, username, DEMO_PASSWORD, 'Tên đăng nhập');
  await expect(page.getByRole('button', { name: /Bánh mì/ })).toBeVisible();
}

/**
 * Pins the browser clock to 13:00 Vietnam time today. The demo seed only holds orders that
 * have "already happened", so screens about today's orders are empty early in the morning;
 * call this before the first navigation in tests that read those orders.
 */
export async function pinClockAfterLunch(page: Page) {
  const vnDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
    new Date(),
  );
  await page.clock.setFixedTime(new Date(`${vnDate}T13:00:00+07:00`));
}

/** The QR code of a text, as rows of dark (true) and light cells. */
export function qrMatrix(text: string): boolean[][] {
  const matrix = QRCodeEncoder.encode(text, QRCodeDecoderErrorCorrectionLevel.M).getMatrix();
  return Array.from(matrix.getArray(), (row) => Array.from(row, (cell) => cell === 1));
}

/** Reads a QR code drawn as an SVG, the way a scanner reads the printed one. */
export async function readQr(svg: Locator): Promise<string> {
  const size = 400;
  const gray = await svg.evaluate(async (el, size) => {
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(el))}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(image, 40, 40, size - 80, size - 80);
    return Array.from(ctx.getImageData(0, 0, size, size).data).filter((_, i) => i % 4 === 0);
  }, size);
  const source = new RGBLuminanceSource(Uint8ClampedArray.from(gray), size, size);
  return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
}
