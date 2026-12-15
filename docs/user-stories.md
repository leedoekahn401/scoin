# User stories

The requirements of [SRS v1.1](srs/schoolcoin-srs-v1.1.md) rewritten as user stories, one epic per
actor. Each story names the requirements it covers (FR, BR, UC), its priority (**M** must, **S**
should, **C** could), its sprint from the [backlog](backlog.md) and where it shows up.

The SRS stays the source of truth: when a requirement changes, change the SRS first, then the
story. The [traceability table](#traceability) at the end checks that every FR has a story.

**Roles:** parent, student (no account: card + PIN), cashier, cafeteria manager, accountant,
council admin, plus two system actors (SePay, scheduler). What each role may do is the permission
matrix (SRS §4.12, `PERMISSIONS` in `packages/types`).

**Units:** 1 credit = 1,000 VND, always whole credits (BR-01). "Today" is the Asia/Ho_Chi_Minh day (BR-03).

## Contents

- [E1 Accounts and sign-in](#e1-accounts-and-sign-in) (all users)
- [E2 Parent](#e2-parent) (Parent PWA)
- [E3 Student at the kiosk](#e3-student-at-the-kiosk) (Kiosk)
- [E4 Cashier](#e4-cashier) (POS)
- [E5 Cafeteria manager](#e5-cafeteria-manager) (Admin, POS)
- [E6 Accountant](#e6-accountant) (Admin)
- [E7 Council admin](#e7-council-admin) (Admin)
- [E8 System](#e8-system) (SePay webhook, scheduler, ledger)
- [Traceability](#traceability)

---

## E1 Accounts and sign-in

### US-AUTH-01 Sign in

**As a** parent or staff member, **I want** to sign in with my email (cashiers: username) and
password, **so that** only I can use my account.

`M` · Sprint 1 · FR-AUTH-01, FR-AUTH-04 · UC-02 · all apps, `/login`

- Given valid credentials, when I sign in, then I land on my app's home and see only the sections my role may use.
- Given wrong credentials, then I see one generic error that does not say whether the email exists.
- Given my role lacks a permission, when I call that endpoint or open that admin screen, then I get `403` / a "no access" notice.

### US-AUTH-02 Set my password the first time

**As a** parent whose account the school created, **I want** to set my password from the emailed
link, **so that** I can sign in without ever registering myself.

`M` · Sprint 1 · FR-AUTH-02, FR-FAM-01 · UC-02, UC-20 · Parent `/reset-password`

- Given the setup link is less than 12 hours old and unused, when I choose a password, then I can sign in with it.
- Given the link is expired or already used, then I am told to ask the school for a new one.
- There is no self sign-up screen and no invite or linking code.

### US-AUTH-03 Reset a forgotten password

**As a** parent or staff member, **I want** to reset my password by email, **so that** I am not locked out for good.

`S` · Sprint 1 · FR-AUTH-03 · UC-02 · Parent, Admin `/forgot-password` → `/reset-password`

- When I ask for a reset, then the same confirmation is shown whether or not the email exists.
- The emailed link works once and expires after 30 minutes.

### US-AUTH-04 Stay signed in for the right time

**As a** user, **I want** my session to last as long as my job needs and no longer, **so that** a
shared device does not stay open to strangers.

`S` · Sprint 1 · FR-AUTH-05 · all apps

- Sessions end after inactivity: 30 minutes for admin roles, 12 hours for cashiers, 30 days for parents.
- Access tokens are short-lived and renewed with a refresh token; signing out revokes the refresh token.

### US-AUTH-05 Lock an account under attack

**As the** school, **I want** repeated wrong passwords to lock an account, **so that** passwords cannot be guessed.

`C` · Sprint 1 · FR-AUTH-06, NFR-SEC-07 · all apps

- After 5 failed attempts the account locks for 15 minutes.
- Sign-in is also rate-limited to 10 requests per minute per IP.

### US-AUTH-06 Update my profile

**As a** parent, **I want** to change my name, phone and password, **so that** the school can reach me.

`M` · Sprint 1 · FR-AUTH-02 · Parent `/account`

- Changing the password requires the current password.

---

## E2 Parent

### US-PAR-01 See my children's balances

**As a** parent, **I want** to see each of my children with their balance, **so that** I know who needs credits.

`M` · Sprint 2 · FR-FAM-04 · UC-03 · Parent `/`

- I see only students linked to my account; any other student id answers `403`/`404`.

### US-PAR-02 See what my child bought

**As a** parent, **I want** a child's balance, today's spending and transactions grouped by day,
**so that** I know how the money is spent.

`M` · Sprint 2 · FR-FAM-04, FR-WAL-02 · UC-03 · Parent `/children/[studentId]`

- Each entry shows type (purchase, top-up, reversal, refund, adjustment), amount, resulting balance and time.
- Today's spending is purchases minus reversals of today's purchases (BR-04).

### US-PAR-03 Top up by bank transfer

**As a** parent, **I want** to top up my child's wallet by scanning a VietQR code, **so that** I
don't have to send cash to school.

`M` · Sprint 2 · FR-TOP-01, FR-TOP-02, FR-TOP-05, FR-TOP-09, BR-06, BR-07, BR-08 · UC-04 · Parent `/topup`, `/topup/[id]`

- I can pick 50 / 100 / 200 / 500 credits or type an amount between 10 and 2,000 (configurable).
- I see the QR, bank, account number, holder, amount in VND, payment code (`SC` + 8 digits) as transfer content and a 30-minute countdown.
- When the transfer arrives, the screen changes to "success" within 5 seconds without reloading, and an email receipt is sent.
- If I leave the page, the top-up stays pending and I can reopen it.
- A transfer arriving after the countdown is still credited.

### US-PAR-04 See my recent top-ups

**As a** parent, **I want** a list of my top-ups with their status, **so that** I can check a payment went through.

`S` · Sprint 2 · FR-TOP-10 · Parent `/topups`

- Status is one of pending, paid, expired; a pending one opens its QR again.

### US-PAR-05 Answer my child's credit request

**As a** parent, **I want** to approve or decline my child's request for credits, **so that** I
stay in control of what they get.

`M` · Sprint 2 · FR-REQ-02, FR-REQ-03 · UC-06 · Parent `/requests`

- I see the amount, the child's note and the current balance.
- Approve starts a top-up with the requested amount, which I may change; when it is paid the request becomes paid.
- Decline takes an optional reason; my child sees the outcome at the kiosk.
- Once one parent answers, the other parent sees the request as closed and cannot answer it.

### US-PAR-06 Set a daily spending limit

**As a** parent, **I want** to cap how much my child can spend per day, **so that** a full wallet isn't spent in one day.

`M` · Sprint 2 · FR-CTL-01, FR-CTL-03 · UC-05 · Parent `/children/[studentId]`

- The limit is 1–1,000 credits, or none.
- Both linked parents see and edit the same setting; it applies from the next purchase.

### US-PAR-07 Get warned when the balance is low

**As a** parent, **I want** an alert when my child's balance drops below a threshold I choose, **so that** I top up in time.

`M` · Sprint 2 · FR-CTL-02, FR-NOT-02 · UC-05 · Parent `/children/[studentId]`

- One alert per crossing: a purchase taking the balance from at or above the threshold to below it alerts each linked parent once.
- No further alert until the balance is back at or above the threshold.

### US-PAR-08 Lock a lost card

**As a** parent, **I want** to lock my child's card at once, **so that** nobody else can spend the balance.

`M` · Sprint 2 · FR-CTL-04, FR-NOT-03 · UC-07 · Parent `/children/[studentId]`

- The card stops working at the POS and kiosk immediately; the balance is untouched.
- Only a council admin can issue the replacement card.
- Every linked parent is notified that the card was locked.

### US-PAR-09 Read my notifications

**As a** parent, **I want** one list of everything that happened, with an unread count, **so that** I don't miss anything.

`M` · Sprint 2 · FR-NOT-01, FR-NOT-03 · Parent `/notifications`

- I am notified in the app and by email of: top-up paid, low balance, new credit request, card locked.
- I can mark one or all notifications as read.

### US-PAR-10 Choose which emails I get

**As a** parent, **I want** to turn off email for some notification types, **so that** my inbox stays quiet.

`C` · Sprint 3 · FR-NOT-04 · Parent `/account`

- In-app notifications always stay on.

---

## E3 Student at the kiosk

### US-KIO-01 Sign in with my card

**As a** student, **I want** to scan my card and enter my PIN at the kiosk, **so that** I can see my own wallet.

`M` · Sprint 2 · FR-KIO-01, FR-KIO-06, BR-11 · UC-10 · Kiosk

- A locked or unknown card is refused with "please see the office".
- After 5 wrong PINs (counted together with the POS) the PIN locks for 15 minutes.
- Only registered kiosk devices (`X-Kiosk-Key`) can call kiosk endpoints; PIN tries are limited to 5 per minute per device.

### US-KIO-02 Check my balance

**As a** student, **I want** to see my balance, today's spending against my limit and my last 10
transactions, **so that** I know what I can still buy.

`M` · Sprint 2 · FR-KIO-02 · UC-10 · Kiosk

### US-KIO-03 Ask my parent for credits

**As a** student, **I want** to send my parents a request for credits, **so that** I don't run out at lunch.

`M` · Sprint 2 · FR-KIO-03, FR-REQ-01, BR-09 · UC-11 · Kiosk

- I pick 20 / 50 / 100 / 200 credits and may add a note of up to 100 characters.
- Every linked parent is notified in the app and by email.
- After 3 requests today the button is disabled with an explanation.
- With no linked parent, I am told to see the office.

### US-KIO-04 See what happened to my requests

**As a** student, **I want** to see my requests from the last 7 days and their status, **so that** I know whether credits are coming.

`S` · Sprint 2 · FR-KIO-04 · Kiosk

- Status is pending, approved, paid, declined (with the reason) or expired.

### US-KIO-05 Be signed out automatically

**As a** student, **I want** the kiosk to sign me out when I walk away, **so that** the next student can't see my wallet.

`M` · Sprint 2 · FR-KIO-05 · Kiosk

- Sign-out happens after 30 seconds without input, or when I tap "Done".

---

## E4 Cashier

### US-POS-01 Build an order

**As a** cashier, **I want** to tap items from the menu into a cart, **so that** I can ring up an order fast.

`M` · Sprint 1 · FR-POS-01, FR-POS-02 · UC-08 · POS `/`

- The menu is grouped by category with prices in credits; unavailable and sold-out items are hidden.
- I can add, remove and change quantities and always see the total.

### US-POS-02 Identify the student

**As a** cashier, **I want** to scan the student's card and see their photo, name, class, balance
and what they can still spend today, **so that** I know the card belongs to the student in front of me.

`M` · Sprint 1 · FR-POS-03, FR-POS-04 · UC-08 · POS `/`

- A USB scanner (keyboard input) or the webcam both work.
- A locked or unknown card shows "Card not valid — please see the office".

### US-POS-03 Ask for the PIN on large orders

**As a** cashier, **I want** the POS to ask for the student's PIN above a threshold, **so that** a borrowed or stolen card can't buy much.

`M` · Sprint 1 · FR-POS-05, BR-05, BR-11 · UC-08 · POS PIN pad

- Orders above the PIN threshold (default 50 credits) need the PIN.
- A wrong PIN shows the attempts left; the 5th wrong try locks the PIN for 15 minutes.

### US-POS-04 Charge or decline with a clear reason

**As a** cashier, **I want** the charge to either succeed or be declined with a specific reason,
**so that** I can tell the student exactly what is wrong.

`M` · Sprint 1 · FR-POS-06, FR-WAL-03, BR-02, BR-04, BR-13, NFR-REL-02 · UC-08 · POS `/`

- A charge succeeds only if the card is active, the PIN (when needed) is correct, the balance is enough and the daily limit is not exceeded.
- A decline names the reason (e.g. "Not enough credits: balance 12, total 25", "Daily limit reached: 8 credits left today") and changes nothing.
- On success I see "Paid" and the new balance, and the cart clears.
- The order keeps each item's name and price at the time of sale.
- A retry after a network failure uses the same idempotency key, so the student is never charged twice.

### US-POS-05 See and void my orders today

**As a** cashier, **I want** to list my orders today and void one with a reason, **so that** I can fix a mistake.

`M` · Sprint 1 · FR-POS-07, FR-POS-08, BR-10 · UC-09 · POS `/orders`

- I can void only my own orders, only on the same day; the credits go back with a reversal entry.
- After midnight, the fix is an accountant adjustment (US-ACC-05).

### US-POS-06 Work without a mouse

**As a** cashier, **I want** to run the POS by keyboard and touch, with the scan field always focused, **so that** the queue keeps moving.

`S` · Sprint 2 · FR-POS-09 · POS

---

## E5 Cafeteria manager

### US-MGR-01 Manage the menu

**As a** cafeteria manager, **I want** to create, edit and archive categories and items, **so that** the POS sells what the kitchen makes.

`M` · Sprint 1 · FR-MENU-01, FR-MENU-02, BR-13 · UC-12 · Admin `/menu`

- An item has name, category, price in credits, image and an available flag.
- A price change applies to new orders only; past orders keep their price.
- Price changes are written to the audit log.

### US-MGR-02 Mark an item sold out

**As a** cafeteria manager, **I want** to mark an item sold out for the day in one tap, **so that** cashiers stop selling it.

`S` · Sprint 1 · FR-MENU-03 · Admin `/menu`, POS

- The item disappears from the POS until the next day.

### US-MGR-03 Void any order today

**As a** cafeteria manager, **I want** to void any cashier's order on the same day, **so that** I can fix mistakes my cashiers can't.

`M` · Sprint 1 · FR-POS-07, BR-10 · UC-09 · Admin `/orders`, POS

### US-MGR-04 Manage cashier accounts

**As a** cafeteria manager, **I want** to create and deactivate cashier accounts, **so that** staff changes don't wait for the admin.

`M` · Sprint 1 · FR-ADM-04 · UC-13 · Admin `/staff`

- I can create only cashier accounts; other roles are the council admin's.

### US-MGR-05 See sales

**As a** cafeteria manager, **I want** sales totals by day, item and category for a date range, **so that** I can plan the menu.

`M` · Sprint 3 · FR-RPT-01 · UC-17 · Admin `/reports`

- The report exports to CSV.

---

## E6 Accountant

### US-ACC-01 Record a cash top-up

**As an** accountant, **I want** to record cash a parent hands in, **so that** families without banking apps can top up.

`M` · Sprint 1 · FR-TOP-08 · UC-14 · Admin `/money/cash`

- I enter student, amount and note; a printable receipt number is shown.
- The top-up is written to the ledger and the audit log.

### US-ACC-02 Resolve unmatched payments

**As an** accountant, **I want** to assign a transfer with no valid payment code to the right
student, or ignore it with a reason, **so that** no parent's money is lost.

`M` · Sprint 2–3 · FR-TOP-06, FR-TOP-07 · UC-15 · Admin `/money/unmatched`

- I see bank, time, amount, sender description and transfer content, and search students by name or code.
- Assign credits the wallet and records me as the resolver; Ignore needs a reason. Both are audited.

### US-ACC-03 Review odd top-ups

**As an** accountant, **I want** top-ups whose amount differs from the request flagged for me, **so that** I can follow up with the parent.

`M` · Sprint 2 · BR-06 · UC-04 (5a) · Admin `/money/review`

- The wallet gets ⌊VND / 1,000⌋ credits; any remainder under 1,000 VND is shown on the transaction.

### US-ACC-04 Record a refund

**As an** accountant, **I want** to record a refund of part or all of a balance, **so that** a
leaving student gets their money back.

`M` · Sprint 3 · FR-RFD-01, BR-14 · UC-16 · Admin `/money/refunds`

- I choose the method (cash or bank transfer) and a note; the wallet is debited and the payout happens outside the system.
- A refund can't exceed the balance.

### US-ACC-05 Correct a past mistake

**As an** accountant, **I want** to post an adjustment with a reason, **so that** I can correct an error after the same-day void window.

`M` · Sprint 3 · FR-WAL-04, BR-10 · Admin `/money/refunds`

- An adjustment is a new ledger entry; nothing is edited or deleted. It is audited.

### US-ACC-06 Reconcile the money

**As an** accountant, **I want** top-up, outstanding-balance and reconciliation reports and a
dashboard, **so that** the books match the bank.

`M`/`S` · Sprint 3 · FR-RPT-02, FR-RPT-03, FR-RPT-04, FR-RPT-05 · UC-17 · Admin `/`, `/reports`

- Top-ups by method (SePay, cash) and by day, exportable to CSV.
- Outstanding balance: the sum of all wallets, i.e. what the school owes students.
- Reconciliation: money received through SePay vs credits issued, listing unmatched and ignored payments.
- Dashboard: today's sales, today's top-ups, unmatched payments waiting, outstanding balance.

---

## E7 Council admin

### US-ADM-01 Manage students

**As a** council admin, **I want** to create, edit, deactivate and CSV-import students, **so that** the roster matches the school.

`M` · Sprint 1 · FR-ADM-01, FR-WAL-01, BR-14 · UC-18 · Admin `/students`, `/students/[id]`

- Each new student gets one wallet with 0 credits.
- The CSV has student code, full name, class and optional photo; bad rows are reported, not silently skipped.
- A student can be deactivated only with a balance of 0.

### US-ADM-02 Issue and print cards

**As a** council admin, **I want** to issue, lock, replace and print cards, **so that** every student can pay.

`M` · Sprint 1 · FR-ADM-02, BR-12 · UC-07, UC-18 · Admin `/students/[id]`, `/cards`

- The system generates the card code; a student has at most one active card.
- Replacing a card marks the old one replaced; the balance is untouched.
- The print layout shows QR code, name, class and photo.

### US-ADM-03 Set a student's PIN

**As a** council admin, **I want** to set and reset a student's PIN, **so that** a student who forgets it can pay again.

`M` · Sprint 1 · FR-ADM-03 · UC-18 · Admin `/students/[id]`

- PINs are stored hashed; resetting clears the wrong-PIN lock. The action is audited.

### US-ADM-04 Create parent accounts and link families

**As a** council admin, **I want** to create parent accounts and link them to students, **so that** parents can start using the app.

`M` · Sprint 1 · FR-FAM-01, FR-FAM-03, FR-FAM-05 · UC-20 · Admin `/students/[id]`

- I enter full name, email and phone; the parent gets a single-use setup link valid for 12 hours.
- A student can have at most two parents; a third link is rejected.
- I can unlink a parent from a student.

### US-ADM-05 Manage staff users

**As a** council admin, **I want** to create staff users with one role each and deactivate them, **so that** each person has exactly the access they need.

`M` · Sprint 1 · FR-ADM-04 · UC-19 · Admin `/staff`

### US-ADM-06 Change settings

**As a** council admin, **I want** to change the PIN threshold, top-up min/max, top-up expiry and the school's bank details, **so that** the system fits the school.

`S` · Sprint 2 · FR-ADM-05 · UC-21 · Admin `/settings`

- Every change is audited with before and after values.

### US-ADM-07 Register kiosk devices

**As a** council admin, **I want** to register and revoke kiosk devices, **so that** only school kiosks can sign students in.

`S` · Sprint 2 · FR-ADM-06 · Admin `/settings/kiosks`

- The device key is shown once at registration; a revoked device is refused immediately.

### US-ADM-08 Search the audit log

**As a** council admin, **I want** a searchable record of every staff action on money, cards,
PINs, users, roles, prices and settings, **so that** I can answer "who did this?".

`M`/`S` · Sprint 3 · FR-AUD-01, FR-AUD-02 · UC-22 · Admin `/audit`

- Each entry has who, what, before/after, when and IP.
- I can filter by actor, action, entity and date range.

---

## E8 System

### US-SYS-01 Credit bank transfers automatically

**As the** school, **I want** each SePay webhook matched to its top-up and credited once, **so that** parents never wait for a human.

`M` · Sprint 2 · FR-TOP-03, FR-TOP-04, FR-TOP-06, BR-06, BR-08, NFR-REL-03 · UC-23 · API `/webhooks/sepay`

- Webhooks without the right API key are refused; they are rate-limited to 60 per minute.
- A SePay transaction id is processed at most once, however many times it is delivered.
- A matching code credits the wallet and marks the top-up paid, even if it had expired.
- No or unknown code → an unmatched payment for the accountant.

### US-SYS-02 Expire stale items

**As the** school, **I want** old pending top-ups and requests to expire, **so that** lists stay clean.

`S` · Sprint 2 · FR-TOP-09, FR-REQ-04, BR-08, BR-09 · UC-24 · scheduler

- Pending top-ups expire after 30 minutes; pending requests after 7 days.

### US-SYS-03 Keep the ledger trustworthy

**As an** accountant, **I want** every balance to be provably the sum of its ledger, **so that** the money can be audited.

`M` · Sprint 1–3 · FR-WAL-02, FR-WAL-03, FR-WAL-04, FR-WAL-05, NFR-REL-01 · [ADR 0002](adr/0002-ledger-with-row-locking.md), [ADR 0006](adr/0006-double-entry-ledger.md)

- Every change is an append-only entry with type, signed amount, resulting balance, source, actor and time.
- Money moves only through `WalletService`: lock the wallet row → write the entry → update the balance, in one transaction.
- A balance never goes below 0, even with 20 parallel charges.
- A nightly job checks every balance against its ledger and reports mismatches.

---

## Traceability

Every functional requirement in SRS v1.1 §4 and the story that covers it.

| Area | Requirement → story                                                                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AUTH | 01 → US-AUTH-01 · 02 → US-AUTH-02, US-AUTH-06 · 03 → US-AUTH-03 · 04 → US-AUTH-01 · 05 → US-AUTH-04 · 06 → US-AUTH-05                                  |
| FAM  | 01 → US-ADM-04, US-AUTH-02 · 03 → US-ADM-04 · 04 → US-PAR-01, US-PAR-02 · 05 → US-ADM-04                                                               |
| WAL  | 01 → US-ADM-01 · 02 → US-SYS-03, US-PAR-02 · 03 → US-SYS-03, US-POS-04 · 04 → US-SYS-03, US-ACC-05 · 05 → US-SYS-03                                    |
| TOP  | 01, 02, 05 → US-PAR-03 · 03, 04 → US-SYS-01 · 06 → US-SYS-01, US-ACC-02 · 07 → US-ACC-02 · 08 → US-ACC-01 · 09 → US-PAR-03, US-SYS-02 · 10 → US-PAR-04 |
| POS  | 01, 02 → US-POS-01 · 03, 04 → US-POS-02 · 05 → US-POS-03 · 06 → US-POS-04 · 07 → US-POS-05, US-MGR-03 · 08 → US-POS-05 · 09 → US-POS-06                |
| MENU | 01, 02 → US-MGR-01 · 03 → US-MGR-02                                                                                                                    |
| KIO  | 01, 06 → US-KIO-01 · 02 → US-KIO-02 · 03 → US-KIO-03 · 04 → US-KIO-04 · 05 → US-KIO-05                                                                 |
| REQ  | 01 → US-KIO-03 · 02, 03 → US-PAR-05 · 04 → US-SYS-02                                                                                                   |
| CTL  | 01, 03 → US-PAR-06 · 02 → US-PAR-07 · 04 → US-PAR-08                                                                                                   |
| NOT  | 01 → US-PAR-09 · 02 → US-PAR-07 · 03 → US-PAR-09, US-PAR-08 · 04 → US-PAR-10                                                                           |
| ADM  | 01 → US-ADM-01 · 02 → US-ADM-02 · 03 → US-ADM-03 · 04 → US-ADM-05, US-MGR-04 · 05 → US-ADM-06 · 06 → US-ADM-07                                         |
| RPT  | 01 → US-MGR-05 · 02, 03, 04, 05 → US-ACC-06                                                                                                            |
| RFD  | 01 → US-ACC-04                                                                                                                                         |
| AUD  | 01, 02 → US-ADM-08                                                                                                                                     |
