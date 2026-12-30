// Writes docs/traceability.md: requirement → story → acceptance criterion → tests. The links come
// from the criterion ids at the end of test names, and from the requirements at the end of criteria
// (rules: docs/user-stories.md).
//   pnpm trace:ac            rewrite the page
//   pnpm trace:ac --check    fail if it is out of date (CI)
// Both fail on an id that docs/user-stories.md does not have or has twice, on a criterion that has
// neither a test nor a reason in docs/user-stories.md, on a criterion that names no requirement or one
// that is not in the SRS, and on a requirement that no criterion checks.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';

const PAGE = 'docs/traceability.md';
const ID = String.raw`(?:US-[A-Z]+|NFR-[A-Z]+|BR)(?:-\d+)-AC\d+`;
const REQUIREMENT = String.raw`(?:N?FR-[A-Z]+|BR)-\d+`;

/** Why a criterion has no test: its "Check" cell, a closing "_(No test: …)_", or "Removed". */
function reasonIn(line) {
  if (/^\W*[A-Z0-9-]+\W+removed\b/i.test(line)) return 'removed';
  if (!line.startsWith('|')) return line.match(/ _\(No test: (.+)\)_$/)?.[1];
  const check = line.split(/(?<!\\)\|/)[3]?.trim();
  return check === 'test' ? undefined : check;
}

/** Criteria in page order, one group per ### heading: a story, or a section of shared rules. */
const groups = [];
const reasons = new Map();
/** Criterion → the requirements it names itself, as in "[FR-TOP-01, BR-07]". */
const named = new Map();
const stories = readFileSync('docs/user-stories.md', 'utf8');
for (const line of stories.split('\n')) {
  const heading = line.match(/^### (.+)/);
  if (heading) {
    // Same slug as GitHub gives the heading.
    const anchor = heading[1]
      .toLowerCase()
      .replace(/[^\p{L}\p{N} -]/gu, '')
      .replaceAll(' ', '-');
    groups.push({ title: heading[1], anchor, requirements: [], ids: [] });
  }
  const group = groups.at(-1);
  if (!group) continue;
  if (/^`[MSC]`/.test(line))
    group.requirements = line.match(new RegExp(String.raw`\b${REQUIREMENT}`, 'g')) ?? [];
  const id = line.match(new RegExp(`^(?:- \\*\\*|\\| )(${ID})`));
  if (!id) continue;
  group.ids.push(id[1]);
  const reason = reasonIn(line);
  if (reason) reasons.set(id[1], reason);
  const list = line.match(new RegExp(String.raw`\[(${REQUIREMENT}(?:, ${REQUIREMENT})*)\]`));
  if (list) named.set(id[1], list[1].split(', '));
}

const known = groups.flatMap((g) => g.ids);
const tests = new Map(known.map((id) => [id, []]));
const errors = known
  .filter((id, i) => known.indexOf(id) !== i)
  .map((id) => `${id} is in docs/user-stories.md twice`);

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.ts', '*.tsx'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((file) => /[.-](spec|test)\.tsx?$/.test(file) && existsSync(file))
  .sort();
const testName = new RegExp(String.raw`(['"\`])((?:(?!\1).)*) \((${ID}(?:, ${ID})*)\)\1`, 'g');
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  for (const [, , name, ids] of source.matchAll(testName)) {
    for (const id of ids.split(', ')) {
      if (tests.has(id)) tests.get(id).push({ file, name });
      else errors.push(`${file}: ${id} is not in docs/user-stories.md`);
    }
  }
}

const cell = (id, inUi) =>
  tests
    .get(id)
    .filter(({ file }) => file.startsWith('e2e/') === inUi)
    .map(
      ({ file, name }) => `[${file.split('/').at(-1)}](../${file}): ${name.replaceAll('|', '\\|')}`,
    )
    .join('<br>') || '—';
const missing = known.filter((id) => tests.get(id).length === 0);
for (const id of known) {
  if (missing.includes(id) && !reasons.has(id))
    errors.push(`${id} has no test: add one, or say why not in docs/user-stories.md`);
  if (!missing.includes(id) && reasons.has(id))
    errors.push(`${id} has a test now: remove its "no test" reason from docs/user-stories.md`);
}

