// Writes docs/traceability.md: requirement → story → acceptance criterion → tests. The links come
// from the criterion ids at the end of test names, and from the requirements at the end of criteria
// (rules: docs/user-stories.md). Its last table, requirement → route → function, comes from the
// comments in the code that start with a requirement (rule 1 of docs/api/express-utils.md).
//   pnpm trace:ac            rewrite the page
//   pnpm trace:ac --check    fail if it is out of date (CI)
// Both fail on an id that docs/user-stories.md does not have or has twice, on a criterion that has
// neither a test nor a reason in docs/user-stories.md, on a criterion that names no requirement or one
// that is not in the SRS, on a requirement that no criterion checks, and on a comment that starts with
// a requirement that is not in the SRS. The use case → story table comes from the line under each
// story: both fail on a story that names neither a use case nor "no UC (reason)", on a use case that is
// not in the SRS, and on one that has no story.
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
    groups.push({ title: heading[1], anchor, requirements: [], useCases: [], ids: [] });
  }
  const group = groups.at(-1);
  if (!group) continue;
  if (/^`[MSC]`/.test(line)) {
    group.requirements = line.match(new RegExp(String.raw`\b${REQUIREMENT}`, 'g')) ?? [];
    // "UC-04 (5a)": the use case, and the flow of it when the story covers only that one.
    group.useCases = [...line.matchAll(/\b(UC-\d+)(?: \((\w+)\))?/g)].map(([, id, flow]) => ({
      id,
      flow,
    }));
    group.noUseCase = line.match(/ · no UC \(([^)]+)\)/)?.[1];
  }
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
  .filter((file) => existsSync(file))
  .sort();
