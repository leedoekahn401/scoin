// Lists what changed between two versions of the SRS, with the criteria, tests and files behind each
// change, as a checklist for the pull request (rules: step 2 of docs/sdd-protocol.md).
//   pnpm spec:diff            the newest version against the one before it
//   pnpm spec:diff 1.4 1.5    any two versions
// A requirement or use case is reported under its id, any other text under its heading. The criteria come
// from docs/traceability.md, the files from a search for the id: a file that does not name it is not listed.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const versions = readdirSync('docs/srs')
  .flatMap((file) => file.match(/^schoolcoin-srs-v([\d.]+)\.md$/)?.[1] ?? [])
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
const args = process.argv.slice(2);
const [from, to] = args.length > 0 ? args : versions.slice(-2);
if (args.length > 2 || !versions.includes(from) || !versions.includes(to)) {
  console.error(`Usage: pnpm spec:diff [<old> <new>], from: ${versions.join(', ')}`);
  process.exit(1);
}

/** Requirement, use case or heading → its lines. Table padding is dropped: one long cell re-aligns them all. */
function unitsOf(version) {
  const units = new Map();
  let heading = '';
  for (const raw of readFileSync(`docs/srs/schoolcoin-srs-v${version}.md`, 'utf8').split('\n')) {
    const line = raw.trimEnd().replace(/ {2,}/g, ' ').replace(/-{3,}/g, '---');
    heading = line.match(/^#{1,4} (.+)/)?.[1] ?? heading;
    // The version and date at the top differ every time.
    if (!line || /^(\| Version \||[A-Z][a-z]{2} \d+, \d{4}$)/.test(line)) continue;
    const key = line.match(/^(?:\| |- \*\*)((?:N?FR-[A-Z]+|BR|UC)-\d+)\b/)?.[1] ?? heading;
    units.set(key, [...(units.get(key) ?? []), line]);
  }
  return units;
}

const traceability = readFileSync('docs/traceability.md', 'utf8');
/** The criteria with their tests, or the stories of a use case, without the link targets. */
function tracedTo(id) {
  const row = traceability.match(new RegExp(String.raw`^\| ${id}\b[^|]*\|(.+)\|$`, 'm'))?.[1];
  return row
    ?.trim()
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/[[\]]/g, '')
    .split('<br>');
}

/** Files that name the id, without the SRS, the generated page and this script's test. */
function filesNaming(id) {
  const skipped = ['docs/srs', 'docs/traceability.md', 'scripts/spec-diff.test.mjs'];
  const search = ['grep', '-lw', '--untracked', id, '--', ...skipped.map((path) => `:!${path}`)];
  const { status, stdout, stderr } = spawnSync('git', search, { encoding: 'utf8' });
  if (status > 1) throw new Error(stderr);
  return stdout.split('\n').filter(Boolean);
}

const list = (title, items = []) =>
  items.length > 0
    ? `${title}:\n\n${items.map((item) => `- ${item}`).join('\n')}`
    : `${title}: none`;

const before = unitsOf(from);
const after = unitsOf(to);
const changes = [];
for (const key of new Set([...after.keys(), ...before.keys()])) {
  const old = before.get(key) ?? [];
  const now = after.get(key) ?? [];
  if (old.join('\n') === now.join('\n')) continue;
  const kind = old.length === 0 ? 'added' : now.length === 0 ? 'removed' : 'changed';
  const lines = [
    ...old.filter((line) => !now.includes(line)).map((line) => `- ${line}`),
    ...now.filter((line) => !old.includes(line)).map((line) => `+ ${line}`),
  ];
  const id = key.match(/^(?:N?FR-[A-Z]+|BR|UC)-\d+/)?.[0];
  changes.push(
    [
      `### ${key} (${kind})`,
      `\`\`\`\`diff\n${lines.join('\n') || '  The same lines, in another order or number'}\n\`\`\`\``,
      ...(id
        ? [
            list(id.startsWith('UC') ? 'Stories' : 'Criteria and tests', tracedTo(id)),
            list('Files that name it', filesNaming(id)),
          ]
        : []),
      '- [ ] Result: <!-- "changed: files, AC, test" or "no change needed: reason" -->',
    ].join('\n\n'),
  );
}

console.log(
  changes.length > 0
    ? `## SRS ${from} → ${to}: ${changes.length} to answer\n\n${changes.join('\n\n')}`
    : `No change between SRS ${from} and ${to}.`,
);
