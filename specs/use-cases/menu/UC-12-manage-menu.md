# UC-12: Manage Menu Categories, Items, Prices, and Daily Sold-Out

## Metadata

- **ID:** `UC-12`
- **Bounded Context:** Cafeteria Menu (`apps/api/src/modules/menu/`)
- **Related Requirements:** `FR-MENU-01`, `FR-MENU-02`, `FR-MENU-03`, `FR-AUD-01`, `BR-03`, `BR-13`
- **Related User Stories:** `US-MGR-01`, `US-MGR-02`
- **Code & Tests:** `apps/api/src/modules/menu/menu.routes.ts`, `apps/api/src/modules/menu/menu.service.ts`, `apps/api/src/modules/menu/menu.routes.spec.ts`
- **Status:** Implemented & Verified
- **Owner:** BE-4 (Đặng Xuân Bách)
- **Last updated:** 2026-12-16

## Actor

- **Primary:** Cafeteria Manager (`CAFE_MANAGER`), Council Admin (`ADMIN`).

## Trigger

- Staff opens Admin `/menu` to create, edit, reorder, archive categories/items, update item prices, or toggle an item's sold-out state for today.

## Preconditions

- Caller holds a valid JWT access token with role `CAFE_MANAGER` or `ADMIN` (`PERMISSIONS.MENU_AND_CASHIERS`).

## Main Flow

1. Staff lists categories (`GET /api/v1/admin/menu/categories`) with nested items sorted by `sortOrder` and `name`.
2. Staff creates (`POST /api/v1/admin/menu/categories`) or updates/archives (`PATCH /api/v1/admin/menu/categories/:id`) categories.
3. Staff lists (`GET /api/v1/admin/menu/items`), creates (`POST /api/v1/admin/menu/items`), or updates (`PATCH /api/v1/admin/menu/items/:id`) menu items and credit prices.
4. Staff toggles daily sold-out (`POST /api/v1/admin/menu/items/:id/sold-out` and `DELETE /api/v1/admin/menu/items/:id/sold-out`) scoped to the current Asia/Ho_Chi_Minh calendar day.
5. Category and item mutations emit audit log entries (`MENU_CATEGORY_CREATED`, `MENU_CATEGORY_UPDATED`, `MENU_ITEM_CREATED`, `MENU_ITEM_UPDATED`).

## Alternative Flows

- **A1 — Explicit vs. auto `sortOrder`:** When creating a category without `sortOrder`, the system assigns `max(sortOrder) + 1` (or `0` when no categories exist yet).
- **A2 — Clear sold-out:** Deleting sold-out clears `soldOutDate` back to `null` so the item returns to the POS immediately.

## Exceptions

- **E1 — Unauthorized / Forbidden:** Missing token returns `401`; `PARENT`, `CASHIER`, or `ACCOUNTANT` returns `403`.
- **E2 — Validation failure:** Invalid UUID, empty name, or `priceCredits <= 0` returns `400`.
- **E3 — Missing category or item:** Updating a non-existent category/item, creating an item under an unknown category, moving an item to an unknown category, or toggling sold-out on an unknown item returns `404`.

## Postconditions

- Menu changes are persisted in PostgreSQL; price updates affect future orders only while historical `OrderItem` snapshots remain untouched (`BR-13`).
- Sold-out dates use `vnToday()` (`Asia/Ho_Chi_Minh`, `BR-03`) and reset automatically on the next Vietnam day.

## Acceptance Criteria

### AC-1: Restrict menu administration to `CAFE_MANAGER` and `ADMIN`

- **Given** an unauthenticated caller or a caller signed in as `PARENT`, `CASHIER`, or `ACCOUNTANT`
- **When** they call any `/api/v1/admin/menu/*` endpoint
- **Then** unauthenticated callers receive `401` and unauthorized roles receive `403`.

### AC-2: List categories with nested items and ISO calendar `soldOutDate`

- **Given** menu categories and items exist, including an item marked sold out on `2026-12-03`
- **When** an authorized manager calls `GET /api/v1/admin/menu/categories`
- **Then** the response returns `200` with categories ordered by `sortOrder` and `name`, nested items, and `soldOutDate` formatted as `"2026-12-03"` (or `null`).

### AC-3: Create a category with auto-incremented or explicit `sortOrder` and audit trail

- **Given** existing categories with maximum `sortOrder = 3` (or an empty table)
- **When** an admin calls `POST /api/v1/admin/menu/categories` with trimmed name `"  Đồ uống  "` and omitted `sortOrder` (or an explicit `sortOrder`)
- **Then** the category is created with `sortOrder = 4` (or `0` when empty, or the explicit value), returned as `201`, and audited as `MENU_CATEGORY_CREATED`.

### AC-4: Update or archive a category with validation and 404 handling

- **Given** a category update payload (`name`, `sortOrder`, `archived`)
- **When** a manager calls `PATCH /api/v1/admin/menu/categories/:id`
- **Then** malformed IDs return `400`, missing categories return `404`, and valid updates return `200` with `MENU_CATEGORY_UPDATED` audited.

### AC-5: Filter menu items by category, archived flag, and availability

- **Given** query parameters `categoryId`, `archived`, and `available`
- **When** a manager calls `GET /api/v1/admin/menu/items`
- **Then** the query forwards exact filter conditions and returns `200` with matching items.

### AC-6: Create a menu item with price validation, category check, and default availability

- **Given** a new menu item payload
- **When** a manager calls `POST /api/v1/admin/menu/items`
- **Then** `priceCredits <= 0` returns `400`, an unknown `categoryId` returns `404`, and valid input normalizes blank `imageUrl` to `null`, defaults `available = true`, returns `201`, and audits `MENU_ITEM_CREATED`.

### AC-7: Update menu item price, category, availability, or archive flag (`FR-MENU-02`, `BR-13`)

- **Given** an existing menu item
- **When** a manager calls `PATCH /api/v1/admin/menu/items/:id` to update `priceCredits`, move `categoryId`, or change `available`/`archived`/`imageUrl`
- **Then** missing item or target category returns `404`, valid updates return `200` with updated fields, and `MENU_ITEM_UPDATED` is audited.

### AC-8: Mark and clear daily sold-out using Asia/Ho_Chi_Minh day (`FR-MENU-03`, `BR-03`)

- **Given** an existing menu item (or a missing item ID)
- **When** a manager calls `POST /api/v1/admin/menu/items/:id/sold-out` or `DELETE /api/v1/admin/menu/items/:id/sold-out`
- **Then** missing items return `404`, `POST` sets `soldOutDate` to the current Vietnam calendar day (e.g. `2026-03-01T18:30:00Z` → `2026-03-02`), and `DELETE` resets `soldOutDate` to `null`.

## Dependencies

- `vnToday` (`apps/api/src/common/utils/vn-day.ts`)
- `route()` audit hook (`apps/api/src/common/http/route.ts`)

## History

| Date       | Author | Change                                               |
| ---------- | ------ | ---------------------------------------------------- |
| 2026-12-16 | BE-4   | Initial Brownfield SDD baseline spec with AC-1…AC-8. |
