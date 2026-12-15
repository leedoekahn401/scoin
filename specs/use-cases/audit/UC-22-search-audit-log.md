# UC-22: Search and Filter the Audit Log

## Metadata

- **ID:** `UC-22`
- **Bounded Context:** Audit Trail (`apps/api/src/modules/audit/`)
- **Related Requirements:** `FR-AUD-01`, `FR-AUD-02`, `BR-03`
- **Related User Stories:** `US-ADM-08`
- **Code & Tests:** `apps/api/src/modules/audit/audit.routes.ts`, `apps/api/src/modules/audit/audit.service.ts`, `apps/api/src/modules/audit/audit.routes.spec.ts`
- **Status:** Implemented & Verified
- **Owner:** BE-4 (Đặng Xuân Bách)
- **Last updated:** 2026-12-16

## Actor

- **Primary:** Council Admin (`ADMIN`).

## Trigger

- Council admin opens Admin `/audit` to investigate staff actions across money, cards, PINs, users, roles, menu prices, and settings.

## Preconditions

- Caller holds a valid JWT access token with role `ADMIN` (`PERMISSIONS.AUDIT`).

## Main Flow

1. Admin calls `GET /api/v1/admin/audit-logs` with optional filters (`actorId`, `entity`, `action`, `from`, `to`) and pagination (`page`, `pageSize`).
2. The service validates query parameters, converts Vietnam calendar dates (`YYYY-MM-DD`, `+07:00`) into UTC instants via `dateRange()`, and parses comma-separated action prefixes when supplied.
3. The service queries `audit_logs` ordered newest-first (`createdAt desc, id desc`) with actor display names and returns a paginated `AuditLogPage`.

## Alternative Flows

- **A1 — Grouped action filter:** Passing comma-separated prefixes (e.g. `STUDENT_,PARENT_,student.`) translates to a case-insensitive `OR` of `startsWith` clauses.
- **A2 — Open-ended date filter:** Providing only `from` applies `gte` without `lt`; providing only `to` applies `lt` (start of next Vietnam day) without `gte`.

## Exceptions

- **E1 — Unauthorized / Forbidden:** Missing token returns `401`; `PARENT`, `ACCOUNTANT`, or `CAFE_MANAGER` returns `403`.
- **E2 — Validation failure (`400`):** Invalid `actorId` UUID, `pageSize > 100`, invalid calendar date (e.g. `2026-02-30`), or `from > to` returns `400 VALIDATION_FAILED`.

## Postconditions

- Read-only query; audit records remain immutable.

## Acceptance Criteria

### AC-1: Restrict audit log search to `ADMIN` only

- **Given** an unauthenticated caller or callers with roles `PARENT`, `ACCOUNTANT`, or `CAFE_MANAGER`
- **When** they call `GET /api/v1/admin/audit-logs`
- **Then** unauthenticated callers receive `401` and non-`ADMIN` roles receive `403`.

### AC-2: Validate `actorId`, `pageSize`, calendar dates, and `from <= to` ordering

- **Given** invalid query parameters (`actorId=not-a-uuid`, `pageSize=200`, `from=2026-02-30`, or `from=2026-03-10&to=2026-03-05`)
- **When** an `ADMIN` calls `GET /api/v1/admin/audit-logs`
- **Then** the API rejects each invalid query with `400 VALIDATION_FAILED`.

### AC-3: Return newest-first paginated wire entries with safe JSON and BigInt serialization

- **Given** audit rows including BigInt `id`, human and system (`actorId: null`) entries, and non-record `before`/`after` values (primitive or array)
- **When** an `ADMIN` calls `GET /api/v1/admin/audit-logs`
- **Then** entries are ordered newest-first (`createdAt desc, id desc`), BigInt `id` is serialized as string, `actorName` is `null` for system rows, and non-record JSON values normalize to `null`.

### AC-4: Filter by `actorId`, `entity`, single `action` prefix, and Vietnam date boundaries (`BR-03`)

- **Given** full filters (`actorId`, `entity`, `action`, `from`, `to`) or single-bound date filters (`from` only or `to` only)
- **When** an `ADMIN` calls `GET /api/v1/admin/audit-logs`
- **Then** Prisma `where` matches `actorId`, case-insensitive `entity` equals, case-insensitive `action` `startsWith`, and inclusive Vietnam calendar boundaries (`+07:00`).

### AC-5: Filter by comma-separated `action` prefixes for grouped audit categories

- **Given** a comma-separated `action` parameter (including extra whitespace or empty segments)
- **When** an `ADMIN` calls `GET /api/v1/admin/audit-logs`
- **Then** prefixes are trimmed, empty entries are ignored, and Prisma `where.OR` matches any prefix case-insensitively with `startsWith`.

## Dependencies

- `dateRange`, `paginate` (`apps/api/src/common/http/query.ts`)
- `vnDayStart` (`apps/api/src/common/utils/vn-day.ts`)

## History

| Date       | Author | Change                                               |
| ---------- | ------ | ---------------------------------------------------- |
| 2026-12-16 | BE-4   | Initial Brownfield SDD baseline spec with AC-1…AC-5. |
