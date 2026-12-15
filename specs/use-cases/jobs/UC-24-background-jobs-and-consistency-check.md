# UC-24: Background Expiry Jobs and Nightly Ledger Consistency Check

## Metadata

- **ID:** `UC-24`
- **Bounded Context:** Background Jobs (`apps/api/src/modules/jobs/`)
- **Related Requirements:** `FR-TOP-09`, `FR-REQ-04`, `FR-WAL-05`, `BR-08`, `BR-09`
- **Related User Stories:** `US-SYS-02`, `US-SYS-03`
- **Code & Tests:** `apps/api/src/modules/jobs/jobs.service.ts`, `apps/api/src/modules/jobs/jobs.service.spec.ts`
- **Status:** Implemented & Verified
- **Owner:** BE-4 (Đặng Xuân Bách)
- **Last updated:** 2026-12-16

## Actor

- **Primary:** System Scheduler (`CronJob` started from `apps/api/src/main.ts`).
- **Secondary (Alert Recipients):** Active Council Admins (`ADMIN`) with email addresses.

## Trigger

- Cron schedules fire:
  - Every minute: `expireTopUps()`
  - Every hour: `expireRequests()`
  - Daily at 02:00 `Asia/Ho_Chi_Minh`: `consistencyCheck()`

## Preconditions

- Database connection and `LedgerService` are available.

## Main Flow

1. `expireTopUps(now)` updates `PENDING` top-ups whose `expiresAt <= now` to `EXPIRED` using `RETURNING id`, and emits an `EXPIRED` SSE event for each returned top-up ID.
2. `expireRequests(now)` updates `PENDING` and `APPROVED` credit requests whose `expiresAt <= now` to `EXPIRED`.
3. `consistencyCheck()` invokes `ledgerService.checkConsistency()` and checks whether any `walletMismatches`, `unbalancedTransactionIds`, or non-zero `totalCredits` exist.
4. On mismatch, `consistencyCheck()` logs the structured report to `console.error`, queries all active `ADMIN` users with an email, and sends each an HTML-escaped reconciliation alert email.

## Alternative Flows

- **A1 — Clean consistency report:** When no mismatches exist and `totalCredits === 0`, the job returns silently without querying admins or sending email.
- **A2 — Zero active admins or partial SMTP failure:** If no active admins have an email, or if sending to one admin throws, the job logs and still returns the `ConsistencyReport`.

## Exceptions

- **E1 — Scheduled tick failure:** `startJobs()` wraps every cron tick with `.catch()` logging so a transient failure never crashes the API process.

## Postconditions

- Expired top-ups notify listening Parent PWA screens via SSE (`FR-TOP-09`).
- Stale credit requests stop cluttering parent queues after 7 days (`FR-REQ-04`).
- Any ledger imbalance alerts council admins promptly (`FR-WAL-05`).

## Acceptance Criteria

### AC-1: Expire overdue `PENDING` top-ups and emit `EXPIRED` SSE events (`FR-TOP-09`, `BR-08`)

- **Given** overdue `PENDING` top-ups returned by the `UPDATE ... RETURNING id` query (or zero overdue rows)
- **When** `jobs.expireTopUps(now)` runs
- **Then** it returns the expired top-up IDs and emits `{ type: 'EXPIRED', topUpId }` for each expired ID (emitting nothing when zero rows expire).

### AC-2: Expire overdue `PENDING` and `APPROVED` credit requests (`FR-REQ-04`, `BR-09`)

- **Given** a reference timestamp `now`
- **When** `jobs.expireRequests(now)` runs
- **Then** `creditRequest.updateMany` transitions rows with `status in ['PENDING', 'APPROVED']` and `expiresAt <= now` to `EXPIRED`.

### AC-3: Stay silent when ledger consistency check is clean (`FR-WAL-05`)

- **Given** a `ConsistencyReport` with empty `walletMismatches`, empty `unbalancedTransactionIds`, and `totalCredits === 0`
- **When** `jobs.consistencyCheck()` runs
- **Then** it returns the report without querying admins or sending emails.

### AC-4: Log and alert active `ADMIN` users on any wallet, transaction, or total-credits mismatch (`FR-WAL-05`)

- **Given** a `ConsistencyReport` with wallet mismatches, unbalanced transactions, or non-zero `totalCredits` alone
- **When** `jobs.consistencyCheck()` runs
- **Then** it logs the report with `console.error`, queries active `ADMIN` emails, sends HTML-escaped alert emails to all active admins, and handles zero admins or individual SMTP errors without throwing.

### AC-5: Register all 3 scheduled cron jobs via `startJobs()`

- **Given** a `JobsService` instance
- **When** `startJobs(jobs)` is invoked
- **Then** it returns 3 running `CronJob` instances covering `expireTopUps`, `expireRequests`, and `consistencyCheck` (`Asia/Ho_Chi_Minh`) that stop cleanly on shutdown.

## Dependencies

- `ledgerService.checkConsistency` (`apps/api/src/modules/wallet/ledger.service.ts`)
- `emitTopUpEvent` (`apps/api/src/modules/payments/payment-events.ts`)
- `mailService` (`apps/api/src/modules/notifications/mail.service.ts`)

## History

| Date       | Author | Change                                               |
| ---------- | ------ | ---------------------------------------------------- |
| 2026-12-16 | BE-4   | Initial Brownfield SDD baseline spec with AC-1…AC-5. |
