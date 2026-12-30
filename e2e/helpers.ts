import { expect, type Locator, type Page } from '@playwright/test';
import {
  BinaryBitmap,
  HybridBinarizer,
  QRCodeDecoderErrorCorrectionLevel,
  QRCodeEncoder,
  QRCodeReader,
  RGBLuminanceSource,
} from '@zxing/library';
import axe from 'axe-core';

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

/** Lets opening dialogs and fades end, so sizes and colors are the final ones. */
async function settle(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity,
            ).length,
      ),
    )
    .toBe(0);
}

/** Every button and link on the screen is at least 48 × 48 px (NFR-USE-03). */
export async function expectTouchTargets(page: Page, screen: string) {
  await settle(page);
  const { measured, small } = await page.evaluate(() => {
    const targets = [...document.querySelectorAll<HTMLElement>('button, a[href], [role="button"]')]
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ el, box }) => box.width > 0 && el.checkVisibility({ visibilityProperty: true }));
    return {
      measured: targets.length,
      small: targets
        // Half a pixel of slack for fractional layout.
        .filter(({ box }) => box.width < 47.5 || box.height < 47.5)
        .map(({ el, box }) => {
          const name = el.getAttribute('aria-label') ?? el.textContent?.trim();
          return `${name}: ${Math.round(box.width)} × ${Math.round(box.height)}`;
        }),
    };
  });
  expect(measured, `${screen}: no button found`).toBeGreaterThan(0);
  expect.soft(small, `${screen}: buttons under 48 × 48 px`).toEqual([]);
}

/** Nothing scrolls sideways and all text has a contrast of at least 4.5:1 (NFR-USE-04). */
export async function expectFitsAndReadable(page: Page, screen: string) {
  await settle(page);
  const sideways = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('*')]
      .filter((el) => {
        const { overflowX } = getComputedStyle(el);
        const scrolls = el === document.documentElement || /auto|scroll/.test(overflowX);
        return scrolls && el.scrollWidth > el.clientWidth + 1;
      })
      .map(
        (el) =>
          `${el.getAttribute('aria-label') ?? el.tagName}: ${el.scrollWidth} in ${el.clientWidth} px`,
      ),
  );
  expect.soft(sideways, `${screen}: scrolls sideways`).toEqual([]);

  await page.evaluate(axe.source);
  const { checked, pale } = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: typeof import('axe-core') };
    // WCAG lets large text go down to 3:1; the criterion does not.
    const contrastRatio = { normal: { expected: 4.5 }, large: { expected: 4.5 } };
    axe.configure({ checks: [{ id: 'color-contrast', options: { contrastRatio } }] });
    const { passes, violations } = await axe.run({ runOnly: ['color-contrast'] });
    return {
      checked: passes.flatMap((rule) => rule.nodes).length,
      pale: violations.flatMap((rule) =>
        rule.nodes.map((node) => {
          const { fgColor, bgColor, contrastRatio } = node.any[0]!.data;
          return `${node.html.slice(0, 120)}: ${fgColor} on ${bgColor} = ${contrastRatio}`;
        }),
      ),
    };
  });
  expect(checked, `${screen}: no text checked`).toBeGreaterThan(0);
  expect.soft(pale, `${screen}: contrast under 4.5:1`).toEqual([]);
}
