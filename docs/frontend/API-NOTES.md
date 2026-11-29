# API notes for the backend team

The front-ends call the backend only through `packages/api-client/src/contract.ts`. Every method is annotated with its HTTP route. `packages/api-client/src/http/client.ts` is the exact fetch implementation, so matching the paths, bodies and the error envelope below means the apps work against Express without code changes.

`packages/api-client/src/mock/engine.ts` implements every business rule from the SRS (B5 money safety, BR-01…BR-14, PIN lockout, idempotency, webhook dedup, low-balance re-arm). Treat it as an executable reference for the Express services. `pnpm verify` runs the §B13 demo script against it.

## Conventions the client relies on

- Base URL `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:4000/api/v1` for the Express API). The bundled mock API runs on `http://localhost:4010/api/v1` and `pnpm dev:demo` points all apps at it. JSON in, JSON out. Credits are integers; `…Vnd` fields are VND.
- Errors: non-2xx with `{ "error": { "code": ErrorCode, "message": string, "details"?: object } }`. The UI switches on `code` (see `packages/types/src/errors.ts`) and reads numbers from `details`. The TARGET API spelling is authoritative: `UNAUTHENTICATED`, `INTERNAL_ERROR`, `INVITE_CODE_INVALID`, `PARENT_LIMIT_REACHED`, `KIOSK_UNKNOWN`, `KIOSK_SESSION_EXPIRED`; notification type `NEW_REQUEST`. Codes that carry numbers:
  - `INSUFFICIENT_BALANCE {balance,total}`, `DAILY_LIMIT_REACHED {remainingToday,total,dailyLimit}`, `PIN_INVALID {attemptsLeft}`, `PIN_LOCKED {lockedUntil}`, `TOPUP_AMOUNT_OUT_OF_RANGE {min,max}`, `REFUND_EXCEEDS_BALANCE {balance}`, `STUDENT_HAS_BALANCE {balance}`, `ITEM_UNAVAILABLE {menuItemIds}`.
- Auth: `POST /auth/login` returns `{ accessToken, expiresIn, user: Me }`. The client sends `Authorization: Bearer <accessToken>`. On 401 it calls `POST /auth/refresh` once (with `credentials: "include"`, so the refresh cookie is sent) and expects `{ accessToken }`.
- Browser sessions: login, refresh and logout use a distinct HttpOnly refresh cookie for each allowed app origin. Browsers with the old shared cookie must sign in again once that access token expires. Requests without `Origin`, such as CLI clients, keep using `refresh_token`.
- Login lockout (FR-AUTH-06): Five wrong passwords lock the account for 15 minutes. The fifth failure returns `401 INVALID_CREDENTIALS`. Further sign-in attempts during the lock return `422 ACCOUNT_LOCKED` with `details.lockedUntil` as an ISO timestamp.
- Sign-out: `POST /auth/logout` uses the refresh cookie to revoke the current refresh token, clears the cookie and returns `204`. The client clears its stored access token. A previously issued JWT expires on its original schedule.
- Password change: `POST /auth/change-password` accepts `{ currentPassword, newPassword }` and returns `204`. An incorrect current password returns `401 INVALID_CREDENTIALS` without starting a token refresh.
- Password recovery: `POST /auth/forgot-password` accepts `{ email }` and returns `204` for any well-formed address. An active account receives a link to `/reset-password?token=…` on the configured parent or admin app. The token expires after 30 minutes.
- Reset: `POST /auth/reset-password` accepts `{ token, password }` and returns `204`. A token that is invalid, expired or already used returns `422 RESET_TOKEN_INVALID`. A successful reset invalidates previously issued reset links and refresh tokens for the account. The user signs in again with the new password.
- Profile: `PATCH /me` updates `fullName`, `phone` or a partial `emailPrefs` object for the signed-in user and returns the updated `Me`. An empty phone clears it. Parents can switch email types on or off independently, with in-app notifications unaffected.
- Kiosk: every `/kiosk/*` request carries `X-Kiosk-Key` (device key) and, after sign-in, `X-Kiosk-Session` (the `sessionToken` from `POST /kiosk/sessions`).
- SSE `GET /parent/topups/:id/events`: the client reads it with fetch (so the bearer header works) and expects one `data: {"type":"PAID","topUpId","creditedCredits","balanceAfter"}` or `{"type":"EXPIRED","topUpId"}` event. If the stream fails it polls `GET /parent/topups/:id` every 3 s.
- CORS: allow the four app origins with credentials and the headers `Authorization, Content-Type, X-Kiosk-Key, X-Kiosk-Session`.

## Endpoints added beyond SRS §B7

The screens needed a few routes the SRS did not list. All are implemented in `apps/mock-api` on port `4010`.

| Route                                                                                                  | Why                                                                                                |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `GET /settings/public` → `{pinThresholdCredits, topUpMinCredits, topUpMaxCredits, topUpExpiryMinutes}` | Parent top-up range and POS PIN hint, without admin rights                                         |
| `PATCH /me`                                                                                            | Parent account screen (profile, email prefs FR-NOT-04)                                             |
| `POST /kiosk/cards/identify {cardCode}` → `{fullName, className, photoUrl, pinLockedUntil, hasPin}`    | The kiosk greets the student before the PIN pad                                                    |
| `GET /admin/students/:id/transactions?page&pageSize`                                                   | Wallet history on the student page                                                                 |
| `POST /admin/topups/:id/reviewed`                                                                      | Clear `needsReview` after the accountant checks it                                                 |
| `GET /admin/refunds`, `GET /admin/adjustments`                                                         | History lists next to the forms                                                                    |
| `DELETE /admin/menu/items/:id/sold-out`                                                                | Undo "sold out today"                                                                              |
| `GET /admin/topups/review` returns `TopUpReviewItem` (adds `transferAmountVnd`, `remainderVnd`)        | Show requested vs received                                                                         |
| `/dev/*` (simulate-transfer, demo-cards, reset)                                                        | Demo only. The API serves `simulate-transfer` while the mock payment provider is active (ADR 0007) |

## Shapes

Request/response types are in `packages/types/src/dto.ts` and `entities.ts`. Paginated lists return `{ items, page, pageSize, total }`.
