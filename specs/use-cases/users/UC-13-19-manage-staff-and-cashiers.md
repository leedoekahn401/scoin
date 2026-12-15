# UC-13 & UC-19: Manage Staff Users, Roles, and Cashier Accounts

## Metadata

- **ID:** `UC-13` (Cafeteria manager → cashiers), `UC-19` (Council admin → all staff and roles)
- **Bounded Context:** Staff Management (`apps/api/src/modules/users/`)
- **Related Requirements:** `FR-ADM-04`, `FR-AUTH-04`, `FR-AUD-01`, `NFR-SEC-02`, `NFR-SEC-04`
- **Related User Stories:** `US-MGR-04`, `US-ADM-05`
- **Code & Tests:** `apps/api/src/modules/users/users.routes.ts`, `apps/api/src/modules/users/users.service.ts`, `apps/api/src/modules/users/users.routes.spec.ts`
- **Status:** Implemented & Verified
- **Owner:** BE-4 (Đặng Xuân Bách)
- **Last updated:** 2026-12-16

## Actor

- **Primary (UC-13):** Cafeteria Manager (`CAFE_MANAGER`) — scoped strictly to `CASHIER` accounts.
- **Primary (UC-19):** Council Admin (`ADMIN`) — manages all staff roles (`CASHIER`, `CAFE_MANAGER`, `ACCOUNTANT`, `ADMIN`), never `PARENT` accounts.

## Trigger

- Staff opens Admin `/staff` to view, search, create, update, reset passwords, or deactivate staff accounts.

## Preconditions

- Caller holds a valid JWT access token with role `ADMIN` or `CAFE_MANAGER` (`PERMISSIONS.MENU_AND_CASHIERS`).

## Main Flow

1. Caller lists staff accounts (`GET /api/v1/admin/users`) with pagination, role filter, and search query.
2. Caller creates a staff account (`POST /api/v1/admin/users`) with role-appropriate login identifier (`username` for `CASHIER`, `email` for other staff) and temporary password hashed with Argon2id.
3. Caller updates a staff account (`PATCH /api/v1/admin/users/:id`) to change profile fields, role (`ADMIN` only), status (`ACTIVE`/`DEACTIVATED`), or password.
4. Deactivation or password change revokes all active refresh tokens in the same database transaction.
5. Account creation and updates emit `USER_CREATED` and `USER_UPDATED` audit log entries.

## Alternative Flows

- **A1 — Cafeteria Manager scope (`UC-13`):** Listing always scopes to `role = CASHIER`; filtering for another role returns an empty page immediately.
- **A2 — Reactivation:** Setting `status = ACTIVE` clears `failedLogins` and `lockedUntil` without revoking refresh tokens.

## Exceptions

- **E1 — Unauthorized / Forbidden:** Missing token (`401`), unauthorized role (`403`), `CAFE_MANAGER` creating/editing non-cashier or promoting a cashier (`403`), or attempting to modify a `PARENT` account (`403`).
- **E2 — Validation failure:** Missing `username` for `CASHIER`, missing `email` for non-cashier, invalid UUID, creating `PARENT` role, or changing to a role lacking its required identifier (`400`).
- **E3 — Uniqueness conflict:** Duplicate `email` returns `409 EMAIL_TAKEN`; duplicate `username` returns `409 USERNAME_TAKEN`.
- **E4 — Unknown user:** Updating a non-existent ID returns `404`.

## Postconditions

- Passwords are stored exclusively as Argon2id hashes (`NFR-SEC-02`).
- Deactivated or password-reset staff have all active refresh tokens revoked atomically.

## Acceptance Criteria

### UC-13 / AC-1: Restrict staff management routes to `ADMIN` and `CAFE_MANAGER`

- **Given** an unauthenticated caller or a caller with role `PARENT`, `CASHIER`, or `ACCOUNTANT`
- **When** they call `/api/v1/admin/users`
- **Then** unauthenticated callers receive `401` and unauthorized roles receive `403`.

### UC-13 / AC-2: Scope `CAFE_MANAGER` listing strictly to `CASHIER` accounts

