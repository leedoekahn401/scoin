import { defineConfig, devices } from '@playwright/test';

// UI tests for the four apps (e2e/<app>.spec.ts), run against the in-browser mock API, so every
// browser context starts from a fresh seed. Start the apps first (`pnpm dev`), or build them and
// let Playwright start them (`pnpm build && pnpm test:ui`), as CI does.
// First run: `pnpm exec playwright install chromium`.
const apps = [
  { name: 'pos', port: 3001 },
  { name: 'parent', port: 3002 },
  { name: 'kiosk', port: 3003 },
  { name: 'admin', port: 3004 },
];

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  projects: apps.map(({ name, port }) => ({
    name,
    testMatch: `${name}.spec.ts`,
    use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${port}` },
  })),
  webServer: apps.map(({ name, port }) => ({
    command: `pnpm --filter @schoolcoin/${name} start`,
    port,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  })),
});
