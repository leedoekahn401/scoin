# Spec-driven and test-driven development protocol (SDD + TDD)

Apply this protocol under [AGENTS.md](../AGENTS.md). Start from the requested outcome. Derive the acceptance criteria (AC), implementation scope, and verification steps yourself.

## 1. Determine scope

- **Review only** — Inspect the relevant evidence within the user's limits. Report findings and gaps. Stop before editing.
- **Plan only** — Complete steps 2–4 (expected behavior, criteria, and test design), then stop before editing. Return the proposed change, checks, and unresolved decisions.
- **Implement** — Complete all steps. For a trivial edit (copy, comments, formatting; no change in behavior), a single expected outcome and a direct check suffice.

Keep the working notes in the current task unless the change calls for a persistent spec update. Reuse existing IDs and artifacts.

## 2. Establish expected behavior before editing

Find the relevant rule or use case in [SRS v1.7](srs/schoolcoin-srs-v1.7.md). Consult [user stories](user-stories.md) for scenarios and [ADRs](adr/) for technical decisions. Inspect the affected entry point, contracts, implementation, and tests. Keep observed behavior distinct from required behavior.

- **New or changed behavior** — State who needs the change, why, and which outcomes differ from the current spec. Once the change is agreed, update in this order: SRS → user story → acceptance criteria → tests → code.
- **Bug fix** — Identify the violated rule and reproduce the failure. Use the same check before and after the fix.
- **Refactor** — Capture current inputs, outputs, and side effects before editing. Use existing tests or add a characterization test where coverage is missing. Keep business rule changes separate.

**Trace the impact** — When an FR, NFR, or BR changes, search the whole repository for its ID (`git grep -n "BR-08"`). Open every story that names it, then search for those stories' AC IDs to find the tests. Check the code behind them too: [Requirement → route → function](traceability.md#requirement--route--function) lists it for each FR, but code does not always name an NFR or BR. List what must change and what stays the same. `pnpm trace:ac` reads only the requirement IDs from the SRS, not their text, so it cannot report a story left out of date; `pnpm spec:diff` does (below).

**Answer every SRS change (mandatory)** — Whenever the SRS changes, even if only its wording:

1. Put the change in a new version file ([how](srs/README.md)), then run `pnpm spec:diff --write`. It saves a list in `docs/srs/changes/`, with each requirement, use case and section whose text differs from the version before, and the criteria, tests and files that name it. To compare other versions, run `pnpm spec:diff 1.4 1.5`.
2. For each entry, compare the new text with the story, the criteria, the tests and the code. The file list is a start, not the full impact: also search for the old value (such as `30`), its constant, seed and mock data, and settings already stored in a database.
3. Check that a test fails if the code still follows the old text. A test that sets the value itself, such as one that saves an expiry of 30 minutes before checking it, does not.
4. Replace each `Result` with `changed: <files, AC, test>` or `no change needed: <reason>`, and tick it. Commit the list. CI (`pnpm spec:diff --check`) fails while an entry has no result, and again when its text changes after the result was given.

When the text only records what the code already does, `no change needed` must name the test or code that shows it.

**Challenge the spec** — Before implementation, look for counterexamples, conflicts between business rules, and undefined outcomes when workflows interact.

If a missing or conflicting rule changes the expected outcome, present one concrete input and the competing outcomes. Ask for the decision and pause only the dependent work. Resolve reversible technical choices using repository conventions.

## 3. Define acceptance criteria