/** What a criterion checks: its own list, its id (NFR-SEC-04-AC1), or its story's only requirement. */
function requirementsOf(id, group) {
  if (named.has(id)) return named.get(id);
  if (!id.startsWith('US-')) return [id.replace(/-AC\d+$/, '')];
  return group.requirements.length === 1 ? group.requirements : [];
}

// The SRS version that docs/user-stories.md links to.
const srsPath = stories.match(/srs\/schoolcoin-srs-v[\d.]+\.md/)[0];
const criteriaOf = new Map(
  [
    ...readFileSync(`docs/${srsPath}`, 'utf8').matchAll(
      new RegExp(String.raw`^(?:\| |- \*\*)(${REQUIREMENT})\b`, 'gm'),
    ),
  ].map(([, requirement]) => [requirement, []]),
);
for (const group of groups) {
  for (const id of group.ids) {
    const requirements = requirementsOf(id, group);
    if (requirements.length === 0)
      errors.push(`${id} names no requirement: end it with a list such as [FR-TOP-01, BR-07]`);
    for (const requirement of requirements) {
      if (criteriaOf.has(requirement))
        criteriaOf.get(requirement).push({ id, anchor: group.anchor });
      else errors.push(`${id}: ${requirement} is not in docs/${srsPath}`);
    }
  }
}
for (const [requirement, criteria] of criteriaOf) {
  if (criteria.length === 0) errors.push(`${requirement} has no criterion that checks it`);
}

/** The files with a test for a criterion, each once. */
const testFiles = (id) =>
  [...new Set(tests.get(id).map(({ file }) => file))]
    .map((file) => `[${file.split('/').at(-1)}](../${file})`)
    .join(', ') || '[no test](#criteria-without-a-test)';

const page = `# Traceability

<!-- Generated by \`pnpm trace:ac\`. Do not edit: change the criteria or the test names instead. -->

Requirement → story → acceptance criterion → test. ${known.length - missing.length} of ${known.length} criteria have a test.

- **API tests** run the real server code. **Screen tests** run on the in-browser mock API, so they do
  not prove a rule the server owns.
- A test appears here when its name ends with the criterion's id. Whether it passes is in the CI run.
- [Requirement → criteria → tests](#requirement--criteria--tests) starts from the SRS. The tables per
  story after it have the test names.

## Criteria without a test

Each one says in the [user stories](user-stories.md) how it is checked instead, or why it is not.

${missing.map((id) => `- ${id}: ${reasons.get(id) ?? '**no reason given**'}`).join('\n')}

## Requirement → criteria → tests

Every requirement of the [SRS](${srsPath}) with the criteria that check it and the files with their
tests. A person chose the links; the script only checks that both ids exist.

| Requirement | Criteria: tests |
| --- | --- |
${[...criteriaOf]
  .map(
    ([requirement, criteria]) =>
      `| ${requirement} | ${criteria.map(({ id, anchor }) => `[${id}](#${anchor}): ${testFiles(id)}`).join('<br>') || '**none linked**'} |`,
  )
  .join('\n')}

${groups
  .filter((g) => g.ids.length > 0)
  .map(
    (g) => `## ${g.title}

[Criteria](user-stories.md#${g.anchor})${g.requirements.length > 0 ? ` · ${g.requirements.join(', ')}` : ''}

| Criterion | API tests | Screen tests |
| --- | --- | --- |
${g.ids.map((id) => `| ${id} | ${cell(id, false)} | ${cell(id, true)} |`).join('\n')}`,
  )
  .join('\n\n')}
`;
const formatted = await format(page, { ...(await resolveConfig(PAGE)), parser: 'markdown' });

if (process.argv.includes('--check')) {
  if (!existsSync(PAGE) || readFileSync(PAGE, 'utf8') !== formatted) {
    errors.push(`${PAGE} is out of date: run pnpm trace:ac and commit it`);
  }
} else {
  writeFileSync(PAGE, formatted);
}
for (const error of errors) console.error(error);
if (errors.length > 0) process.exit(1);
console.log(`${known.length - missing.length} of ${known.length} criteria have a test`);
