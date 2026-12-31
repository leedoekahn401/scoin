import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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

test('--check fails until each change has a result, and again when its text changes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'spec-diff-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const srs = (version, limit) =>
    writeFileSync(
      join(dir, `docs/srs/schoolcoin-srs-v${version}.md`),
      `## 5. Business rules\n\n| BR-01 | Limit ${limit}. |\n| BR-02 | Same. |\n`,
    );
  const specDiff = (flag) =>
    spawnSync('node', [resolve('scripts/spec-diff.mjs'), flag], { cwd: dir, encoding: 'utf8' });
  const answers = join(dir, 'docs/srs/changes/v1.1.md');
  const answer = (result) =>
    writeFileSync(
      answers,
      readFileSync(answers, 'utf8').replace(/^- \[[ x]\] Result:.*$/m, result),
    );

  mkdirSync(join(dir, 'docs/srs'), { recursive: true });
  writeFileSync(join(dir, 'docs/traceability.md'), '');
  spawnSync('git', ['init', '-q'], { cwd: dir });
  srs('1.0', 5);
  srs('1.1', 3);
  assert.equal(specDiff('--check').status, 1, 'no file with answers');

  assert.equal(specDiff('--write').status, 0);
  assert.match(specDiff('--check').stderr, /BR-01 \(changed\)/);
  answer('- [x] Result: ok');
  assert.equal(specDiff('--check').status, 1, 'neither "changed: …" nor "no change needed: …"');

  specDiff('--write');
  answer('- [x] Result: changed: US-AUTH-05-AC1');
  assert.equal(specDiff('--check').status, 0);
  specDiff('--write');
  assert.equal(specDiff('--check').status, 0, 'writing again keeps the answer');

  srs('1.1', 4);
  assert.equal(specDiff('--check').status, 1, 'the answer was for the old text');
  specDiff('--write');
  assert.equal(specDiff('--check').status, 1, 'writing again drops the old answer');
});
