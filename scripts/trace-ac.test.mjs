import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const newest = readdirSync('docs/srs')
  .filter((file) => /^schoolcoin-srs-v[\d.]+\.md$/.test(file))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  .at(-1);
const SRS = `docs/srs/${newest}`;
const STORIES = 'docs/user-stories.md';

/** Runs the script on a copy of docs/ and the API code with one text replaced. Without all tests, other errors show too. */
function run(args, file, from, to) {
  const dir = mkdtempSync(join(tmpdir(), 'trace-ac-'));
  try {
    for (const folder of ['docs', 'apps/api/src'])
      cpSync(folder, join(dir, folder), { recursive: true });
    spawnSync('git', ['init', '-q'], { cwd: dir });
    if (file) {
      const text = readFileSync(join(dir, file), 'utf8');
      assert.match(text, from);
      writeFileSync(join(dir, file), text.replace(from, to));
    }
    const script = resolve('scripts/trace-ac.mjs');
    const { stdout, stderr } = spawnSync('node', [script, ...args], { cwd: dir, encoding: 'utf8' });
    // The page never matches here, so this last error shows that the script got to the end.
    if (args.includes('--check')) assert.match(stderr, /is out of date/);
    const errors = (pattern) => stderr.split('\n').filter((line) => pattern.test(line));
    return {
      stdout,
      useCaseErrors: errors(/UC|use case/),
      routeErrors: errors(/names no requirement: start/),
    };
  } finally {
    rmSync(dir, { recursive: true });
  }
}
const check = (...change) => run(['--check'], ...change).useCaseErrors;
const storyLine = (story, from) => new RegExp(`(### ${story} [^]*?\\n\`[MSC]\`[^\\n]*)${from}`);

test('accepts the use cases as they are', () => {
  assert.deepEqual(check(), []);
});

test('refuses a story that leaves out a use case whose requirement only it checks', () => {
  assert.deepEqual(check(STORIES, storyLine('US-PAR-07', ', UC-08'), '$1'), [
    'UC-08: none of its stories has a criterion that checks FR-NOT-02',
  ]);
});

test('refuses a story under a use case it shares no requirement with', () => {
  assert.deepEqual(check(STORIES, storyLine('US-ACC-04', 'UC-16'), '$1UC-16, UC-05'), [
    'US-ACC-04: its criteria check no requirement of UC-05',
  ]);
});

test('refuses a requirement that a flow names and the list leaves out', () => {
  assert.deepEqual(check(SRS, /(\| UC-11 .*?), BR-09/, '$1'), [
    'UC-11: section 3.3 names BR-09, its list in 3.1 does not',
  ]);
});

test('refuses an FR that belongs to no use case', () => {
  const errors = check(SRS, /(\| UC-17 .*?), FR-RPT-05/, '$1');
  assert.deepEqual(errors, ['FR-RPT-05 is in no use case, and no story with "no UC" checks it']);
});

test('refuses a route whose comment starts with no requirement, a BR alone is enough', () => {
  const routeErrors = (...change) => run(['--check'], ...change).routeErrors;
  const error = (file, route) =>
    `${file}: ${route} names no requirement: start its comment with ids such as FR-POS-07, BR-10`;
  const topups = 'apps/api/src/modules/topups/topups.routes.ts';
  const requests = 'apps/api/src/modules/requests/requests.routes.ts';
  assert.deepEqual(routeErrors(), []);
  assert.deepEqual(routeErrors(topups, /BR-06: (top-ups flagged)/, '$1'), [
    error(topups, 'GET /admin/topups/review'),
  ]);
  // An id later in the comment is only a mention.
  assert.deepEqual(routeErrors(requests, /(?=FR-KIO-03, FR-REQ-01)/, 'Sends '), [
    error(requests, 'POST /kiosk/requests'),
  ]);
});

test('--blind shows the use cases and stories without the links, --compare reports each difference', () => {
  const blind = run(['--blind']).stdout;
  assert.match(blind, /UC-08 \| Charge an order at the POS/);
  assert.match(blind, /### US-PAR-07 Get warned/);
  const [, ownStories] = blind.split('# Stories');
  assert.doesNotMatch(ownStories, /UC-\d|FR-/);
  assert.doesNotMatch(blind.match(/^\| UC-08 .*/m)[0], /FR-/);

  const dir = mkdtempSync(join(tmpdir(), 'trace-answer-'));
  try {
    const answer = join(dir, 'answer.txt');
    writeFileSync(answer, 'US-PAR-07: UC-05\nUC-03: FR-FAM-04\nUS-SYS-03: none\n');
    const { stdout } = run(['--compare', answer]);
    assert.match(stdout, /^US-PAR-07: we say UC-05, UC-08; the reviewer says UC-05$/m);
    assert.match(stdout, /^US-PAR-06: we say UC-05; the reviewer gave no answer$/m);
    assert.doesNotMatch(stdout, /^(UC-03|US-SYS-03):/m);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('loses no output when the reader is slow', async () => {
  const child = spawn('node', ['scripts/trace-ac.mjs', '--blind']);
  let output = '';
  child.stdout.on('data', (data) => (output += data));
  const closed = new Promise((done) => child.on('close', done));
  // Blocks this process, so nothing is read until the script has filled the pipe.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
  assert.equal(await closed, 0);
  assert.match(output, /US-SYS-03-AC6/);
});
