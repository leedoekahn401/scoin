// NFR-PERF-01 load test: 20 concurrent "cashiers" loop card lookup → charge against a running API
// until LOAD_SALES sales are done (or LOAD_DURATION seconds pass), then report p50/p95/max per step.
// Exits 1 if any p95 ≥ 1 s or a request fails unexpectedly. It writes real orders: point
// DATABASE_URL and LOAD_BASE_URL at a dev or test database, never production.
//
// Every route allows 300 requests per minute per IP (route.ts DEFAULT_LIMIT) and this script runs
// from one IP, so the default stays under that: 280 sales in one run, on a fresh API process.
//
//   pnpm load:test                                       # defaults below
//   LOAD_CONCURRENCY=20 LOAD_SALES=280 LOAD_BASE_URL=http://localhost:4000/api/v1 pnpm load:test
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const base = process.env.LOAD_BASE_URL ?? 'http://localhost:4000/api/v1';
const concurrency = Number(process.env.LOAD_CONCURRENCY ?? 20);
const sales = Number(process.env.LOAD_SALES ?? 280);
const durationMs = Number(process.env.LOAD_DURATION ?? 60) * 1000;
const P95_LIMIT_MS = 1000;
const username = process.env.LOAD_USER ?? 'cashier1';
const password = process.env.LOAD_PASSWORD ?? 'SchoolCoin@2026'; // seed DEMO_PASSWORD

/** Nearest-rank percentile of an already sorted list. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

async function main() {
  const prisma = new PrismaClient();
  // Cards that can actually buy: active card and student, no daily limit, money in the wallet.
  const cards = await prisma.card.findMany({
    where: {
      status: 'ACTIVE',
      student: { active: true, dailyLimitCredits: null, wallet: { balanceCredits: { gt: 0 } } },
    },
    select: { code: true },
  });
  const item = await prisma.menuItem.findFirst({
    where: { available: true, archived: false, soldOutDate: null },
    orderBy: { priceCredits: 'asc' },
    select: { id: true, name: true, priceCredits: true },
  });
  await prisma.$disconnect();
  if (cards.length === 0 || !item)
    throw new Error('Seed the database first: no usable cards or menu items');

  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: username, password }),
  });
  if (!login.ok) throw new Error(`Login as ${username} failed: ${login.status}`);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` };

  const timings = { lookup: [] as number[], charge: [] as number[] };
  const statuses = new Map<string, number>();
  let unexpected = 0;

  async function timed(step: keyof typeof timings, path: string, body: object) {
    const start = performance.now();
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
    timings[step].push(performance.now() - start);
    const key = `${step} ${res.status}${json?.error?.code ? ` ${json.error.code}` : ''}`;
    statuses.set(key, (statuses.get(key) ?? 0) + 1);
    // An empty wallet is a business answer, not a failure; anything else non-2xx is.
    if (!res.ok && json?.error?.code !== 'INSUFFICIENT_BALANCE') unexpected++;
  }

  const deadline = Date.now() + durationMs;
  let started = 0;
  console.log(
    `Load test → ${base}: ${concurrency} workers, ${sales} sales, ${cards.length} cards, item "${item.name}" (${item.priceCredits} credits)`,
  );
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (started < sales && Date.now() < deadline) {
        const cardCode = cards[started++ % cards.length]!.code;
        await timed('lookup', '/pos/lookup', { cardCode });
        await timed('charge', '/pos/orders', {
          cardCode,
          items: [{ menuItemId: item.id, quantity: 1 }],
          idempotencyKey: randomUUID(),
        });
      }
    }),
  );

  let failed = unexpected > 0;
  for (const [step, list] of Object.entries(timings)) {
    const sorted = [...list].sort((a, b) => a - b);
    const p95 = percentile(sorted, 95);
    const pass = p95 < P95_LIMIT_MS;
    failed ||= !pass;
    console.log(
      `${pass ? '✓' : '✗'} ${step}: n=${sorted.length} p50=${percentile(sorted, 50).toFixed(0)}ms p95=${p95.toFixed(0)}ms max=${(sorted.at(-1) ?? 0).toFixed(0)}ms`,
    );
  }
  for (const [key, n] of [...statuses].sort()) console.log(`  ${key}: ${n}`);
  if (unexpected > 0) console.error(`✗ ${unexpected} unexpected error responses`);
  process.exit(failed ? 1 : 0);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