const isTest = (file) => /[.-](spec|test)\.tsx?$/.test(file);
const testName = new RegExp(String.raw`(['"\`])((?:(?!\1).)*) \((${ID}(?:, ${ID})*)\)\1`, 'g');
for (const file of files.filter(isTest)) {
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
const srs = readFileSync(`docs/${srsPath}`, 'utf8');
const criteriaOf = new Map(
  [...srs.matchAll(new RegExp(String.raw`^(?:\| |- \*\*)(${REQUIREMENT})\b`, 'gm'))].map(
    ([, requirement]) => [requirement, []],
  ),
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

/** Use case → its name in the SRS and the stories that name it. */
const useCases = new Map(
  [...srs.matchAll(/^\| (UC-\d+) +\| (.+?) +\|/gm)].map(([, id, name]) => [
    id,
    { name, stories: [] },
  ]),
);
const storyGroups = groups.filter(({ title }) => title.startsWith('US-'));
for (const { title, anchor, useCases: ids, noUseCase } of storyGroups) {
  const story = title.split(' ')[0];
  if (ids.length > 0 === Boolean(noUseCase))
    errors.push(`${story} must name its use cases, such as UC-04, or say "no UC (reason)"`);
  for (const { id, flow } of ids) {
    if (useCases.has(id))
      useCases.get(id).stories.push(`[${title}](#${anchor})${flow ? ` (flow ${flow})` : ''}`);
    else errors.push(`${story}: ${id} is not in docs/${srsPath}`);
  }
}
for (const [id, { stories: covered }] of useCases) {
  if (covered.length === 0) errors.push(`${id} has no story`);
}

// ---- requirement → route → function, from the comments in the code

const DOC = String.raw`/\*\*((?:(?!\*/)[^])*)\*/\n`;
const ROUTE = new RegExp(String.raw`(?:${DOC})?^route\(([^]*?)^\}?\);`, 'gm');
const FUNCTION = new RegExp(
  String.raw`${DOC} *(?:(?:export|default|private|async) )*(function |const )?(\w+)(?:[(<]|[^\n=]*= (?:async )?\()`,
  'g',
);

/** The requirements a comment starts with ("FR-POS-05, BR-05: …"): what the code below it does. */
function servedBy(comment = '') {
  const start = comment.match(
    new RegExp(String.raw`^[\s*]*(${REQUIREMENT}(?:,[\s*]+${REQUIREMENT})*)`),
  );
  return start?.[1].match(new RegExp(REQUIREMENT, 'g')) ?? [];
}

const routes = [];
const functions = [];
/** Service class → its file. */
const classes = new Map();
const code = files.filter(
  (file) =>
    /^(apps\/(?!mock-api\/)[^/]+|packages\/(ui|api-client))\/src\//.test(file) &&
    !/\/(mock|modules\/examples)\//.test(file) &&
    !isTest(file),
);
for (const file of code) {
  const source = readFileSync(file, 'utf8');
  if (!file.endsWith('.routes.ts')) {
    const owners = [...source.matchAll(/^(?:export )?class (\w+)/gm)];
    for (const [, owner] of owners) classes.set(owner, file);
    for (const { 1: comment, 2: keyword, 3: name, index } of source.matchAll(FUNCTION)) {
      const owner = keyword ? undefined : owners.findLast((o) => o.index < index)?.[1];
      functions.push({ file, name: owner ? `${owner}.${name}` : name, serves: servedBy(comment) });
    }
    continue;
  }
  for (const [, comment, spec] of source.matchAll(ROUTE)) {
    const [, method] = spec.match(/method: '(\w+)'/);
    const [, path] = spec.match(/path: '([^']+)'/);
    const handler = spec.slice(spec.indexOf('handler: '));
    // A handler can be a helper of the same file, such as salesResponse(): look inside it.
    const helper = handler.match(/^handler: (?:\(\w*\) => )?(\w+)/)?.[1];
    const helperBody = source.match(
      new RegExp(String.raw`^(?:async )?function ${helper}\([^]*?^\}`, 'm'),
    )?.[0];
    const calls = [...(helperBody ?? handler).matchAll(/\b(\w)(\w*Service)\.(\w+)\(/g)].map(
      ([, first, rest, name]) => `${first.toUpperCase()}${rest}.${name}`,
    );
    const route = `${method.toUpperCase()} ${path}`;
    routes.push({ file, route, serves: servedBy(comment), calls });
  }
}
for (const { file, serves } of [...routes, ...functions]) {
  for (const requirement of serves) {
    if (!criteriaOf.has(requirement))
      errors.push(`${file}: ${requirement} is not in docs/${srsPath}`);
  }
}

const isFr = (requirement) => requirement.startsWith('FR-');
const codeLink = (text, file) => `[${text}](<../${file}>)`;
const callLinks = ({ calls }) =>
  calls.map((name) => codeLink(name, classes.get(name.split('.')[0]))).join(', ');
const codeRows = [...criteriaOf.keys()].filter(isFr).map((requirement) => {
  const own = routes.filter(({ serves }) => serves.includes(requirement));
  const called = own.flatMap(({ calls }) => calls);
  const other = functions.filter(
    ({ name, serves }) => serves.includes(requirement) && !called.includes(name),
  );
  const cells = [
    own.map((r) => `${codeLink(`\`${r.route}\``, r.file)} → ${callLinks(r)}`),
    other.map(({ name, file }) => codeLink(name, file)),
  ];
  return `| ${requirement} | ${cells.map((links) => links.join('<br>') || '—').join(' | ')} |`;
});
const withoutFr = routes
  .filter(({ serves }) => !serves.some(isFr))
  .map(({ route, serves }) => `\`${route}\`${serves.length > 0 ? ` (${serves.join(', ')})` : ''}`);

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
- [Use case → stories](#use-case--stories) starts from the use cases of the SRS.
- [Requirement → criteria → tests](#requirement--criteria--tests) starts from its requirements. The tables per
  story after it have the test names. The last one, [Requirement → route → function](#requirement--route--function), has the code.

## Criteria without a test

Each one says in the [user stories](user-stories.md) how it is checked instead, or why it is not.

${missing.map((id) => `- ${id}: ${reasons.get(id) ?? '**no reason given**'}`).join('\n')}

## Use case → stories

Every use case of the [SRS](${srsPath}) with the stories that name it. A flow such as 5a means the
story covers only that flow. A use case can lead into others, such as UC-04 into UC-23: look those up too.

| Use case | Stories |
| --- | --- |
${[...useCases]
  .map(
    ([id, { name, stories: covered }]) =>
      `| ${id} ${name} | ${covered.join('<br>') || '**none**'} |`,
  )
  .join('\n')}

Stories without a use case:

${storyGroups
  .filter(({ noUseCase }) => noUseCase)
  .map(({ title, anchor, noUseCase }) => `- [${title}](#${anchor}): ${noUseCase}`)
  .join('\n')}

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

## Requirement → route → function

The code that carries out each FR, read from the comments that start with its id
([rule 1](api/express-utils.md#routes)). A person chose the ids; the script only checks that they exist.

- **Route → function:** the endpoint and the service function it calls.
- **Other code:** helpers behind those functions, \`JobsService\` (runs on a timer, not from a route), and
  the parts only the browser does, such as the cart. Screens that just show an endpoint's data are left out.
- **Rules for a whole group of routes** have no route of their own here: FR-AUTH-04 covers every route with
  \`roles\`, FR-AUD-01 every route with \`audit\`, FR-KIO-06 every \`/kiosk\` route, FR-WAL-02 and FR-WAL-03
  every change of a balance. The database enforces FR-WAL-02, FR-WAL-03 and FR-WAL-04 as well
  ([migration](../apps/api/prisma/migrations/0002_double_entry_ledger/migration.sql)).
- **Routes that serve no FR:** ${withoutFr.join(', ')}.

| Requirement | Route → function | Other code |
| --- | --- | --- |
${codeRows.join('\n')}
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
