import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const run = (...versions) =>
  spawnSync('node', ['scripts/spec-diff.mjs', ...versions], { encoding: 'utf8' });
const titles = (page) => [...page.matchAll(/^### (.+)$/gm)].map(([, title]) => title);

// Published versions do not change, so the expected lists are fixed (docs/srs/README.md describes them).
test('lists each requirement whose text changed, not the ones whose table was only re-aligned', () => {
  const { stdout } = run('1.4', '1.5');
  assert.deepEqual(titles(stdout), [
    'FR-WAL-02 (changed)',
    'FR-POS-08 (changed)',
    'FR-RFD-02 (added)',
  ]);
  assert.match(stdout, /^\+ .*Each business event is posted at most once/m);
  assert.match(stdout, /US-ACC-05-AC1/);
  assert.match(stdout, /apps\/api\/src\/modules\/finance\/finance\.service\.ts/);
});

test('lists changes outside the requirement tables by their section', () => {
  const changed = titles(run('1.2', '1.3').stdout);
  assert.ok(changed.some((title) => title.startsWith('4.12 Permission matrix')));
  assert.ok(changed.some((title) => title.startsWith('UC-08 Charge an order at the POS')));
});

test('says so when nothing changed, and refuses a version that does not exist', () => {
  assert.match(run('1.5', '1.5').stdout, /No change/);
  assert.equal(run('1.5', '9.9').status, 1);
});
