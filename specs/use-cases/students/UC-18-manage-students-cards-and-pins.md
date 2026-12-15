# UC-18 (& UC-07 Admin Lock): Manage Students, Cards, and PINs

## Metadata

- **ID:** `UC-18` (and admin side of `UC-07`)
- **Bounded Context:** Students & Cards (`apps/api/src/modules/students/`, `apps/api/src/modules/cards/`)
- **Related Requirements:** `FR-ADM-01`, `FR-ADM-02`, `FR-ADM-03`, `FR-WAL-01`, `FR-NOT-03`, `FR-AUD-01`, `BR-12`, `BR-14`, `NFR-SEC-02`, `NFR-SEC-05`
- **Related User Stories:** `US-ADM-01`, `US-ADM-02`, `US-ADM-03`
- **Code & Tests:** `apps/api/src/modules/students/students.{routes,service,routes.spec}.ts`, `apps/api/src/modules/cards/cards.{routes,service,routes.spec}.ts`
- **Status:** Implemented & Verified
- **Owner:** BE-4 (Đặng Xuân Bách)
- **Last updated:** 2026-12-16

## Actor

- **Primary:** Council Admin (`ADMIN`).
- **Secondary (read-only lookup):** Accountant (`ACCOUNTANT`) for `GET /api/v1/admin/students` and `GET /api/v1/admin/students/:id` when selecting students on finance screens.

## Trigger

- Council admin manages student rosters (CRUD, CSV import, deactivation), issues/locks/replaces/prints student QR cards, or sets/resets student 4-digit PINs.

## Preconditions

- Caller holds a valid JWT access token with `ADMIN` role (or `ACCOUNTANT` for student list/detail read-only lookup).

## Main Flow

1. Admin lists/searches students (`GET /api/v1/admin/students`) and inspects a student's wallet, cards, linked parents (`GET /api/v1/admin/students/:id`), and ledger transactions (`GET /api/v1/admin/students/:id/transactions`).
2. Admin creates a student (`POST /api/v1/admin/students`) or imports a CSV batch (`POST /api/v1/admin/students/import`); each created student gets an initial `0`-credit wallet (`FR-WAL-01`).
3. Admin edits student info or deactivates a student (`PATCH /api/v1/admin/students/:id`) only when wallet balance equals `0` (`BR-14`).
4. Admin sets or resets the student's 4-digit PIN (`PUT /api/v1/admin/students/:id/pin`), hashing with Argon2id and clearing any PIN lockout.
5. Admin issues a card (`POST /api/v1/admin/students/:id/cards`), replacing any prior non-`REPLACED` card (`BR-12`), locks an active card (`POST /api/v1/admin/cards/:id/lock`, notifying linked parents in-app and by email), or fetches printable card data (`GET /api/v1/admin/cards/print`).

## Alternative Flows

- **A1 — CSV partial success:** Invalid or duplicate CSV rows are reported with 1-based line numbers and error messages while valid rows still succeed.
- **A2 — Idempotent card lock:** Locking a card that is already `LOCKED` or `REPLACED` returns the card without sending duplicate alerts.
- **A3 — Student reactivation:** Re-activating an inactive student (`active = true`) does not trigger the `BR-14` zero-balance check.

## Exceptions

- **E1 — Unauthorized / Forbidden:** Missing token (`401`); non-`ADMIN` roles (`403`), except `ACCOUNTANT` read-only access on student list/detail.
- **E2 — Conflict (`409`):** Duplicate `studentCode` on create or update returns `STUDENT_CODE_TAKEN`.
- **E3 — Rule violation (`422`):** Deactivating an active student whose wallet balance ≠ `0` returns `STUDENT_HAS_BALANCE` with `{ balance }`.
- **E4 — Validation / Not Found (`400`/`404`):** Invalid UUID, non-4-digit PIN, empty or >200 `studentIds` on print, or missing student/card.

## Postconditions

- Every student has a 1:1 wallet starting at `0` credits and at most one `ACTIVE` card (`BR-12`).
- All write operations are audited (`STUDENT_CREATED`, `STUDENTS_IMPORTED`, `STUDENT_UPDATED`, `PIN_SET`, `CARD_ISSUED`, `CARD_LOCKED`).

## Acceptance Criteria

### AC-1: Enforce RBAC including read-only `ACCOUNTANT` lookup

- **Given** callers with no token or roles `PARENT`, `CAFE_MANAGER`, `ACCOUNTANT`, and `ADMIN`
- **When** they call student list/detail, student write routes, or card routes
- **Then** unauthenticated callers receive `401`, `PARENT`/`CAFE_MANAGER` receive `403`, `ACCOUNTANT` receives `200` on `GET /admin/students` and `GET /admin/students/:id` but `403` on writes and admin transactions, and `ADMIN` is permitted on all routes.

### AC-2: List paginated students with filters and computed summaries