- **Given** a signed-in `CAFE_MANAGER`
- **When** they call `GET /api/v1/admin/users` without a role filter or with `?role=ADMIN`
- **Then** unfiltered listing queries only `role = CASHIER`, and requesting a non-cashier role returns an empty paginated result (`total = 0`) without querying the database.

### UC-13 / AC-3: Allow `CAFE_MANAGER` to create `CASHIER` accounts only

- **Given** a signed-in `CAFE_MANAGER`
- **When** they call `POST /api/v1/admin/users` with `role = CASHIER` vs `role = ACCOUNTANT`
- **Then** creating a `CASHIER` lowercases `username`, hashes the password, and returns `201`, while creating any other role returns `403 FORBIDDEN`.

### UC-13 / AC-4: Allow `CAFE_MANAGER` to deactivate or reset password for cashiers only

- **Given** a signed-in `CAFE_MANAGER`
- **When** they deactivate a `CASHIER`, reset a `CASHIER` password, attempt to modify an `ACCOUNTANT`, or attempt to promote a `CASHIER` to `CAFE_MANAGER`
- **Then** cashier deactivation/password reset succeeds (`200`) and revokes active refresh tokens atomically, while non-cashier edits or role promotions return `403`.

### UC-19 / AC-1: Allow `ADMIN` to list and search all non-parent staff with optional role filter

- **Given** a signed-in `ADMIN`
- **When** they call `GET /api/v1/admin/users` with search terms or a specific `role` filter
- **Then** default listing excludes `PARENT` (`role: { not: PARENT }`), explicit `role` filters by that staff role, and search matches `fullName`, `email`, or `username` case-insensitively.

### UC-19 / AC-2: Allow `ADMIN` to create non-cashier staff accounts with hashed password and audit

- **Given** a signed-in `ADMIN`
- **When** they call `POST /api/v1/admin/users` for `ACCOUNTANT` (valid) or `PARENT` (invalid)
- **Then** valid staff creation trims `fullName`, lowercases `email`, hashes password with Argon2id, returns `201`, and audits `USER_CREATED`, while `role = PARENT` is rejected with `400`.

### UC-19 / AC-3: Enforce identifier requirements and map unique collisions to 409

- **Given** invalid identifier combinations or colliding `email`/`username` values
- **When** calling `POST /api/v1/admin/users`
- **Then** `CASHIER` without `username` and non-`CASHIER` without `email` return `400 VALIDATION_FAILED`, and Prisma `P2002` maps to `409 EMAIL_TAKEN` or `409 USERNAME_TAKEN`.

### UC-19 / AC-4: Allow `ADMIN` to update profile, switch compatible roles, reactivate, and reset passwords

- **Given** an existing staff user
- **When** an `ADMIN` calls `PATCH /api/v1/admin/users/:id` to update profile fields, switch compatible roles (e.g. `ACCOUNTANT` → `CAFE_MANAGER`), switch incompatible roles (no `username` or no `email`), reactivate (`status = ACTIVE`), or reset `password`
- **Then** incompatible role switches return `400`, reactivation clears `failedLogins`/`lockedUntil` without revoking sessions, password reset hashes the password, clears lockout, and revokes refresh tokens atomically, and `USER_UPDATED` is audited.

### UC-19 / AC-5: Reject malformed IDs, missing users, and `PARENT` edits

- **Given** a malformed UUID, an unknown user ID, or a `PARENT` user ID
- **When** calling `PATCH /api/v1/admin/users/:id`
- **Then** malformed IDs return `400`, unknown users return `404`, and `PARENT` targets return `403`.

## Dependencies

- `can()` permission helper (`packages/types/src/permissions.ts`)
- `hashSecret()` Argon2id helper (`apps/api/src/common/utils/hash.ts`)

## History

| Date       | Author | Change                                                                    |
| ---------- | ------ | ------------------------------------------------------------------------- |
| 2026-12-16 | BE-4   | Initial Brownfield SDD baseline spec with UC-13 AC-1…AC-4 & UC-19 AC-1…5. |
