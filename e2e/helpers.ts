import { expect, type Page } from '@playwright/test';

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
