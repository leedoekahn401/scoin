// NFR-MNT-02: line coverage of the money logic (wallet, POS, top-ups), measured over the unit and
// the e2e suites together. The e2e suite resets DATABASE_URL, which must be a test database.
// Run: pnpm test:cov
const path = require('node:path');
const pkg = require('./package.json');
const e2e = require('./test/jest-e2e.json');

// Both projects share rootDir so these paths resolve the same way for each.
const collectCoverageFrom = [
  'src/modules/wallet/**/*.ts',
  'src/modules/pos/**/*.ts',
  'src/modules/topups/**/*.ts',
  '!**/*.spec.ts',
  '!**/dto/**',
];

/** @type {import('jest').Config} */
module.exports = {
  rootDir: __dirname,
  projects: [
    {
      ...pkg.jest,
      displayName: 'unit',
      rootDir: __dirname,
      roots: ['<rootDir>/src'],
    },
    {
      ...e2e,
      displayName: 'e2e',
      rootDir: __dirname,
      roots: ['<rootDir>/test'],
      globalSetup: path.join(__dirname, 'test/setup.ts'),
    },
  ],
  collectCoverageFrom,
  coverageReporters: ['text-summary', 'text'],
  coverageThreshold: { global: { lines: 80 } },
};
