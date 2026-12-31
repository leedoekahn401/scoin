# SchoolCoin — Software Requirements Specification and Technical Design

Dec 31, 2026

SchoolCoin is a prepaid credit system for one school: parents top up by VietQR bank transfer through SePay, students pay at the cafeteria with a student card, a kiosk lets students check their balance and ask for more, and the school council runs it all from an admin page. 1 credit = 1,000 VND.

|                                 |                                                                                                                                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Course                          | Software Engineering                                                                                                                                                                          |
| Version                         | 1.7 — draft for team review                                                                                                                                                                   |
| Team (6: 4 backend, 2 frontend) | Lê Đức Anh (202417097, BE-1) · Đỗ Huy Du (202417108, BE-2) · Trần Đức Nam (202417175, BE-3) · Đặng Xuân Bách (202417099, BE-4) · Lê Đình Vĩnh (202417221, FE-1) · Hoàng Anh (202417093, FE-2) |
| Stack                           | Next.js (4 front-end apps) · Express (API) · PostgreSQL · SePay                                                                                                                               |

**Part A** is the Software Requirements Specification for grading, structured after ISO/IEC/IEEE 29148. **Part B** is the technical appendix the team builds from: architecture, data model, API, SePay integration, task split and milestones.

# Part A — Software Requirements Specification

## 1. Introduction

### 1.1 Purpose

This SRS defines what SchoolCoin must do and the qualities it must have. SchoolCoin is a closed-loop school credit system: parents put money into a prepaid wallet for their child by bank transfer, students spend the credits at the school cafeteria by scanning a student card, students check their balance and ask their parents for more at a self-service kiosk, and the school council manages everything through an admin page.

### 1.2 Scope

SchoolCoin consists of four web applications and one backend service:

| App                           | Users                                        | Purpose                                                                                                           |
| ----------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| POS (cafeteria point of sale) | Cashiers, cafeteria manager                  | Ring up orders and charge them to a student's wallet by scanning the student card                                 |
| Parent app                    | Parents                                      | Top up a child's wallet by VietQR bank transfer (via SePay), track spending, set controls, answer credit requests |
| Kiosk                         | Students                                     | Check balance and recent purchases, ask a parent for more credits                                                 |
| Admin page                    | Council admin, accountant, cafeteria manager | Manage people, cards, menu, money, reports and audit                                                              |
| API (backend)                 | All apps, SePay                              | Business logic, wallet ledger, payment webhook, notifications                                                     |

**In scope:** everything in the table above, the SePay webhook, email notifications, and printable student cards. For the course, a mock payment provider simulates the bank transfers instead of SePay (C-02).

**Out of scope:** native mobile apps; card or e-wallet payments other than bank transfer; cafeteria stock and inventory; vendor settlement (the school runs the cafeteria itself, so all money stays with the school); paying out balances automatically (refunds are recorded in the system, but the cash or bank transfer happens outside it); student accounts or logins other than card plus PIN at the kiosk.

### 1.3 Definitions

| Term                  | Meaning                                                                                                                                                           |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credit                | The unit of value. **1 credit = 1,000 VND.** Balances and prices are whole credits.                                                                               |
| Wallet                | The credit balance of one student. Each student has exactly one wallet.                                                                                           |
| Ledger entry          | An append-only record of one change to a wallet (top-up, purchase, reversal, refund, adjustment). A wallet's balance always equals the sum of its ledger entries. |
| Top-up                | Adding credits to a wallet, by bank transfer (SePay) or by cash at the school office.                                                                             |
| Payment code          | A unique code such as SC48213907 that the system puts in the transfer content so it can match an incoming transfer to a top-up.                                   |
| Unmatched payment     | An incoming transfer the system could not match to a top-up (missing or wrong code). It waits for an accountant.                                                  |
| Daily limit           | The most credits a student may spend in one calendar day (Vietnam time), set by a parent.                                                                         |
| Low-balance threshold | The balance below which a parent wants an alert.                                                                                                                  |
| Credit request        | A student's request, made at the kiosk, for a parent to add credits.                                                                                              |
| Student card          | A physical card printed with a QR code or barcode that encodes the card code.                                                                                     |
| Card code             | A random, opaque string on the card, unrelated to the student ID so it cannot be guessed.                                                                         |
| PIN                   | A 4-digit number the student chooses; required at the kiosk and for POS orders above the PIN threshold.                                                           |
| SePay                 | A Vietnamese service that watches a bank account and calls a webhook on our server when a transfer arrives.                                                       |
| VietQR                | The national QR standard for bank transfers; any Vietnamese banking app can scan it.                                                                              |

### 1.4 References

