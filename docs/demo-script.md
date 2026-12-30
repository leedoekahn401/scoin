# Demo script (about 8 minutes, SRS B13)

Accounts, card codes and PINs: `apps/api/prisma/seed/README.md`.

Before the demo:

- Run `pnpm db:reset`. It deletes everything in the database that `apps/api/.env` points to.
  Khang (7A1) then starts with no daily limit and no low-balance alert, so step 2 has something
  to save.
- Print Khang's card: the kiosk reads a card with a scanner or the camera and has no code field.
- Keep a terminal open in the repo on the machine that runs the API. Bank transfers are simulated
  (SRS C-02) with `pnpm sepay:fake`, which sends SePay's webhook to that API.

1. **Admin** — sign in as `admin@schoolcoin.local`; show the students and print Khang's card.
2. **Parent** — sign in as `parent.an@schoolcoin.local`; turn on Khang's daily limit at 40 credits
   and the low-balance alert at 20, then save.
3. **Parent** — top up 100 credits → run `pnpm sepay:fake <code> 100000` with the code shown under
   _Nội dung chuyển khoản_ → the screen flips to Success; the receipt arrives in Mailpit
   (http://localhost:8025, on the API machine).
4. **POS** — sign in as `cashier1`; scan Khang's card, buy Cơm gà (30) + Nước suối (5) → paid;
   scan the card again and try another Cơm gà (30) → declined, _Đã đạt hạn mức ngày: hôm nay chỉ
   còn 5 xu._
5. **Kiosk** — scan Khang's card + PIN → balance and purchases → ask for 50 credits.
6. **Parent** — notification → approve → run `pnpm sepay:fake <new code> 50000` → at the kiosk, scan
   the card + PIN again (it signs out after 30 seconds idle) → it shows the new balance.
7. **Accountant** — sign in to the admin app as `accountant@schoolcoin.local`; run
   `pnpm sepay:fake - 250000 "chuyen tien an trua"` (no code) → it appears under unmatched payments
   → assign it to a student.
8. **Admin** — sign in as `admin@schoolcoin.local` again (accountants cannot open the audit log);
   show the reports, then the audit log with the sale from step 4 and the assignment from step 7.
   Printing a card and declined orders are not logged.
