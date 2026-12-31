# User stories

The requirements of [SRS v1.7](srs/schoolcoin-srs-v1.7.md) rewritten as user stories, one epic per
actor. Each story names the requirements it covers (FR, BR, UC), its priority (**M** must, **S**
should, **C** could), its sprint from the [backlog](backlog.md) and where it shows up.

The SRS stays the source of truth: when a requirement changes, change the SRS first, then the
story. The [traceability table](#traceability) at the end checks that every FR has a story.

**Roles:** parent, student (no account: card + PIN), cashier, cafeteria manager, accountant,
council admin, plus two system actors (SePay, scheduler). What each role may do is the permission
matrix (SRS §4.12, `PERMISSIONS` in `packages/types`).

**Units:** 1 credit = 1,000 VND, always whole credits (BR-01). "Today" is the Asia/Ho_Chi_Minh day (BR-03).

## Acceptance criteria

A story is done when every one of its criteria passes.

- **Ids are permanent.** `US-POS-03-AC2` is criterion 2 of story US-POS-03. Add new ones at the
  end. Never renumber or reuse an id; when a criterion goes away, leave its line as "removed".
- **Form:** Given a state, when something happens, then a result anyone can observe. One behaviour
  per criterion, with exact numbers and units.
- **Before writing,** go through five cases: it works, the values at and next to each limit, the
  refusals, the wrong role or owner, and the same thing sent twice or at the same moment. For
  money, also say what must not happen ("nothing is charged").
- **Where the rule comes from:** the SRS. If a criterion needs a number the SRS does not have, or
  the two disagree, settle it in the SRS first.
- **Tests carry the id** at the end of their name: `it('refuses a void after midnight (US-POS-05-AC5)')`.
  Add it only when the test checks the result in the criterion, not just the same screen.
- **No test?** Say why on the criterion's own line: end it with `_(No test: reason.)_`, or in a table
  put the manual check in the "Check" column. CI fails on a criterion with neither.
- **Which requirement?** When the story names more than one, end the criterion with the ones it checks:
  `[FR-TOP-01, BR-07]`. They may be ones the story does not name. Without a list, a story's only requirement counts.
- **Which use case?** The line under each story names its use cases after the requirements: `UC-04`, or
  `UC-04 (5a)` when it covers only that flow. If none fits, write `no UC (reason)`.
  At least one criterion must check a requirement that SRS 3.1 lists for that use case.
- **Issues and pull requests** name the ids they deliver.

The tests in `e2e/` run on the in-browser mock API. They prove the screens, not the real API: a
rule the server owns needs a test in `apps/api`.

**Which test checks which criterion, and which criteria check a requirement:** see
[traceability](traceability.md). `pnpm trace:ac` writes that page from the test names and the lists above;
run it after changing a criterion or a test name. CI fails when the page is out of date, a test names an
id that is not here, a criterion names no requirement or one that is not in the SRS, no criterion
checks a requirement, a story names neither a use case nor a reason, a use case has no story, or its stories do not check
every requirement that SRS 3.1 lists for it. To go from a use case to its stories, see [Use case → stories](traceability.md#use-case--stories).

## Contents

- [E1 Accounts and sign-in](#e1-accounts-and-sign-in) (all users)
- [E2 Parent](#e2-parent) (Parent PWA)
- [E3 Student at the kiosk](#e3-student-at-the-kiosk) (Kiosk)
- [E4 Cashier](#e4-cashier) (POS)
- [E5 Cafeteria manager](#e5-cafeteria-manager) (Admin, POS)
- [E6 Accountant](#e6-accountant) (Admin)
- [E7 Council admin](#e7-council-admin) (Admin)
- [E8 System](#e8-system) (SePay webhook, scheduler, ledger)
- [Shared rules and quality](#shared-rules-and-quality)
- [Traceability](#traceability)

---

## E1 Accounts and sign-in

### US-AUTH-01 Sign in

**As a** parent or staff member, **I want** to sign in with my email (cashiers: username) and
password, **so that** only I can use my account.

`M` · Sprint 1 · FR-AUTH-01, FR-AUTH-04 · UC-02 · all apps, `/login`

- **US-AUTH-01-AC1** Given an active account, when I sign in with my email (cashiers: username) and the right password, then I get a session with my role. [FR-AUTH-01]
- **US-AUTH-01-AC2** Given a wrong password, when I sign in, then I get one generic error and no session. [FR-AUTH-01]
- **US-AUTH-01-AC3** Given an email or username that does not exist, when I sign in, then the answer is identical to the one for a wrong password. [FR-AUTH-01]
- **US-AUTH-01-AC4** Given my role lacks a permission, when I call one of its endpoints, then I get `403` and nothing changes; without a token I get `401`. [FR-AUTH-04, NFR-SEC-04]
- **US-AUTH-01-AC5** Given my role, when I open the admin app, then the menu lists only the sections my role may use, and the address of any other section shows no data or form. [FR-AUTH-04]
- **US-AUTH-01-AC6** Given an account whose role does not belong to the app (admin at the POS, parent in the admin app), when I sign in there, then I am refused and stay on `/login`. [FR-AUTH-04]
- **US-AUTH-01-AC7** Given I am signed out, when I open a page that needs an account, then I am sent to `/login`. [FR-AUTH-04]

### US-AUTH-02 Set my password the first time

**As a** parent whose account the school created, **I want** to set my password from the emailed
link, **so that** I can sign in without ever registering myself.

`M` · Sprint 1 · FR-AUTH-02, FR-FAM-01 · UC-02, UC-20 · Parent `/reset-password`

- **US-AUTH-02-AC1** Given the council admin creates my account, when it is saved, then I receive one email with a setup link that expires 12 hours after it was issued. [FR-FAM-01, FR-AUTH-02]
- **US-AUTH-02-AC2** Given an unused link that is less than 12 hours old, when I choose a password of at least 8 characters, then I can sign in with it. [FR-AUTH-02, FR-FAM-01, NFR-SEC-02]
- **US-AUTH-02-AC3** Given a link that is expired, already used or unknown, when I submit a password, then I am told the link is no longer valid and no password changes. [FR-FAM-01]
- **US-AUTH-02-AC4** Given I have no account, when I open the parent app, then there is no sign-up screen and no field for an invite or linking code. [FR-AUTH-02, FR-FAM-01]

### US-AUTH-03 Reset a forgotten password

**As a** parent or staff member, **I want** to reset my password by email, **so that** I am not locked out for good.

`S` · Sprint 1 · FR-AUTH-03 · UC-02 · Parent, Admin `/forgot-password` → `/reset-password`

- **US-AUTH-03-AC1** Given any email address, when I ask for a reset, then the same confirmation appears whether or not the account exists, and only an existing active account gets an email.
- **US-AUTH-03-AC2** Given an active account, when the reset email is sent, then its link expires 30 minutes later.
- **US-AUTH-03-AC3** Given an unused link that is less than 30 minutes old, when I set a new password, then the new one works, the old one does not, and all my other reset links and sessions stop working.
- **US-AUTH-03-AC4** Given a link that is expired, already used or unknown, when I submit a password, then it is refused and no password changes.

### US-AUTH-04 Stay signed in for the right time

**As a** user, **I want** my session to last as long as my job needs and no longer, **so that** a
shared device does not stay open to strangers.

`S` · Sprint 1 · FR-AUTH-05 · UC-02 · all apps

- **US-AUTH-04-AC1** Given I sign in and then do nothing, when 30 minutes (council admin, accountant, cafeteria manager), 12 hours (cashier) or 30 days (parent) have passed, then my session has expired.
- **US-AUTH-04-AC2** Given an expired session, when the app tries to renew it, then it gets `401` and no new session is created.
- **US-AUTH-04-AC3** Given an active session, when the app renews it, then I get a new 15-minute access token and a new refresh token, and the old refresh token never works again, even if two renewals race.
- **US-AUTH-04-AC4** Given I am signed in on two devices or in two apps, when I sign out of one, then only that session ends.

### US-AUTH-05 Lock an account under attack

**As the** school, **I want** repeated wrong passwords to lock an account, **so that** passwords cannot be guessed.

`C` · Sprint 1 · FR-AUTH-06, NFR-SEC-07 · UC-02 · all apps

- **US-AUTH-05-AC1** Given 4 failed sign-ins in a row, when the 5th also fails, then the account locks for 15 minutes. [FR-AUTH-06]
- **US-AUTH-05-AC2** Given a locked account, when I use the right password, then I am refused and told when the lock ends. [FR-AUTH-06]
- **US-AUTH-05-AC3** Given the 15 minutes have passed, when I use the right password, then I am signed in and the failure count is back to 0. [FR-AUTH-06]

### US-AUTH-06 Update my profile

**As a** parent, **I want** to change my name, phone and password, **so that** the school can reach me.

`M` · Sprint 1 · FR-AUTH-02 · UC-02 · Parent `/account`

- **US-AUTH-06-AC1** Given I am signed in, when I save a new name or phone, then the change is kept; my role, email and account id cannot be changed this way.
- **US-AUTH-06-AC2** Given the right current password and a different new one of at least 8 characters, when I change it, then only the new password works. [FR-AUTH-02, NFR-SEC-02]
- **US-AUTH-06-AC3** Given a wrong current password, or a new one that is too short or the same as the current one, when I submit, then it is refused and my password does not change. [FR-AUTH-02, NFR-SEC-02]

---

## E2 Parent

### US-PAR-01 See my children's balances

**As a** parent, **I want** to see each of my children with their balance, **so that** I know who needs credits.

`M` · Sprint 2 · FR-FAM-04 · UC-03 · Parent `/`

- **US-PAR-01-AC1** Given I am linked to two students, when I open the app, then I see exactly those two, each with name, class, balance, today's spending and card status.
- **US-PAR-01-AC2** Given I am linked to nobody, when I open the app, then the list is empty and no error is shown.
- **US-PAR-01-AC3** Given a student who is not linked to me, when I request their details or transactions, then I get `403` and no data. [FR-FAM-04, NFR-PRV-02]

### US-PAR-02 See what my child bought

**As a** parent, **I want** a child's balance, today's spending and transactions grouped by day,
**so that** I know how the money is spent.

`M` · Sprint 2 · FR-FAM-04, FR-WAL-02, BR-03, BR-04 · UC-03 · Parent `/children/[studentId]`

- **US-PAR-02-AC1** Given a linked child, when I open their page, then I see the balance, today's spending, what is left of the daily limit and the card status, and the other linked parent sees the same values. [FR-FAM-04, FR-CTL-03]
- **US-PAR-02-AC2** Given purchases of 30 and 10 credits today and the 10 was voided, when I look at today's spending, then it is 30 (BR-04). [BR-04]
- **US-PAR-02-AC3** Given a purchase, when I open the transactions, then it shows type, signed amount, resulting balance, time, and each item with its name, quantity and price at the time of sale. [FR-FAM-04, FR-WAL-02, BR-13]
- **US-PAR-02-AC4** Given a date range or a type, when I filter, then only matching transactions are listed, and a day runs from 00:00 to 24:00 Vietnam time. [FR-FAM-04, BR-03]
- **US-PAR-02-AC5** Given transactions on several days, when I open the page, then they are grouped by day, newest first. [FR-FAM-04]

### US-PAR-03 Top up by bank transfer

**As a** parent, **I want** to top up my child's wallet by scanning a VietQR code, **so that** I
don't have to send cash to school.

`M` · Sprint 2 · FR-TOP-01, FR-TOP-02, FR-TOP-05, FR-TOP-09, BR-06, BR-07, BR-08, FR-TOP-11, FR-NOT-03 · UC-04 · Parent `/topup`, `/topup/[id]`

- **US-PAR-03-AC1** Given a linked child, when I start a top-up for the minimum or the maximum amount (default 10 and 2,000 credits), then a pending top-up is created that expires after the configured time (default 30 minutes). [FR-TOP-01, FR-TOP-09, BR-07, BR-08]
- **US-PAR-03-AC2** Given an amount 1 credit below the minimum or above the maximum, when I submit it, then it is refused with the allowed range. [FR-TOP-01, BR-07]
- **US-PAR-03-AC3** Given a student who is not linked to me, when I start a top-up for them, then I get `403`. [FR-TOP-01, FR-FAM-04]
- **US-PAR-03-AC4** Given a pending top-up, when its screen opens, then I see the QR, bank, account number, holder, the amount in VND (credits × 1,000), a unique payment code (`SC` + 8 digits) as transfer content, and a countdown. [FR-TOP-02, BR-01]
- **US-PAR-03-AC5** Given its screen is open, when the webhook for my transfer reaches the API, then the screen changes to success with the credits added, without a reload. [FR-TOP-05]
- **US-PAR-03-AC6** Given my transfer was credited, when it is done, then I receive an email receipt with the number of credits. [FR-NOT-03]
- **US-PAR-03-AC7** Given I left the page before paying, when I open the pending top-up again, then the same QR and payment code are shown. [FR-TOP-02]
- **US-PAR-03-AC8** Given the top-up has expired, when its transfer arrives, then the wallet is credited and the top-up becomes paid (BR-08). [FR-TOP-09, BR-08]
- **US-PAR-03-AC9** Given a pending top-up, when I cancel it, then it becomes cancelled, it cannot be cancelled again, and a later transfer with its code is left for the accountant without crediting the wallet. [FR-TOP-11, FR-TOP-06]

### US-PAR-04 See my recent top-ups

**As a** parent, **I want** a list of my top-ups with their status, **so that** I can check a payment went through.

`S` · Sprint 2 · FR-TOP-10 · UC-04 (3a) · Parent `/topups`

- **US-PAR-04-AC1** Given I have top-ups, when I open the list, then they are newest first, each with its amount and status: pending, paid, expired or cancelled.
- **US-PAR-04-AC2** Given another family's child, when I open the list, then their top-ups are not in it. [FR-TOP-10, FR-FAM-04]
- **US-PAR-04-AC3** Given a paid top-up, when I choose to top up again from the list, then the top-up screen opens with the same child and amount already chosen, and no top-up is created until I confirm.
- **US-PAR-04-AC4** Given a paid top-up whose amount is outside the range allowed now, when I top up again, then the amount and the allowed range are shown and I cannot confirm until I choose an amount inside it. [FR-TOP-10, BR-07]
- **US-PAR-04-AC5** Given a top-up that is pending, expired or cancelled, when I open the list, then it cannot be repeated: a pending one is resumed, and a late transfer for an expired one is still credited (BR-08), so repeating it could make me pay twice. [FR-TOP-10, BR-08]

### US-PAR-05 Answer my child's credit request

**As a** parent, **I want** to approve or decline my child's request for credits, **so that** I
stay in control of what they get.

`M` · Sprint 2 · FR-REQ-02, FR-REQ-03, FR-FAM-04 · UC-06 · Parent `/requests`

- **US-PAR-05-AC1** Given a pending request, when I open it, then I see the amount, my child's note and the current balance. [FR-REQ-02]
- **US-PAR-05-AC2** Given a pending request, when I approve it, with the requested amount or another one, then it becomes approved and a pending top-up for the amount I chose starts. [FR-REQ-02]
- **US-PAR-05-AC3** Given I approved a request, when its top-up is paid, then the request becomes paid. [FR-REQ-02]
- **US-PAR-05-AC4** Given I approve with an amount outside the allowed range, when I submit, then it is refused, no top-up starts and the request stays pending for both parents. [FR-REQ-02, BR-07]
- **US-PAR-05-AC5** Given a pending request, when I decline it, with or without a reason, then it becomes declined and stores my name and the reason. [FR-REQ-02]
- **US-PAR-05-AC6** Given the other parent already answered, or the request expired, when I approve or decline, then I am told it is closed and nothing changes. [FR-REQ-03, FR-REQ-04]
- **US-PAR-05-AC7** Given a child who is not linked to me, when I list or answer requests, then I do not see theirs and answering gets `403`. [FR-FAM-04]

### US-PAR-06 Set a daily spending limit

**As a** parent, **I want** to cap how much my child can spend per day, **so that** a full wallet isn't spent in one day.

`M` · Sprint 2 · FR-CTL-01, FR-CTL-03 · UC-05 · Parent `/children/[studentId]`

- **US-PAR-06-AC1** Given a linked child, when I set a limit, then whole numbers from 1 to 1,000 are saved, and 0, 1,001 and decimals are refused. [FR-CTL-01, BR-01]
- **US-PAR-06-AC2** Given a limit is set, when I remove it, then spending is limited by the balance only. [FR-CTL-01]
- **US-PAR-06-AC3** Given both parents change different settings at the same moment, when both saves finish, then both changes are kept and both parents see them. [FR-CTL-03]
- **US-PAR-06-AC4** Given a charge that has not been committed yet, when a new limit is saved first, then the charge is checked against the new limit. [FR-CTL-03]
- **US-PAR-06-AC5** Given a child who is not linked to me, when I change their settings, then I get `403` and nothing changes. [FR-CTL-01, FR-FAM-04]

### US-PAR-07 Get warned when the balance is low

**As a** parent, **I want** an alert when my child's balance drops below a threshold I choose, **so that** I top up in time.

`M` · Sprint 2 · FR-CTL-02, FR-NOT-02 · UC-05, UC-08 · Parent `/children/[studentId]`

- **US-PAR-07-AC1** Given a linked child, when I set or remove the threshold, then both linked parents see the new value. [FR-CTL-02, FR-CTL-03]
- **US-PAR-07-AC2** Given a threshold of 30, when a purchase takes the balance from 30 or more to below 30, then each linked parent gets one alert; a balance of exactly 30 sends none. [FR-NOT-02]
- **US-PAR-07-AC3** Given the balance is already below the threshold, when another purchase is made, then no second alert is sent. [FR-NOT-02]
- **US-PAR-07-AC4** Given the balance returned to the threshold or above, when it drops below again, then a new alert is sent. [FR-NOT-02]

### US-PAR-08 Lock a lost card

**As a** parent, **I want** to lock my child's card at once, **so that** nobody else can spend the balance.

`M` · Sprint 2 · FR-CTL-04, FR-NOT-03, FR-FAM-04 · UC-07 · Parent `/children/[studentId]`

- **US-PAR-08-AC1** Given an active card, when I lock it, then the POS and the kiosk refuse it at once, including a charge already in progress, and the balance is unchanged. [FR-CTL-04, FR-POS-06]
- **US-PAR-08-AC2** Given two linked parents, when both lock the card at the same moment, then it is locked once and each parent gets one notification. [FR-CTL-04, FR-NOT-03]
- **US-PAR-08-AC3** Given a locked card, when I look at it, then I am told to contact the office, and I cannot unlock or replace it: only a council admin issues a new card. [FR-CTL-04]
- **US-PAR-08-AC4** Given the child has no active card, when I lock it, then nothing changes and no error is shown. [FR-CTL-04]
- **US-PAR-08-AC5** Given a child who is not linked to me, when I lock their card, then I get `403`. [FR-FAM-04]

### US-PAR-09 Read my notifications

**As a** parent, **I want** one list of everything that happened, with an unread count, **so that** I don't miss anything.

`M` · Sprint 2 · FR-NOT-01, FR-NOT-03 · UC-04, UC-07, UC-08, UC-11, UC-26 · Parent `/notifications`

- **US-PAR-09-AC1** Given a top-up is paid, the balance gets low, my child sends a request or the card is locked, when it happens, then each linked parent gets one notification in the app and one email. [FR-NOT-03]
- **US-PAR-09-AC2** Given I have notifications, when I open the list, then they are newest first with the number of unread ones. [FR-NOT-01]
- **US-PAR-09-AC3** Given unread notifications, when I mark one or all as read, then the unread count drops accordingly. [FR-NOT-01]
- **US-PAR-09-AC4** Given another parent's notification, when I try to mark it as read, then I get `404` and it stays unread. [FR-NOT-01]
- **US-PAR-09-AC5** Given an email cannot be sent, when one of these events happens, then the event still counts, the notification is in the app and the other parent still gets their email. [FR-NOT-03]

### US-PAR-10 Choose which emails I get

**As a** parent, **I want** to turn off email for some notification types, **so that** my inbox stays quiet.

`C` · Sprint 3 · FR-NOT-04 · UC-26 · Parent `/account`

- **US-PAR-10-AC1** Given I turned email off for one type, when that event happens, then I get no email for it but still the notification in the app; the other parent still gets theirs.
- **US-PAR-10-AC2** Given the four types, when I switch one, then only that one changes and the choice is kept after a reload.

---

## E3 Student at the kiosk

### US-KIO-01 Sign in with my card

**As a** student, **I want** to scan my card and enter my PIN at the kiosk, **so that** I can see my own wallet.

`M` · Sprint 2 · FR-KIO-01, FR-KIO-06, BR-11 · UC-10 · Kiosk

- **US-KIO-01-AC1** Given a registered kiosk and an active card, when I scan it and enter the right PIN, then I see my own wallet. [FR-KIO-01]
- **US-KIO-01-AC2** Given a locked, replaced or unknown card, when I scan it, then I am told the card is not valid and to see the office. [FR-KIO-01, FR-CTL-04]
- **US-KIO-01-AC3** Given a wrong PIN, when I enter it, then I see how many tries are left and no wallet data. [FR-KIO-01, BR-11]
- **US-KIO-01-AC4** Given 4 wrong PINs counted together with the POS, when the 5th is wrong, then the PIN is locked for 15 minutes at both, even for the right PIN, and works again afterwards (BR-11). [BR-11]
- **US-KIO-01-AC5** Given a missing, unknown or revoked device key, when a kiosk endpoint is called, then it answers `401` and no student data. [FR-KIO-06]

### US-KIO-02 Check my balance

**As a** student, **I want** to see my balance, today's spending against my limit and my last 10
transactions, **so that** I know what I can still buy.

`M` · Sprint 2 · FR-KIO-02 · UC-10 · Kiosk

- **US-KIO-02-AC1** Given I am signed in, when the home screen opens, then I see my balance, today's spending and, if one is set, my daily limit.
- **US-KIO-02-AC2** Given more than 10 transactions, when the home screen opens, then only the last 10 are shown, newest first. [FR-KIO-02, NFR-PRV-03]

### US-KIO-03 Ask my parent for credits

**As a** student, **I want** to send my parents a request for credits, **so that** I don't run out at lunch.

`M` · Sprint 2 · FR-KIO-03, FR-REQ-01, BR-09 · UC-11 · Kiosk

- **US-KIO-03-AC1** Given a linked parent, when I pick 20, 50, 100 or 200 credits, with or without a note, and send, then a pending request is created and the kiosk confirms it. [FR-KIO-03]
- **US-KIO-03-AC2** Given a note longer than 100 characters, when I send, then it is refused and no request is created. [FR-KIO-03]
- **US-KIO-03-AC3** Given two linked parents, when I send a request, then each of them is notified in the app and by email. [FR-REQ-01, FR-NOT-03]
- **US-KIO-03-AC4** Given 3 requests already sent today, when I try a 4th, then it is refused with the daily maximum; the next day (Vietnam time) I can send again (BR-09). [BR-09]
- **US-KIO-03-AC5** Given 3 requests already sent today, when I open the request screen, then the send button is disabled and the reason is shown. [BR-09]
- **US-KIO-03-AC6** Given no linked parent, when I send, then it is refused and I am told to see the office. [FR-KIO-03]
- **US-KIO-03-AC7** Given any other amount, when it is sent to the API, then it is refused and no request is created. [FR-KIO-03]

### US-KIO-04 See what happened to my requests

**As a** student, **I want** to see my requests from the last 7 days and their status, **so that** I know whether credits are coming.

`S` · Sprint 2 · FR-KIO-04 · UC-06 · Kiosk

- **US-KIO-04-AC1** Given requests from the last 7 days, when the home screen opens, then each is listed with its status, a declined one with the parent's reason, and older ones are not listed.

### US-KIO-05 Be signed out automatically

**As a** student, **I want** the kiosk to sign me out when I walk away, **so that** the next student can't see my wallet.

`M` · Sprint 2 · FR-KIO-05 · UC-10 · Kiosk

- **US-KIO-05-AC1** Given I am signed in, when there is no input for 30 seconds, then the kiosk returns to the scan screen and my data is gone from it. [FR-KIO-05, NFR-PRV-03]
- **US-KIO-05-AC2** Given I am signed in, when I tap "Done", then I am signed out at once and the session token no longer works.
- **US-KIO-05-AC3** Given a session with no activity for 2 minutes, when its token is used, then it is refused.

---

## E4 Cashier

### US-POS-01 Build an order

**As a** cashier, **I want** to tap items from the menu into a cart, **so that** I can ring up an order fast.

`M` · Sprint 1 · FR-POS-01, FR-POS-02 · UC-08 · POS `/`

- **US-POS-01-AC1** Given the menu, when I open the POS, then items are grouped by category with prices in credits, and I can filter by category. [FR-POS-01]
- **US-POS-01-AC2** Given an item that is sold out today, unavailable or archived, or whose category is archived, when I open the menu, then it is not listed, and an order containing it is refused. [FR-POS-01, FR-MENU-01, FR-MENU-03]
- **US-POS-01-AC3** Given a cart, when I add, remove or change quantities, then the total always equals the sum of price × quantity. [FR-POS-02]

### US-POS-02 Identify the student

**As a** cashier, **I want** to scan the student's card and see their photo, name, class, balance
and what they can still spend today, **so that** I know the card belongs to the student in front of me.

`M` · Sprint 1 · FR-POS-03, FR-POS-04, FR-POS-06 · UC-08 · POS `/`

- **US-POS-02-AC1** Given any focus on the sell screen, when a USB scanner types a card code and Enter, then the student is shown. [FR-POS-03, FR-POS-09]
- **US-POS-02-AC2** Given no USB scanner, when I scan the card with the webcam, then the student is shown the same way. [FR-POS-03]
- **US-POS-02-AC3** Given a valid card, when it is scanned, then I see photo, name, class, balance and what the student may still spend today, and no other personal data. [FR-POS-04, NFR-PRV-02]
- **US-POS-02-AC4** Given a locked, replaced or unknown card, or a deactivated student, when the card is scanned, then I see "Card not valid — please see the office" and cannot charge. [FR-POS-06]

### US-POS-03 Ask for the PIN on large orders

**As a** cashier, **I want** the POS to ask for the student's PIN above a threshold, **so that** a borrowed or stolen card can't buy much.

`M` · Sprint 1 · FR-POS-05, BR-05, BR-11 · UC-08 · POS PIN pad

- **US-POS-03-AC1** Given a threshold of 50, when an order totals exactly 50 credits, then it is charged without a PIN. [FR-POS-05, BR-05]
- **US-POS-03-AC2** Given an order above the threshold, when it is sent without a PIN, then the PIN is asked for and nothing is charged. [FR-POS-05]
- **US-POS-03-AC3** Given an order above the threshold, when the student enters the right PIN, then it is charged and recorded as PIN-verified. [FR-POS-05]
- **US-POS-03-AC4** Given a wrong PIN, when it is entered, then one try is counted, the tries left are shown and nothing is charged. [BR-11, FR-POS-06]
- **US-POS-03-AC5** Given 4 wrong PINs, when the 5th is wrong, then the PIN is locked for 15 minutes and even the right PIN is refused (BR-11). [BR-11]

### US-POS-04 Charge or decline with a clear reason

**As a** cashier, **I want** the charge to either succeed or be declined with a specific reason,
**so that** I can tell the student exactly what is wrong.

`M` · Sprint 1 · FR-POS-06, FR-WAL-03, BR-02, BR-04, BR-13, NFR-REL-02 · UC-08 · POS `/`

- **US-POS-04-AC1** Given an active card, enough balance and allowance, and the PIN when needed, when I charge, then exactly one order and one purchase entry exist, the balance drops by the total, and I see "Paid" with the new balance. [FR-POS-06, FR-WAL-02]
- **US-POS-04-AC2** Given a total above the balance, when I charge, then it is declined showing balance and total, and no order or ledger entry is written. [FR-POS-06, FR-WAL-03, BR-02]
- **US-POS-04-AC3** Given a total equal to the balance, when I charge, then it succeeds and the balance is 0. [FR-POS-06, BR-02]
- **US-POS-04-AC4** Given a total above what is left of the daily limit, when I charge, then it is declined showing what is left today; purchases voided today do not count (BR-04). [FR-POS-06, BR-04]
- **US-POS-04-AC5** Given a completed order, when the item is later renamed or repriced, then the order keeps its name and price at the time of sale (BR-13). [BR-13, FR-MENU-02]
- **US-POS-04-AC6** Given the same idempotency key sent several times, even at once, when the API handles them, then all return the same order and the student is charged once (NFR-REL-02). [NFR-REL-02]
- **US-POS-04-AC7** Given the connection fails after I tap "Charge", when I tap "Retry", then the POS sends the same idempotency key again. [NFR-REL-02]
- **US-POS-04-AC8** Given 20 charges at the same moment on one wallet, when all finish, then only those that fit the balance and the daily limit succeeded, and the balance equals the ledger sum. [FR-WAL-03, BR-02, FR-POS-06, NFR-REL-01]

### US-POS-05 See and void my orders today

**As a** cashier, **I want** to list my orders today and void one with a reason, **so that** I can fix a mistake.

`M` · Sprint 1 · FR-POS-07, FR-POS-08, BR-10 · UC-09 · POS `/orders`

- **US-POS-05-AC1** Given orders from several cashiers, when I open today's orders, then I see only mine. [FR-POS-08]
- **US-POS-05-AC2** Given my order from today, when I void it with a reason, then it is marked voided with who and why, and a reversal entry returns the full amount. [FR-POS-07, FR-WAL-04]
- **US-POS-05-AC3** Given another cashier's order, when I try to void it, then I get `403` and nothing changes. [FR-POS-07]
- **US-POS-05-AC4** Given a voided order, when anyone voids it again, then it is refused and the credits are returned only once. [FR-POS-07]
- **US-POS-05-AC5** Given an order from before 00:00 today (Vietnam time), when I void it, then it is refused and the balance does not change; the fix is an adjustment (US-ACC-05). [FR-POS-07, BR-10, BR-03]

### US-POS-06 Work without a mouse

**As a** cashier, **I want** to run the POS by keyboard and touch, with the scan field always focused, **so that** the queue keeps moving.

`S` · Sprint 2 · FR-POS-09 · UC-08 · POS

- **US-POS-06-AC1** Given the sell screen, when I scan a card without clicking anywhere first, then the code is captured.
- **US-POS-06-AC2** Given only a keyboard, or only a touch screen, when I ring up an order, then I can add items, scan, charge and start the next order.

---

## E5 Cafeteria manager

### US-MGR-01 Manage the menu

**As a** cafeteria manager, **I want** to create, edit and archive categories and items, **so that** the POS sells what the kitchen makes.

`M` · Sprint 1 · FR-MENU-01, FR-MENU-02, BR-13, FR-AUD-01 · UC-12 · Admin `/menu`

- **US-MGR-01-AC1** Given the menu page, when I add a category or an item with name, category, price, image and availability, then it is saved and listed. [FR-MENU-01]
- **US-MGR-01-AC2** Given a price of 0 or less, or not a whole number, when I save, then it is refused. [FR-MENU-01, BR-01]
- **US-MGR-01-AC3** Given a category or an item, when I archive it, then it leaves the POS menu and can no longer be ordered. [FR-MENU-01]
- **US-MGR-01-AC4** Given a new price, when it is saved, then new orders use it and past orders keep the old one (BR-13). [FR-MENU-02, BR-13]
- **US-MGR-01-AC5** Given a price change, when it is saved, then the audit log has who changed it, and the price before and after. [FR-AUD-01]
- **US-MGR-01-AC6** Given a category or an item, when I change the category's name, or the item's name, category, image or availability, then the menu page shows the new values and everything I did not change stays the same. [FR-MENU-01]

### US-MGR-02 Mark an item sold out

**As a** cafeteria manager, **I want** to mark an item sold out for the day in one tap, **so that** cashiers stop selling it.

`S` · Sprint 1 · FR-MENU-03 · UC-12 · Admin `/menu`, POS

- **US-MGR-02-AC1** Given an item on sale, when I mark it sold out, then it leaves the POS menu and orders containing it are refused for the rest of the day.
- **US-MGR-02-AC2** Given an item marked sold out, when the next day starts (Vietnam time), then it is on the POS menu again by itself.
- **US-MGR-02-AC3** Given I marked an item by mistake, when I clear the mark, then it is on sale again.

### US-MGR-03 Void any order today

**As a** cafeteria manager, **I want** to void any cashier's order on the same day, **so that** I can fix mistakes my cashiers can't.

`M` · Sprint 1 · FR-POS-07, FR-POS-08, BR-10 · UC-09 · Admin `/orders`, POS

- **US-MGR-03-AC1** Given any cashier's order from today, when I void it with a reason, then it is marked voided and the credits go back to the student. [FR-POS-07]
- **US-MGR-03-AC2** Given an order from before 00:00 today (Vietnam time), when I void it, then it is refused. [FR-POS-07, BR-10, BR-03]
- **US-MGR-03-AC3** Given no reason, when I try to void, then I cannot submit. [FR-POS-07]
- **US-MGR-03-AC4** Given orders from several cashiers, when I open today's orders, then I see all of them. [FR-POS-08]

### US-MGR-04 Manage cashier accounts

**As a** cafeteria manager, **I want** to create and deactivate cashier accounts, **so that** staff changes don't wait for the admin.

`M` · Sprint 1 · FR-ADM-04 · UC-13 · Admin `/staff`

- **US-MGR-04-AC1** Given a new cashier, when I enter name, username and a temporary password of at least 8 characters, then the cashier account is created. [FR-ADM-04, NFR-SEC-02]
- **US-MGR-04-AC2** Given any other role, when I try to create, edit or promote to it, then I get `403`. [FR-ADM-04, FR-AUTH-04]
- **US-MGR-04-AC3** Given the staff page, when I open it, then I see only cashiers.
- **US-MGR-04-AC4** Given a cashier account, when I deactivate it, then their open sessions end and they can no longer sign in.
- **US-MGR-04-AC5** Given a username already in use, when I save, then I am told it is taken and nothing is created.

### US-MGR-05 See sales

**As a** cafeteria manager, **I want** sales totals by day, item and category for a date range, **so that** I can plan the menu.

`M` · Sprint 3 · FR-RPT-01 · UC-17 · Admin `/reports`

- **US-MGR-05-AC1** Given a date range, when I open the sales report, then completed orders are totalled by day (Vietnam time), item and category, voided orders are left out, and days without sales show 0.
- **US-MGR-05-AC2** Given the same range, when I export CSV, then the file has the same daily totals as the screen.
- **US-MGR-05-AC3** Given an end date before the start date, when I ask for the report, then it is refused.

---

## E6 Accountant

### US-ACC-01 Record a cash top-up

**As an** accountant, **I want** to record cash a parent hands in, **so that** families without banking apps can top up.

`M` · Sprint 1 · FR-TOP-08, BR-07 · UC-14 · Admin `/money/cash`

- **US-ACC-01-AC1** Given a student, an amount and an optional note, when I record the cash, then the balance rises by that amount and a unique receipt number (`PT` + 8 digits) is shown and can be printed. [FR-TOP-08]
- **US-ACC-01-AC2** Given a recorded cash top-up, when I look at the ledger, then there is one cash top-up entry from the office to the student. [FR-TOP-08, FR-WAL-02]
- **US-ACC-01-AC3** Given an amount of 0, when I submit, then it is refused and nothing is recorded. [BR-07]
- **US-ACC-01-AC4** Given cash for 1, 3,000 or 100,000 credits, when I record it, then it is accepted although parents' own top-ups are limited to 10–2,000 (BR-07); 100,001 is refused. [BR-07]

### US-ACC-02 Resolve unmatched payments

**As an** accountant, **I want** to assign a transfer with no valid payment code to the right
student, or ignore it with a reason, **so that** no parent's money is lost.

`M` · Sprint 2–3 · FR-TOP-06, FR-TOP-07 · UC-15 · Admin `/money/unmatched`

- **US-ACC-02-AC1** Given transfers without a matching code, when I open the list, then I see only incoming unmatched ones with bank, time, amount in VND and transfer content. [FR-TOP-06]
- **US-ACC-02-AC2** Given an unmatched transfer, when I assign it to a student, then the wallet gets ⌊VND / 1,000⌋ credits and the transfer is marked resolved with my name and note. [FR-TOP-07, BR-06]
- **US-ACC-02-AC3** Given an unmatched transfer, when I ignore it with a reason, then it is marked ignored and no wallet changes; without a reason it is refused. [FR-TOP-07]
- **US-ACC-02-AC4** Given two accountants act on the same transfer at once, when both submit, then one succeeds, the other is told it is already resolved, and the wallet is credited once. [FR-TOP-07, NFR-REL-01]

### US-ACC-03 Review odd top-ups

**As an** accountant, **I want** top-ups whose amount differs from the request flagged for me, **so that** I can follow up with the parent.

`M` · Sprint 2 · BR-06 · UC-04 (5a) · Admin `/money/review`

- **US-ACC-03-AC1** Given a top-up for 20 credits, when 15,500 VND arrives, then the wallet gets 15 credits, the remaining 500 VND is recorded, and the top-up is listed for review with both amounts.
- **US-ACC-03-AC2** Given the exact amount arrives, when I open the list, then that top-up is not in it.
- **US-ACC-03-AC3** Given a top-up under review, when I mark it as checked, then it leaves the list.

### US-ACC-04 Record a refund

**As an** accountant, **I want** to record a refund of part or all of a balance, **so that** a
leaving student gets their money back.

`M` · Sprint 3 · FR-RFD-01, BR-14 · UC-16 · Admin `/money/refunds`

- **US-ACC-04-AC1** Given a balance, when I record a refund of part or all of it with a method (cash or bank transfer) and a note, then the wallet is debited by that amount and the refund is listed with my name. [FR-RFD-01]
- **US-ACC-04-AC2** Given an amount above the balance, when I submit, then it is refused showing the balance, and nothing is recorded. [FR-RFD-01, FR-WAL-03, BR-02]
- **US-ACC-04-AC3** Given an amount of 0 or another method, when I submit, then it is refused. [FR-RFD-01]

### US-ACC-05 Correct a past mistake

**As an** accountant, **I want** to post an adjustment with a reason, **so that** I can correct an error after the same-day void window.

`M` · Sprint 3 · FR-RFD-02, FR-WAL-04, BR-10, FR-WAL-03, BR-02 · UC-25 · Admin `/money/refunds`

- **US-ACC-05-AC1** Given a student, when I post a positive or negative amount with a reason, then a new adjustment entry changes the balance by that amount and is listed with my name. [FR-RFD-02, FR-WAL-04, BR-10]
- **US-ACC-05-AC2** Given a negative amount larger than the balance, when I submit, then it is refused and the balance does not change. [FR-WAL-03, BR-02]
- **US-ACC-05-AC3** Given an amount of 0, a fraction or no reason, when I submit, then it is refused. [FR-RFD-02, BR-01]

### US-ACC-06 Reconcile the money

**As an** accountant, **I want** top-up, outstanding-balance and reconciliation reports and a
dashboard, **so that** the books match the bank.

`M`/`S` · Sprint 3 · FR-RPT-02, FR-RPT-03, FR-RPT-04, FR-RPT-05 · UC-17 · Admin `/`, `/reports`

- **US-ACC-06-AC1** Given a date range, when I open the top-up report, then credited top-ups are totalled by method (SePay, cash) and by day (Vietnam time), and CSV export gives the same totals. [FR-RPT-02]
- **US-ACC-06-AC2** Given the outstanding balance report, when I open it, then the total equals the sum of all student balances. [FR-RPT-03]
- **US-ACC-06-AC3** Given a date range, when I open the reconciliation report, then I see VND received, credits issued and the remainder, and every unmatched and ignored payment, the ignored ones with their reason. [FR-RPT-04, BR-06]
- **US-ACC-06-AC4** Given the dashboard, when I open it, then I see today's sales without voided orders, today's top-ups, the number of unmatched payments and the outstanding balance. [FR-RPT-05]

---

## E7 Council admin

### US-ADM-01 Manage students

**As a** council admin, **I want** to create, edit, deactivate and CSV-import students, **so that** the roster matches the school.

`M` · Sprint 1 · FR-ADM-01, FR-WAL-01, BR-14 · UC-18 · Admin `/students`, `/students/[id]`

- **US-ADM-01-AC1** Given a student code, name and class, when I save, then the student exists with exactly one wallet at 0 credits. [FR-ADM-01, FR-WAL-01]
- **US-ADM-01-AC2** Given a student code already in use, when I save, then it is refused and no student is created. [FR-ADM-01]
- **US-ADM-01-AC3** Given a CSV with good and bad rows, when I import it, then every good row is created and every bad one is reported with its line number and the reason. [FR-ADM-01]
- **US-ADM-01-AC4** Given a balance above 0, when I deactivate the student, then it is refused showing the balance; with a balance of 0 it succeeds (BR-14). [FR-ADM-01, BR-14]
- **US-ADM-01-AC5** Given a student, when I edit the name, class or photo, then the change is saved. [FR-ADM-01]

### US-ADM-02 Issue and print cards

**As a** council admin, **I want** to issue, lock, replace and print cards, **so that** every student can pay.

`M` · Sprint 1 · FR-ADM-02, BR-12 · UC-07, UC-18 · Admin `/students/[id]`, `/cards`

- **US-ADM-02-AC1** Given a student, when I issue a card, then the system generates a random code and the card is active. [FR-ADM-02, NFR-SEC-05]
- **US-ADM-02-AC2** Given a student who already has a card, when I issue a new one, then every older card becomes replaced and only the new one is active (BR-12). [FR-ADM-02, BR-12]
- **US-ADM-02-AC3** Given a replaced card, when it is scanned, then it is refused, and the student's balance has not changed. [FR-ADM-02, FR-POS-06]
- **US-ADM-02-AC4** Given an active card, when I lock it, then it is locked and the linked parents are notified once, even if I lock it again. [FR-ADM-02, FR-NOT-03]
- **US-ADM-02-AC5** Given selected students, when I print, then each one with an active card gets a card with QR code, name, class and photo. [FR-ADM-02]

### US-ADM-03 Set a student's PIN

**As a** council admin, **I want** to set and reset a student's PIN, **so that** a student who forgets it can pay again.

`M` · Sprint 1 · FR-ADM-03 · UC-18 · Admin `/students/[id]`

- **US-ADM-03-AC1** Given a student, when I set or reset the PIN to 4 digits, then only its hash is stored, and the wrong-PIN count and any lock are cleared. [FR-ADM-03, NFR-SEC-02]
- **US-ADM-03-AC2** Given a PIN that is not exactly 4 digits, when I save, then it is refused.

### US-ADM-04 Create parent accounts and link families

**As a** council admin, **I want** to create parent accounts and link them to students, **so that** parents can start using the app.

`M` · Sprint 1 · FR-FAM-01, FR-FAM-03, FR-FAM-05 · UC-20 · Admin `/students/[id]`

- **US-ADM-04-AC1** Given a name, an email, a phone and at least one student, when I save, then the parent account exists, is linked to those students, and one email with a 12-hour setup link is sent. [FR-FAM-01]
- **US-ADM-04-AC2** Given an email already in use, when I save, then it is refused and no account is created. [FR-FAM-01]
- **US-ADM-04-AC3** Given a student with two linked parents, when I create or link a third, then it is refused (FR-FAM-03). [FR-FAM-03]
- **US-ADM-04-AC4** Given an existing parent account, when I link it to another student, then no new account is created; linking the same pair twice is refused. [FR-FAM-01]
- **US-ADM-04-AC5** Given a linked parent, when I unlink them, then the link is gone and their account stays. [FR-FAM-05]

### US-ADM-05 Manage staff users

**As a** council admin, **I want** to create staff users with one role each and deactivate them, **so that** each person has exactly the access they need.

`M` · Sprint 1 · FR-ADM-04 · UC-19 · Admin `/staff`

- **US-ADM-05-AC1** Given a new staff member, when I save name, one role, email (cashiers: username) and a temporary password, then the account is created with exactly that role.
- **US-ADM-05-AC2** Given a missing email or username, or one already in use, when I save, then it is refused and nothing is created.
- **US-ADM-05-AC3** Given a staff account, when I deactivate it, then their open sessions end and they can no longer sign in.
- **US-ADM-05-AC4** Given a staff account, when I set a new password, then only its hash is stored, their open sessions end and a sign-in lock is cleared. [FR-ADM-04, NFR-SEC-02]
- **US-ADM-05-AC5** Given a parent account, when I try to edit it as staff, then I get `403` and nothing changes.

### US-ADM-06 Change settings

**As a** council admin, **I want** to change the PIN threshold, top-up min/max, top-up expiry and the school's bank details, **so that** the system fits the school.

`S` · Sprint 2 · FR-ADM-05 · UC-21 · Admin `/settings`

- **US-ADM-06-AC1** Given a new PIN threshold, when I save it, then the next order uses it. [FR-ADM-05, BR-05]
- **US-ADM-06-AC2** Given new top-up limits or a new expiry, when I save them, then the next top-up uses them. [FR-ADM-05, BR-07, BR-08]
- **US-ADM-06-AC3** Given new school bank details, when I save them, then the next top-up screen and QR show them. _(No test: not built, the QR is a placeholder until a real payment provider replaces the mock, [ADR 0007](adr/0007-mock-payment-provider.md).)_
- **US-ADM-06-AC4** Given a minimum above the maximum, or a value out of range, when I save, then it is refused and nothing changes.
- **US-ADM-06-AC5** Given any change, when it is saved, then the audit log has who changed it, with all values before and after. [FR-ADM-05, FR-AUD-01]

### US-ADM-07 Register kiosk devices

**As a** council admin, **I want** to register and revoke kiosk devices, **so that** only school kiosks can sign students in.

`S` · Sprint 2 · FR-ADM-06 · UC-27 · Admin `/settings/kiosks`

- **US-ADM-07-AC1** Given a new kiosk, when I register it, then its key is shown once, and only a hash of it is stored; the key is not in the audit log.
- **US-ADM-07-AC2** Given a registered kiosk, when I revoke it, then it is refused from the next call and its open student sessions end.

### US-ADM-08 Search the audit log

**As a** council admin, **I want** a searchable record of every staff action on money, cards,
PINs, users, roles, prices and settings, **so that** I can answer "who did this?".

`M`/`S` · Sprint 3 · FR-AUD-01, FR-AUD-02 · UC-22 · Admin `/audit`

- **US-ADM-08-AC1** Given a staff action that changes money, cards, PINs, users, roles, menu prices or settings, when it succeeds, then one entry records who, what, when and from which IP. [FR-AUD-01]
- **US-ADM-08-AC2** Given such an action changes an existing value, when I open its entry, then I see it before and after; a PIN, password or device key is never shown. [FR-AUD-01, NFR-SEC-02]
- **US-ADM-08-AC3** Given entries, when I filter by actor, action, entity or date range (Vietnam time), then only matching ones are listed, newest first. [FR-AUD-02]
- **US-ADM-08-AC4** Given any other role, when they open the audit log, then they get `403`. [FR-AUD-02, FR-AUTH-04, NFR-SEC-04]

---

## E8 System

### US-SYS-01 Credit bank transfers automatically

**As the** school, **I want** each SePay webhook matched to its top-up and credited once, **so that** parents never wait for a human.

`M` · Sprint 2 · FR-TOP-03, FR-TOP-04, FR-TOP-06, BR-06, BR-08, NFR-REL-03 · UC-04, UC-23 · API `/webhooks/sepay`

- **US-SYS-01-AC1** Given a webhook without the right API key, when it arrives, then it gets `401` and nothing changes. [FR-TOP-03, NFR-SEC-03]
- **US-SYS-01-AC2** Given a transfer whose content has the code of a pending top-up, when its webhook arrives, then the wallet gets ⌊VND / 1,000⌋ credits, the top-up becomes paid, and the answer is `200 {"success": true}`. [FR-TOP-04, BR-06]
- **US-SYS-01-AC3** Given a SePay transaction already processed, when it is delivered again, even at the same moment, then the answer is still success and nothing changes (NFR-REL-03). [FR-TOP-03, NFR-REL-03]
- **US-SYS-01-AC4** Given two different transfers with the same code, when both arrive, then the first pays the top-up and the second becomes an unmatched payment. [FR-TOP-04, FR-TOP-06]
- **US-SYS-01-AC5** Given a transfer with no code, an unknown code or the code of a cancelled top-up, when it arrives, then it becomes an unmatched payment and no wallet changes. [FR-TOP-06]
- **US-SYS-01-AC6** Given an outgoing transfer, when it arrives, then it is stored, is not listed as unmatched and changes no wallet. [FR-TOP-03]

### US-SYS-02 Expire stale items

**As the** school, **I want** old pending top-ups and requests to expire, **so that** lists stay clean.

`S` · Sprint 2 · FR-TOP-09, FR-REQ-04, BR-08, BR-09 · UC-24 · scheduler

- **US-SYS-02-AC1** Given a pending top-up past its expiry time, when the scheduler runs, then it becomes expired and an open top-up screen is told. [FR-TOP-09, BR-08, FR-TOP-05]
- **US-SYS-02-AC2** Given a pending request, or an approved one whose top-up was never paid, that is older than 7 days, when the scheduler runs, then it becomes expired and can no longer be answered. [FR-REQ-04, BR-09]

### US-SYS-03 Keep the ledger trustworthy

**As an** accountant, **I want** every balance to be provably the sum of its ledger, **so that** the money can be audited.

`M` · Sprint 1–3 · FR-WAL-02, FR-WAL-03, FR-WAL-04, FR-WAL-05, NFR-REL-01, NFR-REL-02, NFR-REL-03 · no UC (a rule for every movement of credits) · [ADR 0002](adr/0002-ledger-with-row-locking.md), [ADR 0006](adr/0006-double-entry-ledger.md)

- **US-SYS-03-AC1** Given any movement of credits, when it is posted, then it is one transaction of two entries that cancel out, between the student and a school wallet, with type, resulting balance, source, actor and time. [FR-WAL-02, NFR-REL-01]
- **US-SYS-03-AC2** Given a balance, when anything other than a ledger entry tries to change it, then the database refuses (ADR 0006). [FR-WAL-02]
- **US-SYS-03-AC3** Given a ledger entry, when anyone edits or deletes it, then the database refuses. [FR-WAL-04, FR-WAL-02]
- **US-SYS-03-AC4** Given a movement that would take a student below 0, alone or among 20 at once, when it is posted, then it is refused and nothing is written. [FR-WAL-03, BR-02, NFR-REL-01]
- **US-SYS-03-AC5** Given one business event (an order, a top-up, a refund), when it is posted twice, then the second is refused and the balance changes once. [FR-WAL-02, NFR-REL-02, NFR-REL-03]
- **US-SYS-03-AC6** Given the nightly check, when a balance differs from its ledger sum, then the council admins are emailed which wallet; when everything matches, nothing is sent. [FR-WAL-05]

---

## Shared rules and quality

Criteria that belong to no single story. **Check** says how each one is verified: a test that
carries its id, a command, or a manual step to repeat before a milestone review.

### Business rules used everywhere

| ID        | Criterion                                                                                                                                  | Check |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| BR-01-AC1 | Given 25,999 VND, when it is converted, then it is 25 credits; 25 credits are 25,000 VND. Fractions of a credit are never stored.          | test  |
| BR-03-AC1 | Given 23:59:59 and 00:00:00 in Asia/Ho_Chi_Minh, when "today" is computed, then they are two different days, whatever the server timezone. | test  |

BR-02 and BR-04 to BR-14 are covered by the stories that name them.

### Performance

| ID              | Criterion                                                                                                                                                                | Check                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| NFR-PERF-01-AC1 | Given the seeded database and 20 cashiers looping lookup and charge, when 280 sales are done, then the 95th percentile of each step is under 1 second and no call fails. | `pnpm load:test`                                                                    |
| NFR-PERF-02-AC1 | Given an open top-up screen, when the webhook reaches the API, then the result is on the screen within 5 seconds.                                                        | manual: [demo script](demo-script.md) step 3, timed from the webhook in the API log |
| NFR-PERF-03-AC1 | Given the seeded database, when a matching webhook is sent, then the API answers in under 2 seconds.                                                                     | manual: response time in the API log                                                |
| NFR-PERF-04-AC1 | Given 100,000 orders in one term, when each report is opened for that term, then it loads in under 3 seconds.                                                            | manual: needs a data set of that size                                               |

### Reliability

| ID             | Criterion                                                                                                                                | Check                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| NFR-REL-01     | See US-SYS-03-AC4 and US-POS-04-AC8.                                                                                                     |                                                                       |
| NFR-REL-02     | See US-POS-04-AC6 and US-POS-04-AC7.                                                                                                     |                                                                       |
| NFR-REL-03     | See US-SYS-01-AC3.                                                                                                                       |                                                                       |
| NFR-REL-04-AC1 | Given a backup made by the script, when it is restored into an empty database, then the number of ledger entries and all balances match. | manual: [`backup-db.sh`](../infra/scripts/backup-db.sh), then restore |

### Security

| ID             | Criterion                                                                                                                                                                                   | Check                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| NFR-SEC-01-AC1 | Given the deployed system, when any app or the API is opened over `http://`, then it redirects to `https://` or is refused.                                                                 | manual, on the deployment |
| NFR-SEC-02-AC1 | Given a password or PIN, when it is stored, then only an Argon2id hash is stored.                                                                                                           | test                      |
| NFR-SEC-02-AC2 | Given any API response, log line or audit entry, when it is read, then it contains no PIN or password.                                                                                      | review                    |
| NFR-SEC-03     | See US-SYS-01-AC1.                                                                                                                                                                          |                           |
| NFR-SEC-04-AC1 | Given every endpoint that needs an account, when each role outside its column of the permission matrix calls it, then it gets `403`; a new endpoint missing from the matrix fails the test. | test                      |
| NFR-SEC-05-AC1 | Given a new card, when its code is generated, then it has at least 64 random bits and is not derived from the student code.                                                                 | test                      |
| NFR-SEC-06-AC1 | Given a body with a wrong type, when it is sent, then it gets `400`; unknown fields are dropped.                                                                                            | test                      |
| NFR-SEC-07-AC1 | Given a limit of N per minute, when call N+1 arrives from the same address within the minute, then it gets `429`; the next minute it works again.                                           | test                      |
| NFR-SEC-07-AC2 | Given the real routes, when they are called too often, then the limits are 10 sign-ins per minute per IP, 5 refused PIN entries per minute per kiosk and 60 webhooks per minute.            | test                      |
| NFR-SEC-07-AC3 | Given students queueing at one kiosk, when more than 5 of them enter the right PIN within a minute, then every one is signed in.                                                            | test                      |
| NFR-SEC-07-AC4 | Given 5 refused PIN entries at a kiosk within a minute, when the next PIN is entered there, then it gets `429` even if right, and another kiosk on the same address still works.            | test                      |

### Privacy

| ID             | Criterion                                                                                                                      | Check  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| NFR-PRV-01-AC1 | Given the student table and the CSV import, when their fields are listed, then there is no student email, phone or birth date. | review |
| NFR-PRV-02     | See US-PAR-01-AC3 and US-POS-02-AC3.                                                                                           |        |
| NFR-PRV-03     | See US-KIO-02-AC2 and US-KIO-05-AC1.                                                                                           |        |

### Usability

| ID             | Criterion                                                                                                                           | Check                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| NFR-USE-01-AC1 | Given any screen, when it is shown, then all text is Vietnamese, and wallet, top-up and order totals show credits and VND.          | review; `node scripts/lint-copy.mjs` finds broken text |
| NFR-USE-02-AC1 | Given 2 different items of up to the PIN threshold, when a cashier rings them up, then it takes the scan and at most 3 taps.        | manual                                                 |
| NFR-USE-03-AC1 | Given the POS and the kiosk, when their buttons are measured, then each is at least 48 × 48 px.                                     | test                                                   |
| NFR-USE-04-AC1 | Given the parent app at 360 px wide, when each screen is opened, then nothing scrolls sideways and text contrast is at least 4.5:1. | test                                                   |

### Maintainability and setup

| ID             | Criterion                                                                                                                                          | Check                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| NFR-MNT-01-AC1 | Given a pull request, when CI runs, then formatting, lint and strict type checks pass.                                                             | `pnpm exec prettier --check .`, `pnpm lint`, `pnpm typecheck` |
| NFR-MNT-02-AC1 | Given the wallet, POS and top-up code, when coverage is measured over the unit and API tests together, then at least 80% of its lines are covered. | `pnpm test:cov`                                               |
| NFR-MNT-03-AC1 | Given a changed API, when the client is regenerated, then there is no difference to the committed one.                                             | `pnpm api:generate`, then `git diff`                          |
| NFR-POR-01-AC1 | Given a fresh clone, when the [setup commands](../README.md#setup-in-5-commands) are run, then the API and all four apps open with the demo data.  | manual                                                        |

---

## Traceability

Every functional requirement in SRS v1.7 §4 and the story that covers it.

| Area | Requirement → story                                                                                                                                                     |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AUTH | 01 → US-AUTH-01 · 02 → US-AUTH-02, US-AUTH-06 · 03 → US-AUTH-03 · 04 → US-AUTH-01 · 05 → US-AUTH-04 · 06 → US-AUTH-05                                                   |
| FAM  | 01 → US-ADM-04, US-AUTH-02 · 03 → US-ADM-04 · 04 → US-PAR-01, US-PAR-02, US-PAR-05, US-PAR-08 · 05 → US-ADM-04                                                          |
| WAL  | 01 → US-ADM-01 · 02 → US-SYS-03, US-PAR-02 · 03 → US-SYS-03, US-POS-04, US-ACC-05 · 04 → US-SYS-03, US-ACC-05 · 05 → US-SYS-03                                          |
| TOP  | 01, 02, 05 → US-PAR-03 · 03, 04 → US-SYS-01 · 06 → US-SYS-01, US-ACC-02 · 07 → US-ACC-02 · 08 → US-ACC-01 · 09 → US-PAR-03, US-SYS-02 · 10 → US-PAR-04 · 11 → US-PAR-03 |
| POS  | 01, 02 → US-POS-01 · 03, 04 → US-POS-02 · 05 → US-POS-03 · 06 → US-POS-02, US-POS-04 · 07 → US-POS-05, US-MGR-03 · 08 → US-POS-05, US-MGR-03 · 09 → US-POS-06           |
| MENU | 01, 02 → US-MGR-01 · 03 → US-MGR-02                                                                                                                                     |
| KIO  | 01, 06 → US-KIO-01 · 02 → US-KIO-02 · 03 → US-KIO-03 · 04 → US-KIO-04 · 05 → US-KIO-05                                                                                  |
| REQ  | 01 → US-KIO-03 · 02, 03 → US-PAR-05 · 04 → US-SYS-02                                                                                                                    |
| CTL  | 01, 03 → US-PAR-06 · 02 → US-PAR-07 · 04 → US-PAR-08                                                                                                                    |
| NOT  | 01 → US-PAR-09 · 02 → US-PAR-07 · 03 → US-PAR-03, US-PAR-08, US-PAR-09 · 04 → US-PAR-10                                                                                 |
| ADM  | 01 → US-ADM-01 · 02 → US-ADM-02 · 03 → US-ADM-03 · 04 → US-ADM-05, US-MGR-04 · 05 → US-ADM-06 · 06 → US-ADM-07                                                          |
| RPT  | 01 → US-MGR-05 · 02, 03, 04, 05 → US-ACC-06                                                                                                                             |
| RFD  | 01 → US-ACC-04 · 02 → US-ACC-05                                                                                                                                         |
| AUD  | 01 → US-ADM-08, US-MGR-01 · 02 → US-ADM-08                                                                                                                              |
