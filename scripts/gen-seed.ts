/**
 * Deterministic generator for data/seed.sql.
 *
 * Run with: npx tsx scripts/gen-seed.ts
 *
 * Uses a fixed seeded PRNG so the output is byte-stable across runs. The
 * generated seed.sql is committed; this script is kept so the dataset can be
 * regenerated or extended reproducibly. No Math.random, no Date.now.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// --- Deterministic PRNG (mulberry32) -------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20260613);
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;
const randint = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));

function sqlStr(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

// Date helpers operating on plain YYYY-MM-DD strings (UTC, no TZ drift).
const DAY_MS = 86_400_000;
function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`).getTime() + days * DAY_MS;
  return new Date(d).toISOString().slice(0, 10);
}
function daysBetween(a: string, b: string): number {
  return Math.round(
    (new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / DAY_MS,
  );
}

// --- Plans (5) -----------------------------------------------------------
interface Plan { id: number; name: string; priceCents: number; interval: 'month' | 'year'; }
const plans: Plan[] = [
  { id: 1, name: 'Free', priceCents: 0, interval: 'month' },
  { id: 2, name: 'Starter', priceCents: 1900, interval: 'month' },
  { id: 3, name: 'Pro', priceCents: 4900, interval: 'month' },
  { id: 4, name: 'Business', priceCents: 9900, interval: 'month' },
  { id: 5, name: 'Enterprise', priceCents: 99000, interval: 'year' },
];

// --- Users (40) ----------------------------------------------------------
const COUNTRIES = ['US', 'GB', 'CA', 'DE', 'AU'] as const;
const FIRST = [
  'Ava', 'Liam', 'Mia', 'Noah', 'Emma', 'Ethan', 'Olivia', 'Lucas', 'Sofia', 'Mason',
  'Isla', 'Leo', 'Aria', 'Kai', 'Zoe', 'Owen', 'Maya', 'Finn', 'Nora', 'Eli',
  'Ivy', 'Hugo', 'Ada', 'Theo', 'Luna', 'Jack', 'Elsie', 'Max', 'Clara', 'Sam',
  'Ruby', 'Felix', 'Iris', 'Otto', 'Greta', 'Cole', 'Nina', 'Reid', 'Tess', 'Wren',
];
const LAST = [
  'Carter', 'Singh', 'Brown', 'Muller', 'Walsh', 'Nguyen', 'Davis', 'Khan', 'Rossi', 'Park',
  'Lopez', 'Stein', 'Hughes', 'Tanaka', 'Adams', 'Petrov', 'Reyes', 'Olsen', 'Fischer', 'Wood',
];

interface User { id: number; email: string; name: string; country: string; createdAt: string; }
const users: User[] = [];
const SIGNUP_START = '2025-01-05';
for (let i = 1; i <= 40; i++) {
  const first = FIRST[(i - 1) % FIRST.length]!;
  const last = LAST[(i - 1) % LAST.length]!;
  const name = `${first} ${last}`;
  const email = `${first.toLowerCase()}.${last.toLowerCase()}${i}@example.com`;
  // Spread signups across ~14 months so date filters are interesting.
  const createdAt = addDays(SIGNUP_START, randint(0, 430));
  users.push({ id: i, email, name, country: pick(COUNTRIES), createdAt });
}

// --- Subscriptions (one per user, ~40) -----------------------------------
interface Sub {
  id: number; userId: number; planId: number;
  status: 'active' | 'canceled' | 'trialing'; startedAt: string; canceledAt: string | null;
}
const subs: Sub[] = [];
let subId = 1;
for (const u of users) {
  // Most users paid; a few on Free. Bias toward paid tiers for richer aggregates.
  const planId = pick([1, 2, 2, 3, 3, 3, 4, 4, 5]);
  const startedAt = addDays(u.createdAt, randint(0, 20));
  const roll = rand();
  let status: Sub['status'];
  let canceledAt: string | null = null;
  if (roll < 0.55) {
    status = 'active';
  } else if (roll < 0.85) {
    status = 'canceled';
    canceledAt = addDays(startedAt, randint(20, 300));
  } else {
    status = 'trialing';
  }
  subs.push({ id: subId++, userId: u.id, planId, status, startedAt, canceledAt });
}

// --- Invoices (~120) -----------------------------------------------------
interface Invoice {
  id: number; userId: number; amountCents: number;
  status: 'paid' | 'open' | 'void'; issuedAt: string; paidAt: string | null;
}
const invoices: Invoice[] = [];
let invId = 1;
const planById = new Map(plans.map((p) => [p.id, p]));
for (const s of subs) {
  const plan = planById.get(s.planId)!;
  if (plan.priceCents === 0) continue; // Free plan generates no invoices.
  // End of the billing window: cancellation date, or a fixed "today" anchor.
  const ANCHOR = '2026-06-01';
  const end = s.canceledAt && s.canceledAt < ANCHOR ? s.canceledAt : ANCHOR;
  const span = Math.max(0, daysBetween(s.startedAt, end));
  const step = plan.interval === 'year' ? 365 : 30;
  const cycles = Math.min(6, Math.max(1, Math.floor(span / step) + 1));
  for (let c = 0; c < cycles; c++) {
    const issuedAt = addDays(s.startedAt, c * step);
    if (issuedAt > ANCHOR) break;
    const roll = rand();
    let status: Invoice['status'];
    let paidAt: string | null = null;
    if (roll < 0.78) {
      status = 'paid';
      paidAt = addDays(issuedAt, randint(0, 12));
    } else if (roll < 0.95) {
      status = 'open';
    } else {
      status = 'void';
    }
    invoices.push({
      id: invId++, userId: s.userId, amountCents: plan.priceCents, status, issuedAt, paidAt,
    });
  }
}

// --- Events (~300) -------------------------------------------------------
const EVENT_TYPES = ['login', 'export', 'invite', 'upgrade', 'api_call'] as const;
interface Evt { id: number; userId: number; type: string; createdAt: string; }
const events: Evt[] = [];
let evtId = 1;
const TARGET_EVENTS = 300;
while (events.length < TARGET_EVENTS) {
  const u = pick(users);
  // Events occur after signup, biased toward 'login'/'api_call'.
  const type = pick(['login', 'login', 'login', 'api_call', 'api_call', 'export', 'invite', 'upgrade']);
  const createdAt = addDays(u.createdAt, randint(1, 420));
  if (createdAt > '2026-06-12') continue;
  events.push({ id: evtId++, userId: u.id, type, createdAt });
}

// --- Emit seed.sql -------------------------------------------------------
const lines: string[] = [];
lines.push('-- GENERATED by scripts/gen-seed.ts — do not edit by hand.');
lines.push('-- Deterministic (seeded PRNG); regenerate with: npx tsx scripts/gen-seed.ts');
lines.push('');
lines.push('BEGIN TRANSACTION;');
lines.push('');

lines.push('-- plans');
for (const p of plans) {
  lines.push(
    `INSERT INTO plans (id, name, price_cents, interval) VALUES ` +
      `(${p.id}, ${sqlStr(p.name)}, ${p.priceCents}, ${sqlStr(p.interval)});`,
  );
}
lines.push('');

lines.push('-- users');
for (const u of users) {
  lines.push(
    `INSERT INTO users (id, email, name, country, created_at) VALUES ` +
      `(${u.id}, ${sqlStr(u.email)}, ${sqlStr(u.name)}, ${sqlStr(u.country)}, ${sqlStr(u.createdAt)});`,
  );
}
lines.push('');

lines.push('-- subscriptions');
for (const s of subs) {
  lines.push(
    `INSERT INTO subscriptions (id, user_id, plan_id, status, started_at, canceled_at) VALUES ` +
      `(${s.id}, ${s.userId}, ${s.planId}, ${sqlStr(s.status)}, ${sqlStr(s.startedAt)}, ${
        s.canceledAt ? sqlStr(s.canceledAt) : 'NULL'
      });`,
  );
}
lines.push('');

lines.push('-- invoices');
for (const inv of invoices) {
  lines.push(
    `INSERT INTO invoices (id, user_id, amount_cents, status, issued_at, paid_at) VALUES ` +
      `(${inv.id}, ${inv.userId}, ${inv.amountCents}, ${sqlStr(inv.status)}, ${sqlStr(inv.issuedAt)}, ${
        inv.paidAt ? sqlStr(inv.paidAt) : 'NULL'
      });`,
  );
}
lines.push('');

lines.push('-- events');
for (const e of events) {
  lines.push(
    `INSERT INTO events (id, user_id, type, created_at) VALUES ` +
      `(${e.id}, ${e.userId}, ${sqlStr(e.type)}, ${sqlStr(e.createdAt)});`,
  );
}
lines.push('');
lines.push('COMMIT;');
lines.push('');

writeFileSync(join(__dirname, '..', 'data', 'seed.sql'), lines.join('\n'), 'utf8');
console.log(
  `seed.sql: ${plans.length} plans, ${users.length} users, ${subs.length} subscriptions, ` +
    `${invoices.length} invoices, ${events.length} events`,
);
