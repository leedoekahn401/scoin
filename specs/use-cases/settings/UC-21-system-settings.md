# UC-21: View and Update System Settings

## Metadata

- **ID:** `UC-21`
- **Bounded Context:** System Settings (`apps/api/src/modules/settings/`)
- **Related Requirements:** `FR-ADM-05`, `FR-AUD-01`, `BR-05`, `BR-07`, `BR-08`
- **Related User Stories:** `US-ADM-06`
- **Code & Tests:** `apps/api/src/modules/settings/settings.routes.ts`, `apps/api/src/modules/settings/settings.service.ts`, `apps/api/src/modules/settings/settings.routes.spec.ts`
- **Status:** Implemented & Verified
- **Owner:** BE-4 (Đặng Xuân Bách)
- **Last updated:** 2026-12-16

## Actor

- **Primary:** Council Admin (`ADMIN`) — reads and edits all settings including school bank details.
- **Secondary:** Unauthenticated / POS / Parent clients — read non-sensitive thresholds via `GET /api/v1/settings/public`.

## Trigger

- Admin updates thresholds or bank configuration on Admin `/settings`, or POS/Parent PWA fetches current limits.

## Preconditions

- For `/api/v1/admin/settings`, caller holds a valid JWT access token with role `ADMIN` (`PERMISSIONS.SETTINGS`).

## Main Flow

1. Clients call `GET /api/v1/settings/public` to obtain `pinThresholdCredits`, `topUpMinCredits`, `topUpMaxCredits`, and `topUpExpiryMinutes` without bank details.
2. Admin calls `GET /api/v1/admin/settings` to view all thresholds plus `bank` (`bankName`, `accountNumber`, `accountHolder`).
3. Admin submits updated values via `PUT /api/v1/admin/settings`.
4. Inside one database transaction, the system reads `before`, upserts all 5 keys (`pinThresholdCredits`, `topupMinCredits`, `topupMaxCredits`, `topupExpiryMinutes`, `schoolBank`), and writes a `SETTINGS_UPDATED` audit entry containing exact `before` and `after` snapshots.

## Alternative Flows

- **A1 — Fallback to defaults:** Missing or non-numeric setting rows fall back to `RULES` constants and `config.schoolBank`.
- **A2 — Seed vs. wire bank keys:** Stored `schoolBank` JSON accepts both `{ name, account, holder }` and `{ bankName, accountNumber, accountHolder }`.

## Exceptions

- **E1 — Unauthorized / Forbidden:** `/admin/settings` returns `401` without token and `403` for non-`ADMIN` roles.
- **E2 — Validation failure (`400`):** Out-of-range numbers, blank bank fields, or `topUpMinCredits > topUpMaxCredits` return `400 VALIDATION_FAILED`.

## Postconditions

- Subsequent POS charges use the updated `pinThreshold()` (`BR-05`) and top-up screens enforce the updated min/max/expiry values (`BR-07`, `BR-08`).
- Every update is captured in `audit_logs` with `before` and `after` values (`FR-AUD-01`).

## Acceptance Criteria

### AC-1: Serve public payment and PIN thresholds without authentication or bank details

- **Given** stored setting rows (or an empty settings table)
- **When** an unauthenticated client calls `GET /api/v1/settings/public`
- **Then** the response returns `200` with `pinThresholdCredits`, `topUpMinCredits`, `topUpMaxCredits`, and `topUpExpiryMinutes` (falling back to `RULES` defaults) and omits `bank`.

### AC-2: Restrict `/admin/settings` to `ADMIN` only

- **Given** an unauthenticated caller or non-`ADMIN` roles (`PARENT`, `ACCOUNTANT`)
- **When** they call `GET /api/v1/admin/settings` or `PUT /api/v1/admin/settings`
- **Then** unauthenticated callers receive `401` and non-`ADMIN` roles receive `403`.

### AC-3: Return full settings with seed/wire bank normalization and default fallbacks

- **Given** stored rows using seed keys (`name/account/holder`), wire keys (`bankName/accountNumber/accountHolder`), blank fields, or an empty table
- **When** an `ADMIN` calls `GET /api/v1/admin/settings`
- **Then** the response maps bank fields consistently to `{ bankName, accountNumber, accountHolder }` and falls back to `RULES` and `config.schoolBank` for missing/blank entries.

### AC-4: Validate settings bounds and enforce `topUpMinCredits <= topUpMaxCredits`

- **Given** invalid setting bounds (e.g. `topUpExpiryMinutes < 5`, negative `pinThresholdCredits`, blank bank fields, or `topUpMinCredits > topUpMaxCredits`) vs equal bounds (`topUpMinCredits === topUpMaxCredits`)
- **When** an `ADMIN` calls `PUT /api/v1/admin/settings`
- **Then** invalid payloads return `400 VALIDATION_FAILED` (with `{ field: 'topUpMinCredits', min, max }` when `min > max`), while equal min/max bounds are accepted.

### AC-5: Persist all 5 keys and record `before`/`after` audit entry atomically (`FR-AUD-01`)

- **Given** a valid `PUT /api/v1/admin/settings` payload with padded bank strings
- **When** an `ADMIN` submits the update
- **Then** all 5 setting keys are upserted with trimmed bank fields and one `SETTINGS_UPDATED` audit log entry containing `before`, `after`, `actorId`, and `entity = 'Setting'` is written inside the same transaction.

### AC-6: Expose `pinThreshold()` helper for POS (`BR-05`)

- **Given** a stored numeric `pinThresholdCredits` row vs a missing or non-numeric row
- **When** `settingsService.pinThreshold()` is called
- **Then** it returns the stored numeric threshold or falls back to `RULES.PIN_THRESHOLD_CREDITS`.

## Dependencies

- `RULES`, `SETTING_KEYS` (`packages/types/src/constants.ts`)
- `config.schoolBank` (`apps/api/src/config.ts`)

## History

| Date       | Author | Change                                               |
| ---------- | ------ | ---------------------------------------------------- |
| 2026-12-16 | BE-4   | Initial Brownfield SDD baseline spec with AC-1…AC-6. |
