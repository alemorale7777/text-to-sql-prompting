/**
 * Builds data/saas.sqlite from data/schema.sql + data/seed.sql.
 *
 * Idempotent: deletes any existing DB file first, then recreates it.
 * Uses Node's built-in node:sqlite (DatabaseSync) — no native build step.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');

const dbPath = join(dataDir, 'saas.sqlite');
const schemaSql = readFileSync(join(dataDir, 'schema.sql'), 'utf8');
const seedSql = readFileSync(join(dataDir, 'seed.sql'), 'utf8');

// Drop the file so the build is fully deterministic / idempotent.
rmSync(dbPath, { force: true });

const db = new DatabaseSync(dbPath);
try {
  db.exec(schemaSql);
  db.exec(seedSql);

  const tables = ['plans', 'users', 'subscriptions', 'invoices', 'events'];
  for (const table of tables) {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
    console.log(`  ${table.padEnd(14)} ${row.n} rows`);
  }
  console.log(`Built ${dbPath}`);
} finally {
  db.close();
}