- **Given** query filters `className`, `active`, `search`, `page`, and `pageSize`
- **When** an authorized caller calls `GET /api/v1/admin/students`
- **Then** the response returns `200` with `balanceCredits`, current `cardStatus`, `hasPin`, and `parentCount` for each student.

### AC-3: Create a student with a 0-credit wallet and reject duplicate student codes (`FR-WAL-01`)

- **Given** valid or duplicate student creation payloads
- **When** an `ADMIN` calls `POST /api/v1/admin/students`
- **Then** valid input uppercases `studentCode`, creates a nested `wallet`, returns `201`, and audits `STUDENT_CREATED`; invalid fields return `400`; duplicate `studentCode` returns `409 STUDENT_CODE_TAKEN`.

### AC-4: Import students from CSV with header skipping and per-row error reporting

- **Given** CSV text with English or Vietnamese headers, blank lines, CRLF endings, valid rows, duplicate codes, and invalid rows
- **When** an `ADMIN` calls `POST /api/v1/admin/students/import`
- **Then** headers and blank lines are skipped, valid rows are created with `0`-credit wallets, failed rows report `{ line, studentCode, ok: false, error }`, and `STUDENTS_IMPORTED` is audited.

### AC-5: View student detail and paginated admin wallet transaction history

- **Given** a student ID (malformed, missing, or valid)
- **When** calling `GET /api/v1/admin/students/:id` or `GET /api/v1/admin/students/:id/transactions`
- **Then** malformed IDs return `400`, missing records return `404`, detail returns `wallet`, `cards`, `parents`, and `invites`, and transaction history serializes BigInt `id` to string, attaches `OrderItem` snapshots for `ORDER` rows, and labels actorless `TOPUP_SEPAY` rows as `"SePay"`.

### AC-6: Update student profile and enforce `BR-14` zero-balance deactivation

- **Given** an existing student with non-zero balance vs zero balance
- **When** an `ADMIN` calls `PATCH /api/v1/admin/students/:id`
- **Then** deactivating with balance > 0 returns `422 STUDENT_HAS_BALANCE`, deactivating with balance = 0 succeeds (`200`), profile edits/reactivation succeed, duplicate `studentCode` returns `409 STUDENT_CODE_TAKEN`, missing students return `404`, and `STUDENT_UPDATED` is audited.

### AC-7: Set or reset a 4-digit PIN with Argon2id hashing and lockout clearing (`FR-ADM-03`, `NFR-SEC-02`)

- **Given** a student and a PIN input
- **When** an `ADMIN` calls `PUT /api/v1/admin/students/:id/pin`
- **Then** non-4-digit inputs return `400`, unknown students return `404`, and a valid 4-digit PIN is hashed with Argon2id, resets `pinFailedCount = 0` and `pinLockedUntil = null`, returns `204`, and audits `PIN_SET`.

### AC-8: Issue a random `ACTIVE` card and replace prior cards atomically (`FR-ADM-02`, `BR-12`, `NFR-SEC-05`)

- **Given** a student ID
- **When** an `ADMIN` calls `POST /api/v1/admin/students/:id/cards`
- **Then** non-`ADMIN` receives `403`, bad/missing student returns `400`/`404`, existing non-`REPLACED` cards become `REPLACED` inside a transaction, a new 16-char base32 `[A-Z2-7]{16}` `ACTIVE` card is created (`201`), and `CARD_ISSUED` is audited.

### AC-9: Lock an `ACTIVE` card and notify linked parents idempotently (`UC-07`, `FR-NOT-03`)

- **Given** a card that is `ACTIVE`, already `LOCKED`, `REPLACED`, or missing
- **When** an `ADMIN` calls `POST /api/v1/admin/cards/:id/lock`
- **Then** bad/missing card IDs return `400`/`404`; an `ACTIVE` card transitions to `LOCKED`, audits `CARD_LOCKED`, creates in-app notices for all linked parents, and emails parents who have not disabled `CARD_LOCKED`; already `LOCKED` or `REPLACED` cards return `200` without duplicate alerts.

### AC-10: Return printable card sheets in requested order for active cards only

- **Given** a comma-separated `studentIds` query parameter
- **When** an `ADMIN` calls `GET /api/v1/admin/cards/print`
- **Then** missing, invalid UUID, or >200 IDs return `400`; valid IDs are deduplicated, students without an `ACTIVE` card are omitted, and printable records preserve the requested order.

## Dependencies

- `hashSecret` (`apps/api/src/common/utils/hash.ts`)
- `cardCode` (`apps/api/src/common/utils/codes.ts`)
- `notificationsService.cardLocked` (`apps/api/src/modules/notifications/notifications.service.ts`)

## History

| Date       | Author | Change                                                |
| ---------- | ------ | ----------------------------------------------------- |
| 2026-12-16 | BE-4   | Initial Brownfield SDD baseline spec with AC-1…AC-10. |