Start from the criteria in [user stories](user-stories.md#acceptance-criteria) and use their IDs. If a behavior has none, add one there, following its rules, as part of the change. If no story fits, add the story first, from its FR in the SRS, and add it to the [traceability table](user-stories.md#traceability). A rule that belongs to no single story goes under [Shared rules and quality](user-stories.md#shared-rules-and-quality). For each affected behavior, fill in one line before choosing an implementation.

```text
<requirement ID> / <AC ID> | Given <state>, when <action>, then <observable result> | <check>
```

Cover relevant boundaries, failure paths, and effects that must never occur. Specify units and thresholds. For performance criteria, include the load and measurement conditions.

## 4. Design tests

Read the area-specific guidance linked from [AGENTS.md](../AGENTS.md) before writing tests or production code. Trace each AC from the normal entry point to the component that owns the rule. Identify affected callers, stored data, permissions, and transaction boundaries. Choose a check that would fail if the rule were violated. Inspect existing assertions before adding tests.

For each AC, identify the scenario, test level, and assertions that prove each expected effect. Reuse existing coverage. Choose unit tests for isolated rules, API integration tests for persistence and transactions, and screen tests for user interactions. A rule the server owns needs a test in `apps/api` because `e2e/` uses a mock API.

**Money movements** — Test retries, concurrent requests, rollback, and consistency between balances and ledger entries. For each check that does not apply, explain why.

**Criteria that cover a whole set** — When an AC says "every", "any", "all", "only" or "any other", test every member of the set (each page, role or endpoint), not one example. Take the list from the code that defines it where possible. Otherwise write it out in the test and check it against that code.

**Database safety** — Before any API e2e run, including a single targeted test, verify that `DATABASE_URL` points to a disposable test database. [Setup](../apps/api/test/setup.ts) resets the database and only checks whether the URL contains `test`.

## 5. Red — demonstrate the missing behavior

For each new or changed behavior or bug fix, write or select the smallest test that exercises it **before changing production code**. Give each new or changed AC an automated test and end the test name with the AC ID. For a bug, reproduce the reported failure and keep the test as a regression check.

Run the targeted test. Record the command and the expected and actual results. A setup failure or unrelated error does not establish Red. If the test already passes, check the inputs, execution path, and assertions. If the behavior already exists, report the passing baseline and avoid an unnecessary code change.

- **Pure refactor** — Run the preservation tests from step 2 and establish a passing baseline. Go directly to step 7.
- **Manual verification** — If automation is infeasible, document the manual steps, expected result, and reason [on the AC's own line](user-stories.md#acceptance-criteria). Run the check before and after where possible. Explain any missing baseline. An exception never counts as evidence of a pass.

## 6. Green — implement one behavior

Make the smallest change that satisfies the criterion. Rerun the same check and confirm the expected effects. If it fails, diagnose the cause and repeat. Never weaken assertions, skip failing tests, or change expected values just to get a pass. If a test misstates the requirement, cite the rule, correct the test, and recheck the baseline.

## 7. Refactor and verify

Improve the structure where useful, rerunning the same checks after each change. Repeat steps 5–7 for the next behavior. After the last cycle, verify the complete change.

1. When criteria, use cases of a story, test links, routes or the requirement IDs in code comments change, run `pnpm trace:ac` and commit the updated [traceability page](traceability.md). CI rejects an AC with neither a test nor a reason. Inspect the assertions because a linked test name alone cannot prove an AC.
2. If the SRS changed, run `pnpm spec:diff --check` ([step 2](#2-establish-expected-behavior-before-editing)).
3. Run affected regression tests and required repository checks. For frontend changes, run `pnpm lint:design`, `pnpm lint`, and `pnpm typecheck`. For backend changes, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm test:e2e`.
4. Review the diff in both directions. Map each behavior change to an AC and each AC to evidence on the current revision.
5. If a check fails, identify the cause, fix it within scope, and rerun affected checks. Change an expected result only when the governing rule supports it. Revisit dependent criteria when that rule changes.

**Independent review** — For changes affecting money, permissions, or data integrity, a person or agent other than the implementer must review the diff and test evidence against the ACs. Record the outcome and resolve blocking findings before marking the work complete.

**Blind review of the links (mandatory)** — When a use case, a story or their links change, an agent that has not seen the links makes them again. CI cannot do this: the answer can differ from run to run.

1. Run `pnpm -s trace:ac --blind > <file outside the repository>`. The file has the task, the use cases, the requirements and the stories, without the links.
2. Give a new agent only that file, and tell it to read nothing else in the repository. Prefer a new session: a subagent can be shown parts of this conversation, so ask it what else it saw. It saves its answer in the format the file asks for.
3. Run `pnpm trace:ac --compare <answer>`. For each difference, find the sentence in the SRS that decides, then correct our link or keep it with that sentence as the reason. Never change a link only to make the two agree. Compare the same answer again after the corrections: what is left must be the differences you gave a reason for.
4. If the SRS does not decide, ask a person. Put the differences and their reasons in the pull request.

When handing off work, include the spec reference, assigned ACs, permitted scope, decisions, evidence, and open questions. The coordinating agent verifies behavior across component boundaries.

## 8. Report the outcome

For each changed behavior, include the AC ID, check or command, observed failure before the change, and result after it. For a pure refactor, report both passing runs. Identify any exception and the evidence available.

Use one status per AC. Group criteria that share evidence.

- **PASS** — The check ran and demonstrated every expected effect. Cite the test or steps and observed result.
- **FAIL** — The observed result contradicts the criterion. Give the expected and actual results and reproduction steps.
- **UNVERIFIED** — Evidence is missing or partial. State what remains unknown and which check would resolve it.

Report the number of passing criteria, required check results, and remaining risks. Mark implementation complete only when every required AC and mandatory check passes. For an accepted rule change, link the decision, the updated SRS requirement, implementation, and tests.

## Example: a lost POS charge response

For [UC-08, flow 6b](srs/schoolcoin-srs-v1.7.md#uc-08-charge-an-order-at-the-pos) and NFR-REL-02, start with 100 credits. Commit a 30-credit charge with key K, drop the response, then retry the same purchase.

- **US-POS-04-AC7** — Capture both requests from the [POS](<../apps/pos/src/app/(app)/page.tsx>). Verify both carry K.
- **US-POS-04-AC6** — Verify same-key requests return one order ID and leave 70 credits, including concurrent retries.
- **US-POS-04-AC1** — Verify one PURCHASE transaction with entries of -30 and +30 credits under [ADR 0006](adr/0006-double-entry-ledger.md).

For example, if the POS generates a new key on retry, first run AC7 and observe K followed by a different key. Fix key reuse and rerun AC7 to observe K twice. Keep that assertion passing while refactoring. Run AC6 and AC1 separately to verify the server effects.

The [existing service test](../apps/api/test/pos.e2e-spec.ts) supplies K directly and checks the order ID and balance, so a passing run supports US-POS-04-AC6 only. US-POS-04-AC7 needs the [POS screen tests](../e2e/pos.spec.ts), and the two ledger entries of US-POS-04-AC1 the [ledger tests](../apps/api/test/ledger.e2e-spec.ts) that read them.
