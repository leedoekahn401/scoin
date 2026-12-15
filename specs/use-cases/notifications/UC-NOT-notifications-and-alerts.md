# UC-NOT: Parent Notifications, Low-Balance Alerts, and Email Delivery

## Metadata

- **ID:** `UC-NOT`
- **Bounded Context:** Notifications (`apps/api/src/modules/notifications/`)
- **Related Requirements:** `FR-NOT-01`, `FR-NOT-02`, `FR-NOT-03`, `FR-NOT-04`, `FR-REQ-01`
- **Related User Stories:** `US-PAR-07`, `US-PAR-09`, `US-PAR-10`
- **Code & Tests:** `apps/api/src/modules/notifications/notifications.{routes,service,routes.spec}.ts`, `apps/api/src/modules/notifications/template.{ts,spec.ts}`
- **Status:** Implemented & Verified
- **Owner:** BE-4 (Đặng Xuân Bách)
- **Last updated:** 2026-12-16

## Actor

- **Primary:** Parent (`PARENT`) — reads and marks notifications read in the Parent PWA and configures per-type email preferences.
- **Secondary (Triggers):** POS charge (`checkLowBalance`), top-up webhook/cash (`topUpPaid`), kiosk credit request (`newRequest` + `emailNewRequest`), card lock (`cardLocked`).

## Trigger

- Parent opens the notification bell in Parent PWA, or a domain event triggers an in-app and email alert to linked parents.

## Preconditions

- For HTTP endpoints, caller holds a valid JWT access token with role `PARENT` (`PERMISSIONS.OWN_CHILDREN`).

## Main Flow

1. Parent fetches up to 50 recent notifications plus total `unreadCount` (`GET /api/v1/notifications`).
2. Parent marks one notification read (`PATCH /api/v1/notifications/:id/read`) or marks all unread notifications read (`POST /api/v1/notifications/read-all`).
3. Domain services invoke `notificationsService` (`newRequest`, `emailNewRequest`, `checkLowBalance`, `topUpPaid`, `cardLocked`) to insert in-app notification rows for all linked parents and dispatch HTML emails from cached templates.
4. Before sending each email, the service checks the parent's `emailPrefs[type]`: opting out skips email for that type while in-app notifications always remain enabled (`FR-NOT-04`).

## Alternative Flows

- **A1 — Edge-triggered low-balance alert (`FR-NOT-02`):** `checkLowBalance` uses a conditional `updateMany` flipping `lowBalanceAlerted` from `false` to `true` when `balance < lowBalanceThreshold`, preventing duplicate alerts under concurrent charges or repeated purchases. When `balance >= lowBalanceThreshold`, it re-arms (`lowBalanceAlerted = false`) silently.
- **A2 — Best-effort SMTP:** Email send errors are caught and logged without reverting the underlying domain action or in-app notification.

## Exceptions

- **E1 — Unauthorized / Forbidden:** Missing token returns `401`; non-`PARENT` roles (`ADMIN`, `CASHIER`) return `403`.
- **E2 — Invalid or unowned notification:** Malformed UUID returns `400`; missing notification or notification owned by another parent returns `404`.

## Postconditions

- Parents see accurate `unreadCount`, receive at most one low-balance alert per dip below threshold, and never receive unescaped HTML in emails.

## Acceptance Criteria

### AC-1: Restrict notification endpoints to `PARENT` only

- **Given** an unauthenticated caller or non-`PARENT` roles (`ADMIN`, `CASHIER`)
- **When** they call `/api/v1/notifications`
- **Then** unauthenticated callers receive `401` and non-`PARENT` roles receive `403`.

### AC-2: List recent notifications newest-first with total `unreadCount` (`FR-NOT-01`)

- **Given** a signed-in parent with stored notifications
- **When** they call `GET /api/v1/notifications`
- **Then** the response returns `200` with ISO-formatted `items` and the parent's `unreadCount`.

### AC-3: Mark single or all notifications as read with ownership enforcement and idempotency (`FR-NOT-01`)

- **Given** a signed-in parent
- **When** they call `PATCH /api/v1/notifications/:id/read` or `POST /api/v1/notifications/read-all`
- **Then** invalid IDs return `400`, unknown or another parent's notifications return `404`, unread own notifications are updated once (`204`), already-read notifications return `204` without redundant updates, and `read-all` updates all unread notifications of the signed-in parent (`204`).

### AC-4: Fire edge-triggered low-balance alerts once and re-arm on recovery (`FR-NOT-02`)

- **Given** a student with `lowBalanceThreshold` set (or `null`)
- **When** `checkLowBalance(studentId, balance)` runs on threshold crossing, repeated low balance, concurrent race (`count === 0`), or recovery (`balance >= threshold`)
- **Then** a crossing from `>=` to `<` alerts all linked parents once in-app and emails opted-in parents; `null` threshold, already-alerted state, and lost races send nothing; recovery to `>= threshold` flips `lowBalanceAlerted` back to `false` without sending an alert.

### AC-5: Deliver `NEW_REQUEST`, `TOPUP_PAID`, and `CARD_LOCKED` alerts honoring `emailPrefs` and best-effort mail (`FR-NOT-03`, `FR-NOT-04`)

- **Given** linked parents with varying `emailPrefs` (`true`, `false`, `null`) or missing email addresses, and occasional SMTP failures
- **When** `newRequest`, `emailNewRequest`, `topUpPaid`, or `cardLocked` runs
- **Then** in-app rows are created for every linked parent regardless of `emailPrefs`, emails are skipped when `emailPrefs[type] === false` or `email === null`, fallback copy is used when optional note/reason is omitted, `topUpPaid` calls `checkLowBalance` only when `balanceAfter` is given, and SMTP rejections are caught gracefully.

### AC-6: Render all 4 HTML email templates with XSS escaping

- **Given** templates `new-request`, `low-balance`, `topup-paid`, and `card-locked` and variables containing HTML metacharacters (`&`, `<`, `>`, `"`, `'`) or omitted keys
- **When** `renderEmailTemplate` and `escapeHtml` execute
- **Then** all placeholders are populated with HTML-escaped values, raw `<script>` or tag characters never appear unescaped, and missing keys resolve to empty strings.

## Dependencies

- `mailService` (`apps/api/src/modules/notifications/mail.service.ts`)
- `emailPrefsSchema` (`apps/api/src/modules/auth/dto/update-me.dto.ts`)
- HTML templates (`apps/api/src/modules/notifications/templates/*.html`)

## History

| Date       | Author | Change                                               |
| ---------- | ------ | ---------------------------------------------------- |
| 2026-12-16 | BE-4   | Initial Brownfield SDD baseline spec with AC-1…AC-6. |
