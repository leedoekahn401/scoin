import { test as base } from '@playwright/test';

export { expect, type Locator, type Page } from '@playwright/test';

// createSeed builds two weeks of school-day history and omits future meals.
// Start every browser on the same Wednesday after lunch, before the first navigation.
export const seedTime = new Date('2026-12-16T13:00:00+07:00');

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.clock.install({ time: seedTime });
    await use(page);
  },
});
