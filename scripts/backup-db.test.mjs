import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

/** Runs the script as cron does, with a pg_dump that prints the URL it was given, or fails half-way. */
function backup(t, url, pgDump = 'echo "${@: -1}"') {
  const dir = mkdtempSync(join(tmpdir(), 'backup-db-'));
  t.after(() => rmSync(dir, { recursive: true }));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin/pg_dump'), `#!/usr/bin/env bash\n${pgDump}\n`, { mode: 0o755 });
  const out = join(dir, 'backups');
  const { status, error } = spawnSync('infra/scripts/backup-db.sh', {
    env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, DATABASE_URL: url, BACKUP_DIR: out },
  });
  assert.equal(error, undefined);
  return { status, files: readdirSync(out).map((file) => join(out, file)) };
}

test('takes the DATABASE_URL of the API: drops schema, which pg_dump refuses, and keeps the rest', (t) => {
  const db = 'postgresql://u:p@localhost:5432/schoolcoin';
  for (const [url, expected] of [
    [db, db],
    [`${db}?schema=public`, db],
    [`${db}?schema=public&sslmode=require`, `${db}?sslmode=require`],
    [`${db}?sslmode=require&schema=public`, `${db}?sslmode=require`],
  ]) {
    const { status, files } = backup(t, url);
    assert.equal(status, 0);
    assert.equal(files.length, 1);
    assert.match(files[0], /schoolcoin-\d{8}T\d{6}Z\.sql\.gz$/);
    assert.equal(gunzipSync(readFileSync(files[0])).toString().trim(), expected);
  }
});

test('leaves no file behind when pg_dump fails', (t) => {
  const { status, files } = backup(t, 'postgresql://localhost/x', 'echo "half a dump"; exit 1');
  assert.notEqual(status, 0);
  assert.deepEqual(files, []);
});
