# Spec-driven development protocol for coding agents

Apply this protocol under [AGENTS.md](../AGENTS.md). Start from the requested outcome. Derive the acceptance criteria (AC), implementation scope, and verification steps yourself.

## 1. Determine scope

- **Review only** — Inspect the relevant evidence within the user's limits. Report findings and gaps. Stop before editing.
- **Plan only** — Complete steps 2 (expected behavior) and 3 (criteria and checks), then stop before editing. Return the proposed change, checks, and unresolved decisions.
- **Implement** — Complete all steps. For a trivial edit (copy, comments, formatting; no change in behavior), a single expected outcome and a direct check suffice.

Keep the working notes in the current task unless the change calls for a persistent spec update. Reuse existing IDs and artifacts.

## 2. Establish expected behavior before editing

Find the relevant rule or use case in [SRS v1.1](srs/schoolcoin-srs-v1.1.md). Consult [user stories](user-stories.md) for scenarios and [ADRs](adr/) for technical decisions. Inspect the affected entry point, contracts, implementation, and tests. Keep observed behavior distinct from required behavior.

- **New or changed behavior** — State who needs the change, why, and which outcomes differ from the current spec. Record the agreed change before implementing it.
- **Bug fix** — Identify the violated rule and reproduce the failure. Use the same check before and after the fix.
- **Refactor** — Capture current inputs, outputs, and side effects before editing. Use existing tests or add a characterization test where coverage is missing. Keep business rule changes separate.

If a missing or conflicting rule changes the expected outcome, present one concrete input and the competing outcomes. Ask for the decision and pause only the dependent work. Resolve reversible technical choices using repository conventions.

## 3. Define criteria and checks

Start from the criteria in [user stories](user-stories.md#acceptance-criteria) and use their IDs. If a behavior has none, add one there, following its rules, as part of the change. For each affected behavior, fill in one line before choosing an implementation.

```text
<requirement ID> / <AC ID> | Given <state>, when <action>, then <observable result> | <check>
```

Cover relevant boundaries, failure paths, and effects that must never occur. Specify units and thresholds. For performance criteria, include the load and measurement conditions.

Trace each AC from the normal entry point to the component that owns the rule. Identify affected callers, stored data, permissions, and transaction boundaries. Choose a check that would fail if the rule were violated. Inspect existing assertions before adding tests.

Give each new or changed AC an automated test that fails without the change, and end the test's name with the AC ID. A rule the server owns needs a test in `apps/api`; `e2e/` runs on a mock API. If an AC cannot be automated, state the manual check and why [on its own line](user-stories.md#acceptance-criteria); CI fails on an AC with neither a test nor a reason. Then run `pnpm trace:ac` and commit the updated [traceability page](traceability.md).

## 4. Implement and verify

1. Read the area-specific guidance linked from AGENTS.md. Make the smallest independently verifiable change.
2. Run the targeted check, then affected regression tests and required repository checks. For frontend changes, run `pnpm lint:design`, `pnpm lint`, and `pnpm typecheck`. For backend changes, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm test:e2e`. **`pnpm test:e2e` wipes the database in `DATABASE_URL`**: point it at a disposable test database. The [setup](../apps/api/test/setup.ts) only refuses a URL that does not contain `test`.
3. Review the diff in both directions. Map each behavior change to an AC and each AC to evidence on the current revision.
4. If a check fails, identify the cause, fix it within scope, and rerun affected checks. Change an expected result only when the governing rule supports it. Revisit dependent criteria when that rule changes.

When handing off work, include the spec reference, assigned ACs, permitted scope, decisions, evidence, and open questions. The coordinating agent verifies behavior across component boundaries.

## 5. Report the outcome

Use one status per AC. Group criteria that share evidence.

- **PASS** — The check ran and demonstrated every expected effect. Cite the test or steps and observed result.
- **FAIL** — The observed result contradicts the criterion. Give the expected and actual results and reproduction steps.
- **UNVERIFIED** — Evidence is missing or partial. State what remains unknown and which check would resolve it.

Report the number of passing criteria, required check results, and remaining risks. Mark implementation complete only when every required AC and mandatory check passes. For an accepted rule change, update the governing spec and link the decision, implementation, and tests.

## Example: a lost POS charge response

For [UC-08, flow 6b](srs/schoolcoin-srs-v1.1.md#uc-08-charge-an-order-at-the-pos) and NFR-REL-02, start with 100 credits. Commit a 30-credit charge with key K, drop the response, then retry the same purchase.

- **US-POS-04-AC7** — Capture both requests from the [POS](<../apps/pos/src/app/(app)/page.tsx>). Verify both carry K.
- **US-POS-04-AC6** — Verify same-key requests return one order ID and leave 70 credits, including concurrent retries.
- **US-POS-04-AC1** — Verify one PURCHASE transaction with entries of -30 and +30 credits under [ADR 0006](adr/0006-double-entry-ledger.md).

The [existing service test](../apps/api/test/pos.e2e-spec.ts) supplies K directly and checks the order ID and balance. A passing run supports US-POS-04-AC6. US-POS-04-AC7 remains UNVERIFIED until the outgoing requests are checked, and the two ledger entries of US-POS-04-AC1 until they are read.