- ISO/IEC/IEEE 29148:2018, Systems and software engineering — Life cycle processes — Requirements engineering
- [SePay developer documentation](https://developer.sepay.vn): webhooks, VietQR generation, Test mode
- Next.js and Express official documentation

## 2. Overall description

### 2.1 Product perspective

SchoolCoin is a new, self-contained system. The four front-end apps talk only to the SchoolCoin API over HTTPS. The API owns the PostgreSQL database and is the only component that changes money. Two external systems are involved: **SePay**, which notifies the API of incoming bank transfers, and an **SMTP email service**, which delivers notifications.

```mermaid
flowchart LR
  subgraph Clients
    POS[POS app - Next.js]
    PAR[Parent app - Next.js PWA]
    KIO[Kiosk app - Next.js]
    ADM[Admin page - Next.js]
  end
  API[SchoolCoin API - Express]
  DB[(PostgreSQL)]
  SEPAY[SePay]
  BANK[Parent's banking app]
  MAIL[SMTP email service]
  POS --> API
  PAR --> API
  KIO --> API
  ADM --> API
  API --> DB
  BANK -- bank transfer --> SEPAY
  SEPAY -- webhook --> API
  API --> MAIL
```

### 2.2 Users and actors

| Actor                | Description                                                                                                                       | How they sign in                    |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Parent               | Parent or guardian of one or more students. The school creates the account; a student can be linked to up to two parent accounts. | Email + password                    |
| Student              | Has no account. Interacts only by scanning their card (POS, kiosk) and entering their PIN.                                        | Card + PIN (kiosk only)             |
| Cashier              | Cafeteria staff operating the POS.                                                                                                | Username + password on the POS      |
| Cafeteria manager    | Manages the menu, prices, cashier accounts and sales reports.                                                                     | Email + password                    |
| Accountant           | Handles cash top-ups, unmatched payments, refunds and financial reports.                                                          | Email + password                    |
| Council admin        | Full control: users, students, cards, families, settings, audit log.                                                              | Email + password                    |
| SePay (external)     | Sends a webhook for each incoming bank transfer.                                                                                  | API key in the Authorization header |
| Scheduler (internal) | Runs timed jobs: expires old top-ups and requests.                                                                                | —                                   |

### 2.3 Operating environment

- **POS:** a laptop or touchscreen PC at the counter running Chrome, with a USB barcode/QR scanner (which acts as a keyboard) or the laptop's webcam.
- **Kiosk:** a touchscreen PC or tablet in fullscreen kiosk mode, with a USB scanner or webcam.
- **Parent app:** any modern mobile or desktop browser; installable as a PWA.
- **Admin page:** desktop browser, 1280 px wide or more.
- **Server:** Node.js 22 LTS and PostgreSQL 16, run with Docker.

### 2.4 Design and implementation constraints

- **C-01** All four front-ends use Next.js (App Router, TypeScript); the backend uses Express (TypeScript).
- **C-02** Bank-transfer top-ups are designed for SePay, but development and the course demo run on a mock payment provider ([ADR 0007](../adr/0007-mock-payment-provider.md)): the QR and bank details are placeholders and transfers are simulated. SePay must replace the mock before real money is involved, because any signed-in user can simulate a transfer.
- **C-03** 1 credit = 1,000 VND, and credits are whole numbers.
- **C-04** Students have no accounts; student personal data is limited to what the system needs.
- **C-05** Team of six: four backend and two frontend developers.
- **C-06** Once SePay is connected, its webhook must reach the API over the public internet (a tunnel such as ngrok is acceptable for testing).

### 2.5 Assumptions and dependencies

- **A-01** The school has a bank account that can be linked to SePay (the course demo needs none, C-02).
- **A-02** The school prints student cards from the printable layout the admin page produces.
- **A-03** Parents have a Vietnamese banking app that can scan VietQR.
- **A-04** The school runs the cafeteria itself; no vendor settlement is needed.

## 3. Use cases

### 3.1 Use case list

The last column lists every functional requirement the use case carries out, and the business rules and quality requirements its flows in 3.3 name. A step that only hands over to another use case, such as step 4 of UC-04 to UC-23, counts for that other one. Rules that hold everywhere are not repeated: FR-WAL-02, FR-WAL-03, FR-WAL-04 and FR-WAL-05 hold for every movement of credits and are in no use case, and FR-AUD-01 holds for every staff action and is only at UC-22, where the log is read.

| ID    | Use case                                              | Primary actor                                | Requirements                                                                                                                     |
| ----- | ----------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| UC-02 | Set, change or reset a password; sign in and sign out | Parent, staff                                | FR-AUTH-01, FR-AUTH-02, FR-AUTH-03, FR-AUTH-04, FR-AUTH-05, FR-AUTH-06                                                           |
| UC-03 | View a child's balance and transactions               | Parent                                       | FR-FAM-04                                                                                                                        |
| UC-04 | Top up via VietQR (SePay)                             | Parent                                       | FR-TOP-01, FR-TOP-02, FR-TOP-04, FR-TOP-05, FR-TOP-06, FR-TOP-09, FR-TOP-10, FR-TOP-11, FR-NOT-03, BR-06, BR-08                  |
| UC-05 | Set daily limit and low-balance threshold             | Parent                                       | FR-CTL-01, FR-CTL-02, FR-CTL-03                                                                                                  |
| UC-06 | Answer a credit request                               | Parent                                       | FR-REQ-02, FR-REQ-03, FR-KIO-04                                                                                                  |
| UC-07 | Lock a lost card                                      | Parent, council admin                        | FR-CTL-04, FR-ADM-02, FR-NOT-03                                                                                                  |
| UC-08 | Charge an order at the POS                            | Cashier, cafeteria manager                   | FR-POS-01, FR-POS-02, FR-POS-03, FR-POS-04, FR-POS-05, FR-POS-06, FR-POS-09, FR-MENU-02, FR-NOT-02, FR-NOT-03, BR-11, NFR-REL-02 |
| UC-09 | Void an order                                         | Cashier, cafeteria manager                   | FR-POS-07, FR-POS-08                                                                                                             |
| UC-10 | Check balance at the kiosk                            | Student                                      | FR-KIO-01, FR-KIO-02, FR-KIO-05, FR-KIO-06                                                                                       |
| UC-11 | Ask a parent for credits                              | Student                                      | FR-KIO-03, FR-REQ-01, FR-NOT-03, BR-09                                                                                           |
| UC-12 | Manage the menu and prices                            | Cafeteria manager                            | FR-MENU-01, FR-MENU-02, FR-MENU-03                                                                                               |
| UC-13 | Manage cashier accounts                               | Cafeteria manager                            | FR-ADM-04                                                                                                                        |
| UC-14 | Record a cash top-up                                  | Accountant                                   | FR-TOP-08                                                                                                                        |
| UC-15 | Resolve an unmatched payment                          | Accountant                                   | FR-TOP-06, FR-TOP-07                                                                                                             |
| UC-16 | Record a refund                                       | Accountant                                   | FR-RFD-01                                                                                                                        |
| UC-17 | View reports                                          | Accountant, cafeteria manager, council admin | FR-RPT-01, FR-RPT-02, FR-RPT-03, FR-RPT-04, FR-RPT-05                                                                            |
| UC-18 | Manage students, cards and PINs                       | Council admin                                | FR-ADM-01, FR-ADM-02, FR-ADM-03, FR-WAL-01                                                                                       |
| UC-19 | Manage staff users and roles                          | Council admin                                | FR-ADM-04                                                                                                                        |
| UC-20 | Create parent accounts and link them to students      | Council admin                                | FR-FAM-01, FR-FAM-03, FR-FAM-05                                                                                                  |
| UC-21 | Change system settings                                | Council admin                                | FR-ADM-05                                                                                                                        |
| UC-22 | View the audit log                                    | Council admin                                | FR-AUD-01, FR-AUD-02                                                                                                             |
| UC-23 | Receive a bank transfer notification                  | SePay (system)                               | FR-TOP-03, FR-TOP-04, FR-TOP-06                                                                                                  |
| UC-24 | Expire stale top-ups and requests                     | Scheduler (system)                           | FR-TOP-09, FR-REQ-04                                                                                                             |
| UC-25 | Record an adjustment                                  | Accountant                                   | FR-RFD-02                                                                                                                        |
| UC-26 | Read notifications and choose which are emailed       | Parent                                       | FR-NOT-01, FR-NOT-04                                                                                                             |
| UC-27 | Register and revoke kiosk devices                     | Council admin                                | FR-ADM-06                                                                                                                        |

### 3.2 Use case diagram

```mermaid
flowchart LR
  Parent((Parent))
  Student((Student))
  Cashier((Cashier))
  Manager((Cafeteria manager))
  Accountant((Accountant))
  Admin((Council admin))
  SePay((SePay))
  Scheduler((Scheduler))
  subgraph SchoolCoin
    UC02([UC-02 Sign in and manage password])
    UC03([UC-03 View balance and transactions])
    UC04([UC-04 Top up via VietQR])
    UC05([UC-05 Set controls])
    UC06([UC-06 Answer credit request])
    UC07([UC-07 Lock lost card])
    UC08([UC-08 Charge order])
    UC09([UC-09 Void order])
    UC10([UC-10 Check balance at kiosk])
    UC11([UC-11 Ask parent for credits])
    UC12([UC-12 Manage menu])
    UC13([UC-13 Manage cashiers])
    UC14([UC-14 Cash top-up])
    UC15([UC-15 Resolve unmatched payment])
    UC16([UC-16 Record refund])
    UC17([UC-17 View reports])
    UC18([UC-18 Manage students and cards])
    UC19([UC-19 Manage staff and roles])
    UC20([UC-20 Create and link parent accounts])
    UC21([UC-21 Change settings])
    UC22([UC-22 View audit log])
    UC23([UC-23 Receive transfer notification])
    UC24([UC-24 Expire stale top-ups and requests])
    UC25([UC-25 Record adjustment])
    UC26([UC-26 Read notifications and choose emails])
    UC27([UC-27 Manage kiosk devices])
  end
  Parent --- UC02 & UC03 & UC04 & UC05 & UC06 & UC07 & UC26
  Student --- UC10 & UC11
  Cashier --- UC02 & UC08 & UC09
  Manager --- UC02 & UC08 & UC09 & UC12 & UC13 & UC17
  Accountant --- UC02 & UC14 & UC15 & UC16 & UC17 & UC25
  Admin --- UC02 & UC07 & UC17 & UC18 & UC19 & UC20 & UC21 & UC22 & UC27
  SePay --- UC04 & UC23
  Scheduler --- UC24
  UC04 -. "«extend»" .-> UC06
```

The council admin can also do everything the accountant and cafeteria manager can, except charge orders at the POS (UC-08, see 4.12); the links not already drawn are left out for readability.

### 3.3 Detailed use cases

#### UC-04 Top up via VietQR (SePay)

- **Primary actor:** Parent. **Supporting actor:** SePay.
- **Preconditions:** the parent is signed in and linked to the student; the student's wallet is active.
- **Trigger:** the parent taps "Top up" on a child's page, or approves a credit request (UC-06).
- **Main flow:**
  1. The parent chooses a child and an amount in credits (presets 50 / 100 / 200 / 500, or a custom amount within the allowed range).
  2. The system creates a pending top-up with a unique payment code and shows the VietQR image, bank, account number, account holder, amount in VND, the payment code as transfer content, and a 30-minute countdown.
  3. The parent scans the QR with their banking app and confirms the transfer.
  4. SePay detects the transfer and calls the webhook (UC-23).
  5. The system matches the payment code, credits the wallet and marks the top-up paid.
  6. The parent's screen changes to "Success — 100 credits added" within 5 seconds of the webhook, without reloading, and the parent receives an email receipt.
- **Alternative flows:**
  - 3a. The parent leaves the page: the top-up stays pending and can be reopened from "Recent top-ups".
  - 3b. The parent cancels the top-up: it can no longer be paid, and a later transfer with its code becomes an unmatched payment (FR-TOP-11, UC-15).
  - 5a. The amount transferred differs from the amount requested: the system credits ⌊amount / 1,000⌋ credits, records any remainder under 1,000 VND, and flags it for the accountant (BR-06).
  - 5b. The payment arrives after the 30 minutes: it is still credited, because the money has arrived (BR-08).
  - 5c. The transfer has no recognisable payment code: it becomes an unmatched payment (UC-15).
- **Postconditions:** the balance has increased, one TOPUP\_SEPAY ledger entry exists, and the top-up is paid.
- **In the course demo (C-02):** the QR and bank details in step 2 are placeholders, and a simulated transfer replaces steps 3–4.

#### UC-08 Charge an order at the POS

- **Primary actor:** Cashier (or cafeteria manager; "cashier" below means either).
- **Preconditions:** the cashier is signed in on the POS; the menu is loaded.
- **Main flow:**
  1. The cashier taps menu items; the cart shows quantities and the total in credits.
  2. The student's card is scanned.
  3. The POS shows the student's photo, name, class, balance and how much they may still spend today. The cashier checks the photo matches the student.
  4. If the total is above the PIN threshold (default 50 credits), the student enters their PIN on the POS screen.
  5. The cashier taps "Charge".
  6. The system checks the PIN if needed; a wrong attempt is counted even though nothing is charged (BR-11). Then, in one database transaction, it checks the card is active, the daily limit and the balance; creates the order; writes a PURCHASE ledger entry; and updates the balance.
  7. The POS shows "Paid" with the new balance and clears the cart.
- **Alternative flows:**
  - 3a. The card is locked or unknown: "Card not valid — please see the office"; nothing is charged.
  - 4a. Wrong PIN: the POS shows the attempts left. After 5 wrong attempts the PIN locks for 15 minutes (BR-11).
  - 6a. Insufficient balance or daily limit reached: declined with the reason ("Not enough credits: balance 12, total 25" or "Daily limit reached: 8 credits left today"); nothing is charged.
  - 6b. The network fails after "Charge": the POS retries with the same idempotency key, so the student is never charged twice (NFR-REL-02).
- **Postconditions:** the balance has decreased by the order total; one order with its items and one ledger entry exist. If the purchase takes the balance below the parent's threshold, a low-balance alert is sent (FR-NOT-02).

#### UC-11 Ask a parent for credits

- **Primary actor:** Student. **Precondition:** signed in at the kiosk with card and PIN.
- **Main flow:**
  1. The student taps "Ask my parent for credits".
  2. The student picks an amount (20 / 50 / 100 / 200 credits) and may add a note of up to 100 characters.
  3. The system creates a pending credit request and notifies every linked parent in the app and by email.
  4. The kiosk confirms "Request sent".
- **Alternative flows:**
  - 2a. The student already sent 3 requests today: the button is disabled with "You can send up to 3 requests a day" (BR-09).
  - 3a. No parent is linked: "No parent account is linked — please see the office".
- **Postconditions:** a pending request exists; it ends approved then paid, declined, or expired after 7 days.

#### UC-06 Answer a credit request

- **Main flow:** the parent opens the request from the notification, sees the amount, note and current balance, and taps **Approve**. The request becomes approved and UC-04 starts with that amount, which the parent may change. When the top-up is paid, the request becomes paid.
- **Alternative flow:** the parent taps **Decline**, optionally with a reason. The student sees the outcome at the kiosk on their next sign-in. Once one parent answers, the other parent sees the request as closed.

#### UC-15 Resolve an unmatched payment

- **Primary actor:** Accountant. **Precondition:** a transfer arrived without a matching payment code.
- **Main flow:** the accountant opens "Unmatched payments", sees bank, time, amount, sender description and transfer content, finds the student by name or student code, and taps **Assign**. The wallet is credited with a TOPUP\_SEPAY entry, the payment is marked resolved, and the resolver is recorded.
- **Alternative flow:** the payment isn't for SchoolCoin (e.g. another school fee): the accountant marks it **Ignore** with a reason.
- **Postconditions:** the payment is no longer unmatched; the action is in the audit log.

#### UC-18 Manage students, cards and PINs

- **Primary actor:** Council admin.
- **Main flow:** the admin creates students one at a time or imports a CSV (student code, full name, class, optional photo). Each new student gets a wallet with 0 credits. The admin issues a card (the system generates the card code) and prints cards in a printable layout with QR code, name, class and photo. The initial PIN is set at the office; the admin can reset it later.
- **Alternative flow:** a lost card is locked by the admin or a parent (UC-07), then the admin issues a replacement. The old card becomes replaced; the balance is untouched.

The remaining use cases are specified through the functional requirements in section 4.

## 4. Functional requirements

Priority uses MoSCoW: **M** = Must (needed for the demo), **S** = Should, **C** = Could.

### 4.1 Authentication and accounts (AUTH)

| ID         | Requirement                                                                                                                                                                                                                              | Pri |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-AUTH-01 | Parents and staff sign in with email (cashiers: username) and password.                                                                                                                                                                  | M   |
| FR-AUTH-02 | Parents do not register themselves. The school creates parent accounts in advance (FR-FAM-01). Parents set their password using the emailed setup link before their first sign-in. They can update their name, phone and password later. | M   |
| FR-AUTH-03 | Users can reset a forgotten password through an emailed link that expires after 30 minutes.                                                                                                                                              | S   |
| FR-AUTH-04 | Role-based access: each endpoint and admin screen is available only to the roles in the permission matrix (4.12).                                                                                                                        | M   |
| FR-AUTH-05 | Sessions expire after inactivity: 30 minutes for admin roles, 12 hours for cashiers (one shift), 30 days for parents. Sessions use short-lived JWT access tokens with refresh tokens (B3).                                               | S   |
| FR-AUTH-06 | After 5 failed sign-in attempts the account locks for 15 minutes.                                                                                                                                                                        | C   |

### 4.2 Families (FAM)

| ID        | Requirement                                                                                                                                                                                                                            | Pri |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-FAM-01 | A council admin creates a parent account (full name, email, phone) and links it to one or more students. The system emails a single-use password setup link that expires 12 hours after issuance. No invite or linking codes are used. | M   |
| FR-FAM-03 | A student can be linked to at most two parent accounts. The API enforces this limit and rejects a third link.                                                                                                                          | M   |
| FR-FAM-04 | A parent sees and manages only the students linked to their account. For each child, the parent sees the transactions grouped by day (Asia/Ho\_Chi\_Minh), newest first.                                                               | M   |
| FR-FAM-05 | A council admin can unlink a parent from a student.                                                                                                                                                                                    | S   |

### 4.3 Wallets and ledger (WAL)

| ID        | Requirement                                                                                                                                                                    | Pri |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --- |
| FR-WAL-01 | Each student has exactly one wallet, created with 0 credits when the student is created.                                                                                       | M   |
| FR-WAL-02 | Every balance change is an append-only ledger entry with type, signed amount, resulting balance, source reference, actor and time. Each business event is posted at most once. | M   |
| FR-WAL-03 | A wallet balance can never go below 0.                                                                                                                                         | M   |
| FR-WAL-04 | Ledger entries are never edited or deleted; mistakes are corrected with new entries (reversal or adjustment).                                                                  | M   |
| FR-WAL-05 | The system can verify that each balance equals the sum of its ledger entries.                                                                                                  | S   |

### 4.4 Top-ups (TOP)

| ID        | Requirement                                                                                                                                                                                                                              | Pri |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-TOP-01 | A parent can start a top-up for a linked child for 10–2,000 credits.                                                                                                                                                                     | M   |
| FR-TOP-02 | The system generates a unique payment code (SC + 8 digits) and a VietQR image with the school's account, the amount in VND and the payment code as transfer content. The mock payment provider shows a placeholder image instead (C-02). | M   |
| FR-TOP-03 | The system receives SePay webhooks, authenticates them with the API key, and processes each SePay transaction at most once. Outgoing transfers are stored but change no wallet and are not listed as unmatched.                          | M   |
| FR-TOP-04 | When a webhook's payment code matches a top-up, the wallet is credited and the top-up marked paid.                                                                                                                                       | M   |
| FR-TOP-05 | The parent's top-up screen updates to the result in real time, without a manual refresh.                                                                                                                                                 | M   |
| FR-TOP-06 | Transfers whose code is missing or doesn't match become unmatched payments, listed for accountants.                                                                                                                                      | M   |
| FR-TOP-07 | An accountant can assign an unmatched payment to a student, or ignore it with a reason.                                                                                                                                                  | M   |
| FR-TOP-08 | An accountant can record a cash top-up (student, amount, note); a printable receipt number (PT + 8 digits) is shown.                                                                                                                     | M   |
| FR-TOP-09 | Pending top-ups not paid within 30 minutes are marked expired (a late payment is still credited, BR-08).                                                                                                                                 | S   |
| FR-TOP-10 | The parent app lists the recent top-ups of the parent's children with status. A paid one can be started again with the same child and amount; nothing is created until the parent confirms.                                              | S   |
| FR-TOP-11 | A parent can cancel a pending top-up of a linked child. A cancelled top-up cannot be cancelled again or paid; a later transfer with its code becomes an unmatched payment (FR-TOP-06).                                                   | S   |

### 4.5 POS and orders (POS)

| ID        | Requirement                                                                                                                                                                                                                                               | Pri |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-POS-01 | The POS shows the menu by category with prices in credits; unavailable items are hidden.                                                                                                                                                                  | M   |
| FR-POS-02 | The cashier builds a cart (add, remove, change quantity) and sees the total.                                                                                                                                                                              | M   |
| FR-POS-03 | The POS accepts a card code from a USB scanner (keyboard input) or the webcam.                                                                                                                                                                            | M   |
| FR-POS-04 | After a scan the POS shows the student's photo, name, class, balance and remaining daily allowance. The cashier uses these details to confirm that the card belongs to the student at the counter, so one student cannot pay with another student's card. | M   |
| FR-POS-05 | Orders whose total exceeds the PIN threshold require the student's PIN. This stops a taken or borrowed card from being used for large orders.                                                                                                             | M   |
| FR-POS-06 | A charge succeeds only if the card is active and belongs to an active student, the PIN (if needed) is correct, the balance is enough and the daily limit is not exceeded; otherwise it is declined with a specific reason and nothing is charged.         | M   |
| FR-POS-07 | On the same day and with a reason, a cashier can void their own order and a cafeteria manager any order. Voiding writes a reversal ledger entry and returns the credits.                                                                                  | M   |
| FR-POS-08 | The POS lists today's orders for the signed-in cashier. A cafeteria manager sees everyone's.                                                                                                                                                              | S   |
| FR-POS-09 | The POS works by keyboard and touch alone, and the card-scan field keeps focus automatically.                                                                                                                                                             | S   |

### 4.6 Menu (MENU)

| ID         | Requirement                                                                                                                           | Pri |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-MENU-01 | A cafeteria manager can create, edit and archive categories and items (name, category, price of at least 1 credit, image, available). | M   |
| FR-MENU-02 | Price changes apply to new orders only; orders keep the name and price at the time of sale.                                           | M   |
| FR-MENU-03 | A manager can mark an item sold out for the day with one tap.                                                                         | S   |

### 4.7 Kiosk (KIO)

| ID        | Requirement                                                                                                   | Pri |
| --------- | ------------------------------------------------------------------------------------------------------------- | --- |
| FR-KIO-01 | A student signs in at the kiosk by scanning their card and entering their PIN.                                | M   |
| FR-KIO-02 | The kiosk shows the balance, today's spending against the daily limit (if set), and the last 10 transactions. | M   |
| FR-KIO-03 | The student can send a credit request (UC-11).                                                                | M   |
| FR-KIO-04 | The student sees the status of their requests from the last 7 days.                                           | S   |
| FR-KIO-05 | The kiosk signs the student out after 30 seconds of inactivity or when they tap "Done".                       | M   |
| FR-KIO-06 | Only registered kiosk devices can call kiosk endpoints.                                                       | S   |

### 4.8 Credit requests (REQ)

| ID        | Requirement                                                                                  | Pri |
| --------- | -------------------------------------------------------------------------------------------- | --- |
| FR-REQ-01 | All linked parents are notified when a request is created.                                   | M   |
| FR-REQ-02 | A parent can approve (leading into a top-up) or decline (optional reason) a pending request. | M   |
| FR-REQ-03 | Once one parent answers, the request is closed for the other.                                | M   |
| FR-REQ-04 | Requests still pending, or approved but not paid, expire 7 days after they were sent.        | S   |

### 4.9 Parental controls (CTL)

| ID        | Requirement                                                                                | Pri |
| --------- | ------------------------------------------------------------------------------------------ | --- |
| FR-CTL-01 | A linked parent can set or remove a daily spending limit for a child (1–1,000 credits).    | M   |
| FR-CTL-02 | A linked parent can set or remove a low-balance threshold for a child.                     | M   |
| FR-CTL-03 | Both linked parents share the same settings; changes apply from the next purchase.         | M   |
| FR-CTL-04 | A parent can lock the child's card immediately; only a council admin issues a replacement. | M   |

### 4.10 Notifications (NOT)

| ID        | Requirement                                                                                                                                                                             | Pri |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-NOT-01 | The parent app has a notification list with an unread count; notifications can be marked read.                                                                                          | M   |
| FR-NOT-02 | When a purchase takes a balance from at or above the threshold to below it, each linked parent gets one low-balance alert; no more until the balance is back at or above the threshold. | M   |
| FR-NOT-03 | Parents are notified of: top-up paid, low balance, new credit request, card locked — in the app and by email.                                                                           | M   |
| FR-NOT-04 | A parent can turn email off per notification type (in-app stays on).                                                                                                                    | C   |

### 4.11 Administration, reports, refunds and audit (ADM, RPT, RFD, AUD)

| ID        | Requirement                                                                                                                                                        | Pri |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --- |
| FR-ADM-01 | A council admin can create, edit, deactivate and import (CSV) students.                                                                                            | M   |
| FR-ADM-02 | A council admin can issue, lock and replace cards, and print cards in a printable layout.                                                                          | M   |
| FR-ADM-03 | A council admin can set and reset a student's PIN.                                                                                                                 | M   |
| FR-ADM-04 | A council admin creates staff users with one role each; a cafeteria manager can create and deactivate cashier accounts.                                            | M   |
| FR-ADM-05 | A council admin can change settings: PIN threshold, top-up min/max, top-up expiry, school bank details.                                                            | S   |
| FR-ADM-06 | A council admin can register and revoke kiosk devices.                                                                                                             | S   |
| FR-RPT-01 | Sales report: totals by day, item and category for a date range; CSV export.                                                                                       | M   |
| FR-RPT-02 | Top-up report: totals by method (SePay, cash) and by day; CSV export.                                                                                              | M   |
| FR-RPT-03 | Outstanding balance report: the total of all student balances (credits the school owes students).                                                                  | S   |
| FR-RPT-04 | Reconciliation report: money received through SePay vs credits issued, listing unmatched and ignored payments.                                                     | S   |
| FR-RPT-05 | Dashboard: today's sales, today's top-ups, unmatched payments waiting, outstanding balance.                                                                        | S   |
| FR-RFD-01 | An accountant can record a refund of some or all of a balance (method: cash or bank transfer, note). The wallet is debited; the payout happens outside the system. | M   |
| FR-RFD-02 | An accountant can record an adjustment (a positive or negative whole number of credits, with a reason).                                                            | M   |
| FR-AUD-01 | Every staff action that changes money, cards, PINs, users, roles, menu prices or settings is written to an audit log (who, what, before/after, when, IP).          | M   |
| FR-AUD-02 | A council admin can search and filter the audit log.                                                                                                               | S   |

### 4.12 Permission matrix

| Capability                                                | Parent | Cashier | Cafeteria manager | Accountant | Council admin |
| --------------------------------------------------------- | ------ | ------- | ----------------- | ---------- | ------------- |
| Own children: view, top up, controls, requests, lock card | ✓      |         |                   |            |               |
| POS: charge orders                                        |        | ✓       | ✓                 |            |               |
| Void own order (same day)                                 |        | ✓       | ✓                 |            | ✓             |
| Void any order (same day)                                 |        |         | ✓                 |            | ✓             |
| Menu and prices; cashier accounts                         |        |         | ✓                 |            | ✓             |
| Sales reports                                             |        |         | ✓                 | ✓          | ✓             |
| Cash top-ups, unmatched payments, refunds, adjustments    |        |         |                   | ✓          | ✓             |
| Top-up, outstanding balance and reconciliation reports    |        |         |                   | ✓          | ✓             |
| Look up students, read only (UC-14, UC-15, UC-16, UC-25)  |        |         |                   | ✓          | ✓             |
| Students, cards, PINs, parent accounts                    |        |         |                   |            | ✓             |
| Staff users and roles, settings, kiosk devices, audit log |        |         |                   |            | ✓             |

## 5. Business rules

| ID    | Rule                                                                                                                                                                                                               |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| BR-01 | 1 credit = 1,000 VND. All prices, balances, limits and thresholds are whole credits.                                                                                                                               |
| BR-02 | A balance never goes below 0; there is no credit or overdraft.                                                                                                                                                     |
| BR-03 | "Today" for daily limits and same-day voids is the calendar day in Asia/Ho\_Chi\_Minh (UTC+7), resetting at 00:00.                                                                                                 |
| BR-04 | Today's spending = today's purchases minus reversals of today's purchases.                                                                                                                                         |
| BR-05 | The PIN threshold defaults to 50 credits per order; the council admin can change it.                                                                                                                               |
| BR-06 | A transfer of X VND credits ⌊X / 1,000⌋ credits. Any remainder under 1,000 VND is recorded on the transaction and shown to the accountant; an amount different from the requested one flags the top-up for review. |
| BR-07 | Top-ups a parent starts are 10–2,000 credits per transaction (configurable). This range does not apply to cash: the office may record 1 to 100,000 credits at a time.                                              |
| BR-08 | A pending top-up expires after 30 minutes, but a matching transfer received later is still credited.                                                                                                               |
| BR-09 | A student may create at most 3 credit requests per day; requests still pending, or approved but not paid, expire 7 days after they were sent.                                                                      |
| BR-10 | Voids are same-day only; after midnight, corrections are accountant adjustments.                                                                                                                                   |
| BR-11 | 5 wrong PIN attempts lock the PIN for 15 minutes; kiosk and POS share the counter and show the tries left.                                                                                                         |
| BR-12 | A student has at most one active card.                                                                                                                                                                             |
| BR-13 | Menu prices are copied onto the order at the time of sale.                                                                                                                                                         |
| BR-14 | A student can be deactivated only with a balance of 0; any remaining balance is refunded first (FR-RFD-01).                                                                                                        |

## 6. Non-functional requirements

### 6.1 Performance

- **NFR-PERF-01** Card lookup and charge at the POS complete in under 1 second (95th percentile) with up to 20 concurrent cashiers and kiosks.
- **NFR-PERF-02** The parent's top-up screen shows the result within 5 seconds of the SePay webhook reaching the API.
- **NFR-PERF-03** The webhook endpoint responds in under 2 seconds, well within SePay's 30-second limit.
- **NFR-PERF-04** Reports for one term (about 100,000 orders) load in under 3 seconds.

### 6.2 Reliability and data integrity

- **NFR-REL-01** Every money change runs in a single database transaction with the wallet row locked; a failure leaves no partial change.
- **NFR-REL-02** Charging is idempotent: a POS request retried with the same idempotency key never charges twice.
- **NFR-REL-03** Webhook processing is idempotent on the SePay transaction ID; a duplicate delivery returns success and changes nothing.
- **NFR-REL-04** The database is backed up daily (for the demo, a documented pg\_dump script).

### 6.3 Security

- **NFR-SEC-01** All traffic uses HTTPS in deployment.
- **NFR-SEC-02** Passwords have at least 8 characters. Passwords and PINs are hashed with Argon2id (or bcrypt, cost 12 or more); PINs are never displayed.
- **NFR-SEC-03** The SePay webhook is accepted only with the configured API key; other requests get 401 and change nothing.
- **NFR-SEC-04** Every endpoint enforces the permission matrix on the server; hiding buttons in the UI is not enough.
- **NFR-SEC-05** Card codes are random (at least 64 bits of entropy) and unrelated to student codes.
- **NFR-SEC-06** All input is validated on the server (Zod schemas); database access goes only through the ORM or parameterised queries.
- **NFR-SEC-07** Rate limits: sign-in 10 per minute per IP; kiosk PIN entry 5 refused entries per minute per device (accepted entries do not count); webhook 60 per minute.

### 6.4 Privacy

- **NFR-PRV-01** Student data is limited to student code, name, class, photo and wallet data; no student email, phone or birth date is collected.
- **NFR-PRV-02** A parent sees only their linked children; a cashier sees only name, class, photo, balance and remaining daily allowance, at the moment of a scan.
- **NFR-PRV-03** The kiosk shows at most the last 10 transactions and clears the screen on sign-out.

### 6.5 Usability

- **NFR-USE-01** The interface is in Vietnamese; amounts show credits and VND, e.g. "25 credits (25,000₫)".
- **NFR-USE-02** A typical POS order (2 items, scan, charge) takes 3 taps plus the scan.
- **NFR-USE-03** Kiosk and POS touch targets are at least 48 × 48 px, with text readable from 1 m.
- **NFR-USE-04** The parent app works from 360 px wide and meets WCAG 2.1 AA contrast.

### 6.6 Maintainability and portability

- **NFR-MNT-01** TypeScript strict mode everywhere; lint and format checks run in CI.
- **NFR-MNT-02** Backend business logic (wallet, POS, top-ups) has at least 80% line coverage from the unit and API tests together; key flows have end-to-end API tests.
- **NFR-MNT-03** The API publishes an OpenAPI (Swagger) description, and a typed client is generated from it. The apps call the same paths through the hand-written client in `packages/api-client`.
- **NFR-POR-01** The whole system starts locally with one docker compose up plus seed data.

## 7. Models

Diagrams are written in Mermaid so they stay editable; paste any block into GitHub or mermaid.live to render it, or export as images for the printed report.

### 7.1 Sequence diagram — Top-up via SePay (UC-04, UC-23)

```mermaid
sequenceDiagram
  actor P as Parent
  participant PA as Parent app
  participant API as SchoolCoin API
  participant DB as PostgreSQL
  participant B as Banking app
  participant S as SePay
  P->>PA: Choose child + 100 credits
  PA->>API: POST /parent/topups
  API->>DB: INSERT top_up (PENDING, code SC48213907)
  API-->>PA: QR URL, 100,000 VND, code, expiresAt
  PA->>API: GET /parent/topups/:id/events (SSE)
  P->>B: Scan VietQR, confirm transfer
  B->>S: Transfer arrives in school account
  S->>API: POST /webhooks/sepay (Authorization: Apikey ...)
  API->>API: Verify API key
  alt First delivery and code matches
    API->>DB: BEGIN, INSERT sepay_transaction (unique id), lock wallet, ledger TOPUP_SEPAY, update balance, top_up PAID, COMMIT
    API-->>PA: SSE event PAID (new balance)
    API->>P: Email receipt
  else Duplicate delivery
    API->>API: Skip processing
  end
  API-->>S: 200 {"success": true}
```

### 7.2 Sequence diagram — Charge an order (UC-08)

```mermaid
sequenceDiagram
  actor C as Cashier
  participant POS as POS app
  participant API as SchoolCoin API
  participant DB as PostgreSQL
  C->>POS: Add items to cart
  C->>POS: Scan student card
  POS->>API: POST /pos/lookup {cardCode}
  API-->>POS: name, photo, class, balance, remainingToday
  opt total above PIN threshold
    POS->>POS: Student enters PIN
  end
  C->>POS: Charge
  POS->>API: POST /pos/orders {cardCode, items, pin, idempotencyKey}
  opt total above PIN threshold
    API->>DB: Check PIN (a wrong one is counted and answered 422 here)
  end
  API->>DB: BEGIN, SELECT wallet FOR UPDATE
  API->>API: Check card, daily limit, balance
  alt All checks pass
    API->>DB: INSERT order, items, ledger PURCHASE, UPDATE balance, COMMIT
    API-->>POS: 201 Paid, new balance
  else A check fails
    API->>DB: ROLLBACK
    API-->>POS: 422 with reason code
  end
```

### 7.3 State diagram — Top-up

```mermaid
stateDiagram-v2
  [*] --> PENDING: parent starts top-up
  PENDING --> PAID: matching transfer received
  PENDING --> EXPIRED: 30 minutes pass
  EXPIRED --> PAID: late matching transfer
  PENDING --> CANCELLED: parent cancels
  PAID --> [*]
  CANCELLED --> [*]
```

### 7.4 State diagram — Credit request

```mermaid
stateDiagram-v2
  [*] --> PENDING: student sends at kiosk
  PENDING --> APPROVED: a parent approves
  PENDING --> DECLINED: a parent declines
  PENDING --> EXPIRED: 7 days pass
  APPROVED --> PAID: resulting top-up paid
  APPROVED --> EXPIRED: top-up never paid within 7 days
  DECLINED --> [*]
  PAID --> [*]
  EXPIRED --> [*]
```

### 7.5 Domain model (ER diagram)

```mermaid
erDiagram
  USER ||--o{ PARENT_STUDENT : "is parent in"
  STUDENT ||--o{ PARENT_STUDENT : "has parents"
  STUDENT |o--|| WALLET : owns
  STUDENT ||--o{ CARD : has
  WALLET ||--o{ LEDGER_ENTRY : records
  LEDGER_TRANSACTION ||--|{ LEDGER_ENTRY : "has 2 legs"
  USER |o--o{ LEDGER_TRANSACTION : posts
  STUDENT ||--o{ ORDER : places
  USER ||--o{ ORDER : "rings up"
  ORDER ||--|{ ORDER_ITEM : contains
  MENU_ITEM ||--o{ ORDER_ITEM : "sold as"
  MENU_CATEGORY ||--o{ MENU_ITEM : groups
  STUDENT ||--o{ TOP_UP : receives
  USER ||--o{ TOP_UP : starts
  TOP_UP |o--o| SEPAY_TRANSACTION : "paid by"
  STUDENT ||--o{ CREDIT_REQUEST : sends
  CREDIT_REQUEST |o--o| TOP_UP : "leads to"
  USER ||--o{ NOTIFICATION : receives
  USER ||--o{ AUDIT_LOG : performs
```

Full attributes for each entity are in Part B, section B4.

# Part B — Technical appendix

## B1. Architecture approaches considered

The team chose approach A: one Turborepo monorepo with four Next.js apps and one modular Express API on PostgreSQL.

| Approach                                                                          | Trade-offs                                                                                                                                                                                                       | Decision   |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| A. Turborepo monorepo: 4 Next.js apps + 1 modular Express API + PostgreSQL/Prisma | A real "system of apps" for the SRS and deployment diagram; each backend developer owns modules; money moves inside one database transaction. Cost: four Next.js apps to configure, softened by shared packages. | **Chosen** |
| B. One Next.js app with /pos, /parent, /kiosk, /admin route groups + Express      | Least frontend setup, one login, one deploy. But not separate apps; kiosk and POS ship admin code; weaker architecture story.                                                                                    | Rejected   |
| C. Express microservices (wallet, payment, notification) + message broker         | One service per backend developer, looks impressive. But moving money across services needs sagas or distributed transactions, where balances go wrong; extra infrastructure eats feature time.                  | Rejected   |

## B2. Repository layout

```
schoolcoin/
├─ apps/
│  ├─ api/          Express API (port 4000)
│  ├─ pos/          Next.js POS (port 3001)
│  ├─ parent/       Next.js parent PWA (port 3002)
│  ├─ kiosk/        Next.js kiosk (port 3003)
│  ├─ admin/        Next.js admin page (port 3004)
│  └─ mock-api/     dev server on the mock engine (port 4010)
├─ packages/
│  ├─ ui/           shared React components (Tailwind), theme, money formatting
│  ├─ api-client/   client the apps use, its in-browser mock, and a typed client generated from the OpenAPI spec
│  ├─ mock-data/    demo data for the mock
│  ├─ types/        shared enums and constants (roles, ledger types, error codes)
│  └─ config/       shared ESLint, TypeScript and Tailwind config
├─ docker-compose.yml   postgres, mailpit (dev inbox); --profile full adds the API and the apps
├─ turbo.json
└─ pnpm-workspace.yaml
```

## B3. Technology stack

| Concern             | Choice                                                                                                                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language            | TypeScript (strict) everywhere                                                                                                                                                                              |
| Monorepo            | pnpm workspaces + Turborepo                                                                                                                                                                                 |
| Front-ends          | Next.js 15 (App Router), React, Tailwind CSS, own components in packages/ui, TanStack Query, React Hook Form + Zod                                                                                          |
| Card scanning       | USB scanner as keyboard input; webcam via @zxing/browser                                                                                                                                                    |
| QR on printed cards | qrcode.react in the admin print view                                                                                                                                                                        |
| Backend             | Express 5, Zod request validation, OpenAPI spec generated from the Zod schemas (@asteasolutions/zod-to-openapi) and served with swagger-ui-express, cron, in-memory rate limits (common/http/rate-limit.ts) |
| Database            | PostgreSQL 16 + Prisma ORM (raw SQL for SELECT … FOR UPDATE)                                                                                                                                                |
| Auth                | JWT access token (15 min) + refresh token in an httpOnly cookie; Argon2id hashing                                                                                                                           |
| Real-time           | Server-Sent Events from an Express route (Content-Type: text/event-stream) for top-up status                                                                                                                |
| File uploads        | Student photos and menu images uploaded in the admin page, stored on a Docker volume, served by the API at /uploads                                                                                         |
| Email               | Nodemailer over SMTP; Mailpit locally                                                                                                                                                                       |
| Payments            | Mock payment provider for development and demo (C-02); SePay webhook, and the SePay VietQR image URL once SePay is connected (B6)                                                                           |
| Testing             | Jest (unit), Supertest (API end-to-end on a test database), Playwright (every screen of the four apps, on the mock API)                                                                                     |
| CI                  | GitHub Actions: lint, typecheck, test, build                                                                                                                                                                |
| Demo deployment     | Vercel for the Next.js apps, which forward API calls to the API and Postgres on a team laptop through Tailscale Funnel. Docker Compose on one VPS (docker-compose.staging.yml) is the alternative           |

## B4. Data model (Prisma schema outline)

Money columns are integers in credits unless named …Vnd. Tables also have createdAt and updatedAt, except those whose rows are never edited (ledger, audit log), tokens and ParentStudent. Relations and indexes beyond the ones shown are left to BE-1 and BE-2 when writing the first migration.

```prisma
enum Role          { PARENT CASHIER CAFE_MANAGER ACCOUNTANT ADMIN }
enum UserStatus    { ACTIVE LOCKED DEACTIVATED }
enum CardStatus    { ACTIVE LOCKED REPLACED }
enum LedgerType    { TOPUP_SEPAY TOPUP_CASH PURCHASE VOID_REVERSAL REFUND ADJUSTMENT }
enum TopUpStatus   { PENDING PAID EXPIRED CANCELLED }
enum SepayTxStatus { MATCHED UNMATCHED RESOLVED IGNORED }
enum OrderStatus   { COMPLETED VOIDED }
enum RequestStatus { PENDING APPROVED DECLINED EXPIRED PAID }

model User {
  id            String     @id @default(uuid())
  role          Role
  email         String?    @unique   // null for cashiers
  username      String?    @unique   // cashiers
  phone         String?
  fullName      String
  passwordHash  String
  status        UserStatus @default(ACTIVE)
  failedLogins  Int        @default(0)
  mustChangePassword Boolean @default(false) // true for a preset parent account until initial password setup succeeds
  lockedUntil   DateTime?
  emailPrefs    Json?                 // per-notification-type email on/off
}

model Student {
  id                  String    @id @default(uuid())
  studentCode         String    @unique
  fullName            String
  className           String
  photoUrl            String?
  pinHash             String?
  pinFailedCount      Int       @default(0)
  pinLockedUntil      DateTime?
  dailyLimitCredits   Int?                  // null = no limit
  lowBalanceThreshold Int?                  // null = no alert
  lowBalanceAlerted   Boolean   @default(false)
  active              Boolean   @default(true)
}

model ParentStudent { parentId String  studentId String  linkedAt DateTime @default(now())  @@id([parentId, studentId]) }
model Card          { id String @id @default(uuid())  studentId String  code String @unique  status CardStatus  issuedAt DateTime  issuedById String }

// Double-entry ledger: docs/adr/0006-double-entry-ledger.md
enum WalletKind { STUDENT BANK CASH_OFFICE CAFETERIA ADJUSTMENT }

model Wallet {
  id             String     @id @default(uuid())
  kind           WalletKind @default(STUDENT)
  studentId      String?    @unique   // set exactly when kind = STUDENT
  balanceCredits Int        @default(0) // written only by the ledger_entries trigger; STUDENT >= 0
}

model LedgerTransaction {             // one movement: exactly 2 entries summing to 0
  id            String     @id @default(uuid())
  type          LedgerType
  amountCredits Int                    // > 0
  refType       String                 // ORDER | TOP_UP | SEPAY_TX | REFUND | ADJUSTMENT
  refId         String
  actorId       String?                // null for webhook-driven movements
  note          String?
  createdAt     DateTime   @default(now())
  @@unique([type, refType, refId])
}

model LedgerEntry {                   // one leg: - sender, + receiver
  id            BigInt     @id @default(autoincrement())
  transactionId String
  walletId      String
  amountCredits Int
  balanceAfter  Int                    // set by the database
  createdAt     DateTime   @default(now())
  @@index([walletId, createdAt])
}

model TopUp {
  id              String      @id @default(uuid())
  studentId       String
  parentId        String
  amountCredits   Int
  amountVnd       Int                       // amountCredits * 1000
  paymentCode     String      @unique       // SC + 8 digits
  status          TopUpStatus @default(PENDING)
  expiresAt       DateTime
  paidAt          DateTime?
  needsReview     Boolean     @default(false) // amount mismatch
  creditRequestId String?     @unique
}

model SepayTransaction {
  id                BigInt        @id      // SePay's transaction id = dedup key
  gateway           String
  transactionDate   DateTime
  accountNumber     String
  code              String?
  content           String
  transferType      String
  transferAmountVnd Int
  referenceCode     String?
  rawPayload        Json
  status            SepayTxStatus
  topUpId           String?       @unique
  creditedCredits   Int?
  remainderVnd      Int?
  resolvedById      String?
  resolvedAt        DateTime?
  resolutionNote    String?
  studentId         String?                // set when an accountant assigns an unmatched transfer
}

model MenuCategory { id String @id @default(uuid())  name String  sortOrder Int  archived Boolean @default(false) }
model MenuItem     { id String @id @default(uuid())  categoryId String  name String  priceCredits Int  imageUrl String?  available Boolean @default(true)  soldOutDate DateTime? @db.Date  archived Boolean @default(false) }

model Order {
  id             String      @id @default(uuid())
  studentId      String
  cardId         String
  cashierId      String
  totalCredits   Int
  status         OrderStatus @default(COMPLETED)
  pinVerified    Boolean
  idempotencyKey String      @unique
  voidedAt       DateTime?
  voidedById     String?
  voidReason     String?
  createdAt      DateTime    @default(now())
  @@index([studentId, createdAt])
}
model OrderItem { id String @id @default(uuid())  orderId String  menuItemId String  nameSnapshot String  unitPriceCredits Int  quantity Int }

model CreditRequest {
  id            String        @id @default(uuid())
  studentId     String
  amountCredits Int
  note          String?
  status        RequestStatus @default(PENDING)
  decidedById   String?
  decidedAt     DateTime?
  declineReason String?
  expiresAt     DateTime
}

model Refund       { id String @id @default(uuid())  studentId String  amountCredits Int  method String  note String?  createdById String  createdAt DateTime @default(now()) }
model Notification { id String @id @default(uuid())  userId String  type String  title String  body String  data Json?  readAt DateTime?  createdAt DateTime @default(now()) }
model KioskDevice  { id String @id @default(uuid())  name String  keyHash String  active Boolean @default(true)  lastSeenAt DateTime? }
model KioskSession { id String @id @default(uuid())  deviceId String  studentId String  tokenHash String @unique  expiresAt DateTime  endedAt DateTime? }
model RefreshToken       { id String @id @default(uuid())  userId String  tokenHash String @unique  expiresAt DateTime  revokedAt DateTime?  createdAt DateTime @default(now()) }
model PasswordResetToken { id String @id @default(uuid())  userId String  tokenHash String @unique  expiresAt DateTime  usedAt DateTime?  createdAt DateTime @default(now()) }
model AuditLog     { id BigInt @id @default(autoincrement())  actorId String?  action String  entity String  entityId String  before Json?  after Json?  ip String?  createdAt DateTime @default(now()) }
model Setting      { key String @id  value Json }
```

Initial setup and forgotten-password recovery use the same password reset token record. Each record stores the token hash, user ID, expiry and time of use. Setup tokens expire 12 hours after issuance (FR-FAM-01). Recovery tokens expire after 30 minutes (FR-AUTH-03).

## B5. Money-safety design

Every balance change locks the wallet row and posts a double-entry ledger transaction (the student wallet and a school-side wallet, two entries summing to 0) in one database transaction; the ledger trigger moves the balances and the database's CHECK (student balance >= 0) is the last line of defence (ADR 0006).

**Charging at the POS:**

Before the transaction:

1. If an order with this idempotencyKey already exists, return it — no second charge.
2. Resolve card → student; reject if the card isn't ACTIVE or the student is inactive. Add up the total from the prices in the database; reject items that are not on sale today.
3. Check the PIN if the total exceeds the threshold, including the lockout counter. A rollback would undo the count, so this stays outside the transaction (BR-11).

Inside prisma.$transaction:

4. SELECT … FROM wallet WHERE student\_id = $1 FOR UPDATE — two charges for the same student now run one after the other. Check the card again, in case it was locked meanwhile.
5. Compute today's spending from the ledger (PURCHASE and VOID\_REVERSAL entries since 00:00 Asia/Ho\_Chi\_Minh) and check the daily limit.
6. Insert the order and its items; post a PURCHASE ledger transaction (student → cafeteria), refused if the balance is below the total; write the audit entry.
7. Commit. If a retry with the same key was faster, the unique key refuses this order: roll back and return the other one.

After the commit:

8. Send the low-balance alert if the balance crossed the threshold.

**SePay webhook** (steps 2–4 are one database transaction, so a transfer is never recorded without its credits):

1. Reject with 401 unless Authorization: Apikey \<SEPAY\_WEBHOOK\_KEY> matches.
2. If a sepay\_transaction with this id exists, it is a duplicate → return success. When two deliveries arrive at the same moment, the primary key lets one of them insert; the other is a duplicate.
3. Insert the sepay\_transaction. For transferType "out", change nothing else.
4. If the code matches a TopUp that is PENDING or EXPIRED: credit ⌊amount / 1,000⌋ credits with a TOPUP\_SEPAY ledger transaction (bank → student), mark the top-up PAID and the transaction MATCHED; set needsReview if the amount differs. Otherwise mark the transaction UNMATCHED.
5. Respond 200 {"success": true}; emit the SSE event and send emails after commit.

**Voids, refunds and adjustments** follow the same pattern: lock wallet → post ledger transaction → commit.

## B6. SePay integration

**Status:** the webhook is built, but the active payment provider is still the mock (C-02). To connect SePay, add a provider that returns the QR image URL in step 4 below and make it the active one.

SePay facts this design relies on ([webhook docs](https://developer.sepay.vn/en/sepay-webhooks/tich-hop-webhook), [Test mode](https://developer.sepay.vn/en/tien-ich-khac/test-mode/mo-phong-tao-ma-vietqr)):

- Each webhook is a JSON POST with id, gateway, transactionDate, accountNumber, subAccount, code, content, transferType, description, transferAmount (VND), accumulated and referenceCode.
- id stays the same across retries and replays, so it is the deduplication key; code is null when no payment-code pattern matched.
- A delivery succeeds only if the endpoint returns HTTP 200 or 201 with exactly {"success": true} within 30 seconds. Otherwise SePay retries, and admins can replay manually, so the same transaction can arrive more than once.
- With API-key authentication SePay sends the header Authorization: Apikey …
- Payment-code recognition is configured in the SePay dashboard (Company → General Settings → Payment Code Structure).
- Test mode can generate a VietQR from a test account and has a Simulate transfer button that mimics a customer scanning and confirming.

**SchoolCoin setup:**

1. In SePay Test mode, link a test bank account and set the payment-code structure to prefix SC followed by 8 digits.
2. Create a webhook: URL https://\<api-host>/api/v1/webhooks/sepay, money-in events, API Key authentication. Leave "only send when a payment code is present" **off**, so transfers without a code still arrive and become unmatched payments.
3. Environment variables: SEPAY\_WEBHOOK\_KEY, SCHOOL\_BANK\_NAME, SCHOOL\_BANK\_ACCOUNT, SCHOOL\_BANK\_HOLDER.
4. QR image: https://qr.sepay.vn/img?acc={account}&bank={bank}&amount={amountVnd}&des={paymentCode}
5. Test: start a top-up in the parent app → open the same QR in SePay Test mode → Simulate transfer → the webhook fires → the parent's screen flips to Success.

## B7. API endpoints

Base path /api/v1, JSON throughout. Errors use { "error": { "code": "DAILY\_LIMIT\_REACHED", "message": "…", "details": {…} } }. Roles follow the permission matrix (4.12). Routes the screens needed later are in [API notes](../frontend/API-NOTES.md).

### Auth

| Method | Path                  | Notes                                                                                                                  |
| ------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| POST   | /auth/login           | email or username + password → access token; sets refresh cookie                                                       |
| POST   | /auth/refresh         | new access token from the cookie                                                                                       |
| POST   | /auth/logout          | clears the refresh token                                                                                               |
| POST   | /auth/change-password | Signed-in user submits {currentPassword, newPassword}.                                                                 |
| POST   | /auth/forgot-password | {email}; emails a single-use recovery link valid for 30 minutes.                                                       |
| POST   | /auth/reset-password  | {token, password}; accepts a 12-hour initial setup token or a 30-minute recovery token. Consumes the token on success. |
| GET    | /me                   | profile and role                                                                                                       |

### Parent

| Method           | Path                                                             | Notes                                                                                                                |
| ---------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| GET              | /parent/children                                                 | linked children with balance                                                                                         |
| PATCH            | /me                                                              | {fullName, phone}; a parent updates their own details                                                                |
| GET              | /parent/children/:studentId                                      | balance, today's spending, controls, card status                                                                     |
| GET              | /parent/children/:studentId/transactions                         | ?from&to&type&page — ledger with order items                                                                         |
| PATCH            | /parent/children/:studentId/controls                             | {dailyLimitCredits, lowBalanceThreshold}; null = off                                                                 |
| POST             | /parent/children/:studentId/card/lock                            | locks the active card                                                                                                |
| POST             | /parent/topups                                                   | {studentId, amountCredits, creditRequestId?} → {id, paymentCode, qrUrl, amountVnd, bank, account, holder, expiresAt} |
| GET              | /parent/topups, /parent/topups/:id                               | recent top-ups; one top-up's status                                                                                  |
| GET              | /parent/topups/:id/events                                        | SSE stream: PAID or EXPIRED                                                                                          |
| POST             | /parent/topups/:id/cancel                                        |                                                                                                                      |
| GET              | /parent/requests                                                 | ?status                                                                                                              |
| POST             | /parent/requests/:id/approve                                     | creates and returns a top-up                                                                                         |
| POST             | /parent/requests/:id/decline                                     | {reason?}                                                                                                            |
| GET, PATCH, POST | /notifications, /notifications/:id/read, /notifications/read-all |                                                                                                                      |

### POS (cashier, cafeteria manager)

| Method | Path                 | Notes                                                                                                                                                                                                                                                         |
| ------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | /pos/menu            | categories with available items                                                                                                                                                                                                                               |
| POST   | /pos/lookup          | {cardCode} → {studentId, fullName, className, photoUrl, balance, remainingToday, pinThreshold, pinLocked}                                                                                                                                                     |
| POST   | /pos/orders          | {cardCode, items: \[{menuItemId, quantity}\], pin?, idempotencyKey} → 201 order; 404 CARD\_NOT\_FOUND; or 422 with CARD\_INACTIVE, PIN\_REQUIRED, PIN\_NOT\_SET, PIN\_INVALID, PIN\_LOCKED, INSUFFICIENT\_BALANCE, DAILY\_LIMIT\_REACHED or ITEM\_UNAVAILABLE |
| GET    | /pos/orders          | today's orders (own; all for a manager)                                                                                                                                                                                                                       |
| POST   | /pos/orders/:id/void | {reason}                                                                                                                                                                                                                                                      |

### Kiosk (header X-Kiosk-Key identifies the device)

| Method | Path                    | Notes                                                                                                                |
| ------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| POST   | /kiosk/sessions         | {cardCode, pin} → session token; expires 2 minutes after last activity (the screen itself signs out after 30 s idle) |
| GET    | /kiosk/me               | balance, today's spending, daily limit, last 10 transactions, requests from 7 days                                   |
| POST   | /kiosk/requests         | {amountCredits, note?}                                                                                               |
| DELETE | /kiosk/sessions/current | sign out                                                                                                             |

### Webhook

| Method | Path            | Notes                                                                            |
| ------ | --------------- | -------------------------------------------------------------------------------- |
| POST   | /webhooks/sepay | Authorization: Apikey … → 200 {"success": true} for every authenticated delivery |

### Admin

| Method            | Path                                                                  | Notes                                                                                                                                                       |
| ----------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET, POST, PATCH  | /admin/students, /admin/students/:id                                  | CRUD, deactivate (balance must be 0)                                                                                                                        |
| POST              | /admin/students/import                                                | CSV upload; per-row result                                                                                                                                  |
| POST              | /admin/students/:id/cards                                             | issue a new card (replaces the active one)                                                                                                                  |
| POST              | /admin/cards/:id/lock                                                 |                                                                                                                                                             |
| GET               | /admin/cards/print                                                    | ?studentIds=… printable page                                                                                                                                |
| PUT               | /admin/students/:id/pin                                               | set or reset PIN                                                                                                                                            |
| POST              | /admin/parents                                                        | Create a preset parent account with {fullName, email, phone, studentIds}, link the students, and email a single-use password setup link valid for 12 hours. |
| POST              | /admin/students/:id/parents                                           | Link an existing parent with {parentId}, up to two parents per student.                                                                                     |
| DELETE            | /admin/students/:id/parents/:parentId                                 | unlink a parent                                                                                                                                             |
| GET, POST, PATCH  | /admin/users, /admin/users/:id                                        | staff accounts; managers limited to cashiers                                                                                                                |
| GET, POST, PATCH  | /admin/menu/categories, /admin/menu/items, and /:id of each           | menu management                                                                                                                                             |
| POST              | /admin/menu/items/:id/sold-out                                        | today only                                                                                                                                                  |
| POST              | /admin/topups/cash                                                    | {studentId, amountCredits, note}                                                                                                                            |
| GET               | /admin/sepay-transactions                                             | ?status=UNMATCHED&from&to                                                                                                                                   |
| POST              | /admin/sepay-transactions/:id/assign                                  | {studentId, note?}                                                                                                                                          |
| POST              | /admin/sepay-transactions/:id/ignore                                  | {reason}                                                                                                                                                    |
| GET               | /admin/topups/review                                                  | top-ups flagged needsReview                                                                                                                                 |
| POST              | /admin/refunds                                                        | {studentId, amountCredits, method, note}                                                                                                                    |
| POST              | /admin/adjustments                                                    | {studentId, amountCredits (±), reason}                                                                                                                      |
| GET               | /admin/reports/sales, /topups, /balances, /reconciliation, /dashboard | ?from&to; ?format=csv. Sales has the totals by day, item and category                                                                                       |
| GET               | /admin/audit-logs                                                     | filter by actor, action, entity, date                                                                                                                       |
| GET, PUT          | /admin/settings                                                       |                                                                                                                                                             |
| GET, POST, DELETE | /admin/kiosk-devices, /admin/kiosk-devices/:id                        | registering returns the device key once                                                                                                                     |

## B8. Front-end screens

| App        | Screens                                                                                                                                                                                                                                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POS        | Sign-in → main screen (menu grid left; cart and student panel right; scan field always focused) → PIN pad overlay → paid / declined result → today's orders → void dialog                                                                                                                                                                          |
| Parent app | Initial setup or forgotten-password recovery → open the emailed link → set password at /reset-password → sign in. After sign-in → children list (balance cards) → child detail (balance, today's spending, transactions by day, controls, lock card) → top-up (amount → QR with countdown → success) → requests → notifications → account settings |
| Kiosk      | Idle "Scan your card" → PIN pad → home (balance, today's spending, last 10 purchases, request status) → request credits (amount buttons, note) → confirmation → auto sign-out                                                                                                                                                                      |
| Admin page | Dashboard → students (list, import, detail with cards, PIN, parents, wallet history) → card printing → staff users → menu → cash top-up → unmatched payments → top-ups to review → refunds and adjustments → reports → audit log → settings → kiosk devices. The sidebar shows only the sections the signed-in role may use.                       |

## B9. Background jobs (cron)

| Job               | Schedule     | Action                                                                                        |
| ----------------- | ------------ | --------------------------------------------------------------------------------------------- |
| Expire top-ups    | every minute | PENDING past expiresAt → EXPIRED; push SSE event                                              |
| Expire requests   | hourly       | PENDING or APPROVED older than 7 days → EXPIRED                                               |
| Consistency check | daily 02:00  | compare each wallet's balance with the sum of its ledger; log and email the admin on mismatch |

## B10. Seed data for development and demo

1 council admin, 1 accountant, 1 cafeteria manager, 2 cashiers; 3 parents; 5 students in 2 classes (one student with two parents, one parent with two children); 4 categories and 15 menu items (e.g. Cơm gà 30 credits, Bánh mì 15, Sữa đậu nành 8, Nước suối 5); 1 kiosk device; past orders and top-ups so the reports have data; printed demo cards for the 5 students.

## B11. Testing strategy

- **Unit (Jest):** wallet and ledger rules, PIN lockout, POS charge rules (daily limit, PIN threshold), payment-code generation, reading the SePay payload, and the admin routes on a faked database.
- **API end-to-end (Supertest, test database):** full flows for UC-04, UC-08, UC-09, UC-11 with UC-06, and UC-15; the webhook (match, duplicate, amount mismatch, no code, out transfer); low-balance alerts; permission tests that each role gets 403 outside its column of the matrix.
- **Concurrency:** fire 20 parallel charges at one wallet; assert the balance never goes negative and equals the ledger sum.
- **Front-end (Playwright):** every screen of the four apps, on the in-browser mock API. These do not prove a rule the server owns.
- **Acceptance:** run the demo script (B13) end to end before each milestone review.

## B12. Team split

The split follows module ownership so people rarely edit the same files.

| Person                | Owns                                                                                                                                                                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BE-1 · Lê Đức Anh     | Monorepo, Docker Compose and CI; wallet and ledger service; top-ups (SePay webhook, VietQR, SSE), cash top-ups, unmatched payments, refunds and adjustments; demo deployment                                                                        |
| BE-2 · Đỗ Huy Du      | POS lookup / charge / void with idempotency; kiosk sessions and devices; credit requests; concurrency, end-to-end and load tests                                                                                                                    |
| BE-3 · Trần Đức Nam   | Auth, users and roles, role-check middleware, preset parent password setup and sign-in; Swagger setup and API conventions; parental controls, daily limit and PIN checks; parent API; reports (sales, top-ups, balances, reconciliation, dashboard) |
| BE-4 · Đặng Xuân Bách | Admin API (students, cards, PINs, parent accounts, staff users, menu, settings, kiosk devices) and the admin page; notifications (in-app, email); audit log and consistency check; seed data                                                        |
| FE-1 · Lê Đình Vĩnh   | packages/ui and api-client, parent app, kiosk app                                                                                                                                                                                                   |
| FE-2 · Hoàng Anh      | POS app; admin reports and dashboard screens with BE-4                                                                                                                                                                                              |

BE-4 builds the admin page, the largest front-end; FE-2 helps with its reports and dashboard screens in Sprint 3.

## B13. Milestones

The plan runs over weeks 9–16 of the semester: a preparation week, three 2-week sprints and a final demo week. The sprint plan sheet breaks each sprint into tasks with owners and story points.

| Sprint                 | Weeks | Deliverables                                                                                                                                                                                                             |
| ---------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Preparation            | 9     | Monorepo, Docker Compose, CI; Prisma schema and first migration; Swagger and API conventions; seed data; ui package and api-client; POS main screen on mock data; SRS v1 submitted                                       |
| 1 — Pay at the counter | 10–11 | Auth and roles; wallet and ledger; POS lookup / charge / void; students, cards, PINs, parent accounts, staff and menu in admin; cash top-ups; concurrency test; sign-in screens; POS usable end to end with cash top-ups |
| 2 — Money in           | 12–13 | Top-ups, SePay webhook, SSE; parental controls; parent app (children, transactions, top-up, controls); kiosk and credit requests; notifications; staff, kiosk devices and settings in admin; POS polish                  |
| 3 — Control and polish | 14–15 | Unmatched payments, refunds, adjustments, reports, audit log, consistency check; end-to-end, load and Playwright tests; deployment; feature freeze from mid-week 15                                                      |
| Final demo             | 16    | Demo rehearsal, slides and final report; live demo                                                                                                                                                                       |

**Demo script (about 8 minutes):**

1. Admin: show the students and print a card.
2. Parent: sign in, set a daily limit of 40 credits and a low-balance alert at 20.
3. Parent: top up 100 credits → simulate the transfer → the screen flips to Success; the receipt arrives in Mailpit.
4. POS: scan the card, buy Cơm gà (30) + Nước suối (5) → paid; try another 30 → declined, "Daily limit reached".
5. Kiosk: scan + PIN → balance and purchases → ask for 50 credits.
6. Parent: notification → approve → pay → the kiosk shows the new balance.
7. Accountant: simulate a transfer with no code → it appears under unmatched payments → assign it to a student.
8. Admin: reports and the audit log showing every staff action above.

## B14. Decisions made while writing this spec

These weren't discussed explicitly; they are proposals the team can change:

- Students have no accounts; card + PIN is their only interface.
- PIN threshold 50 credits; PIN lockout after 5 attempts for 15 minutes.
- Top-ups a parent starts are 10–2,000 credits; pending top-ups expire after 30 minutes, but late payments are still credited.
- Up to two parents per student (FR-FAM-03). See FR-FAM-01 for how the school creates a parent account.
- Notifications in the app plus email, not web push (unreliable for PWAs on iPhone).
- Same-day voids only; later corrections are accountant adjustments.
- Kiosk devices must be registered; the kiosk screen signs out after 30 seconds idle.
- At most 3 credit requests per student per day; requests expire after 7 days.
- Vietnamese user interface; this document in English.
- Weeks 9–16: a preparation week, three 2-week sprints and a final demo week (see B13).
