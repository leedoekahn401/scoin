// Fake SePay: sends a money-in webhook to the local API, exactly as SePay would (docs/sepay-setup.md).
//   pnpm sepay:fake SC11035056 50000      → pays that top-up
//   pnpm sepay:fake - 150000 "chuyen tien" → transfer without a code → unmatched (FR-TOP-06)
import { loadEnvFile } from 'node:process';

loadEnvFile(new URL('../apps/api/.env', import.meta.url));

const [code, amount, text] = process.argv.slice(2);
const amountVnd = Number(amount);
if (!code || !Number.isInteger(amountVnd) || amountVnd <= 0) {
  console.error('Usage: pnpm sepay:fake <SC########|-> <amountVnd> [content]');
  process.exit(1);
}

const paymentCode = code === '-' ? null : code;
const content = text ?? (paymentCode ? `${paymentCode} nap tien` : 'chuyen tien');
// SePay sends Vietnam local time as "YYYY-MM-DD HH:mm:ss".
const transactionDate = new Date()
  .toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
  .slice(0, 19);
// A fresh id per run; the API ignores an id it has already seen (NFR-REL-03).
const id = Date.now();

const url = `http://localhost:${process.env.PORT ?? 4000}/api/v1/webhooks/sepay`;
const res = await fetch(url, {
  method: 'POST',
  headers: {
    Authorization: `Apikey ${process.env.SEPAY_WEBHOOK_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    id,
    gateway: process.env.SCHOOL_BANK_NAME ?? 'MBBank',
    transactionDate,
    accountNumber: process.env.SCHOOL_BANK_ACCOUNT ?? '0000000000',
    code: paymentCode,
    content,
    transferType: 'in',
    transferAmount: amountVnd,
    accumulated: amountVnd,
    subAccount: null,
    referenceCode: `FT${id}`,
    description: `BankAPINotify ${content}`,
  }),
});

console.log(`SePay #${id} → ${res.status} ${await res.text()}`);
if (!res.ok) process.exit(1);
