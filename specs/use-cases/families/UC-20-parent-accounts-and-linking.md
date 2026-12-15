# UC-20: Create Preset Parent Accounts and Manage Parent–Student Links

## Metadata

- **ID:** `UC-20`
- **Bounded Context:** Family Linking (`apps/api/src/modules/families/`)
- **Related Requirements:** `FR-FAM-01`, `FR-FAM-03`, `FR-FAM-05`, `FR-AUTH-02`, `FR-AUD-01`
- **Related User Stories:** `US-ADM-04`
- **Code & Tests:** `apps/api/src/modules/families/families.routes.ts`, `apps/api/src/modules/families/families.service.ts`, `apps/api/src/modules/families/families.routes.spec.ts`
- **Status:** Implemented & Verified
- **Owner:** BE-4 (Đặng Xuân Bách)
- **Last updated:** 2026-12-16

## Actor

- **Primary:** Council Admin (`ADMIN`).

## Trigger

- Council admin opens a student record on Admin `/students/[id]` to create a preset parent account, link an existing parent account, or unlink a parent.

## Preconditions

- Caller holds a valid JWT access token with role `ADMIN` (`PERMISSIONS.STUDENTS`).
- Target student(s) exist in PostgreSQL.

## Main Flow

1. Admin submits parent name, email, optional phone, and `studentIds` (`POST /api/v1/admin/parents`).
2. Inside one database transaction, the system verifies all students exist and each has fewer than `RULES.MAX_PARENTS_PER_STUDENT` (2) linked parents, creates the `PARENT` account with `mustChangePassword = true`, links the students, and stores the SHA-256 hash of a 12-hour single-use password setup token.
3. After commit, the system emails the HTML-escaped setup link pointing to the Parent PWA `/reset-password?token=...`.
4. To attach an existing parent to another student, admin calls `POST /api/v1/admin/students/:id/parents`.
5. To remove a link, admin calls `DELETE /api/v1/admin/students/:id/parents/:parentId`.

## Alternative Flows

- **A1 — Duplicate student IDs in request:** Repeated `studentIds` in `POST /api/v1/admin/parents` are deduplicated before checking and linking.
- **A2 — Best-effort email delivery:** If SMTP fails after DB commit, the error is logged and the newly created parent account is still returned (`201`).

## Exceptions

- **E1 — Unauthorized / Forbidden:** Missing token (`401`) or non-`ADMIN` role (`403`).
- **E2 — Validation (`400`):** Invalid email, empty `studentIds`, malformed UUID, or linking a non-`PARENT` user.
- **E3 — Not Found (`404`):** Unknown student, unknown parent, or missing parent–student link on unlink.
- **E4 — Conflict (`409`):** Duplicate parent email (`EMAIL_TAKEN`) or parent already linked to that student (`ALREADY_LINKED`).
- **E5 — Rule violation (`422`):** Student already has 2 linked parents (`PARENT_LIMIT_REACHED`, `FR-FAM-03`).

## Postconditions

- Preset parent accounts require password setup via the 12-hour single-use token before first login.
- All create/link/unlink actions are audited (`PARENT_CREATED`, `PARENT_LINKED`, `PARENT_UNLINKED`).

## Acceptance Criteria

### AC-1: Restrict family management endpoints to `ADMIN` only

- **Given** unauthenticated callers or callers with roles `PARENT` or `CAFE_MANAGER`
- **When** they call `POST /admin/parents`, `POST /admin/students/:id/parents`, or `DELETE /admin/students/:id/parents/:parentId`
- **Then** unauthenticated callers receive `401` and non-`ADMIN` callers receive `403`.

### AC-2: Create preset parent account with 12-hour setup token, HTML-escaped email, and best-effort mail delivery (`FR-FAM-01`)

- **Given** a valid parent payload with `fullName`, mixed-case `email`, optional `phone`, and `studentIds` (possibly with duplicates)
- **When** an `ADMIN` calls `POST /api/v1/admin/parents`
- **Then** `studentIds` are deduplicated, `email` is lowercased, `mustChangePassword` is `true`, a single-use token hash expiring in `RULES.PASSWORD_SETUP_HOURS` (12h) is persisted, an HTML-escaped setup link is emailed (without failing the request if SMTP throws), `201` is returned, and `PARENT_CREATED` is audited.

### AC-3: Enforce validation, student existence, max-2-parents rule, and unique email on parent creation (`FR-FAM-03`)

- **Given** invalid body fields, an unknown student ID, a student with 2 linked parents, or an existing email
- **When** an `ADMIN` calls `POST /api/v1/admin/parents`
- **Then** invalid body returns `400`, missing student returns `404`, student at limit returns `422 PARENT_LIMIT_REACHED`, and duplicate email returns `409 EMAIL_TAKEN`.

### AC-4: Link an existing parent account enforcing max 2 parents and no duplicates (`FR-FAM-03`)

- **Given** a student ID and an existing user ID
- **When** an `ADMIN` calls `POST /api/v1/admin/students/:id/parents`
- **Then** linking a valid second parent returns `201` and audits `PARENT_LINKED`; unknown student/parent returns `404`; non-`PARENT` user returns `400`; already linked returns `409 ALREADY_LINKED`; and a third parent returns `422 PARENT_LIMIT_REACHED`.

### AC-5: Unlink a parent from a student (`FR-FAM-05`)

- **Given** a student ID and parent ID
- **When** an `ADMIN` calls `DELETE /api/v1/admin/students/:id/parents/:parentId`
- **Then** malformed UUIDs return `400`, missing links return `404`, and existing links are deleted returning `204` with `PARENT_UNLINKED` audited.

## Dependencies

- `sha256` (`apps/api/src/common/utils/codes.ts`), `hashSecret` (`apps/api/src/common/utils/hash.ts`)
- `mailService` (`apps/api/src/modules/notifications/mail.service.ts`)

## History

| Date       | Author | Change                                               |
| ---------- | ------ | ---------------------------------------------------- |
| 2026-12-16 | BE-4   | Initial Brownfield SDD baseline spec with AC-1…AC-5. |
