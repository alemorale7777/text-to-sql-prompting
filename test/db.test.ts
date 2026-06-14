import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');

const TABLES = ['plans', 'users', 'subscriptions', 'invoices', 'events'] as const;

describe('schema + seed build an in-memory DB', () => {
  let db: DatabaseSync;

  beforeAll(() => {
    // Build into an in-memory DB by exec-ing both .sql files — no file artifact,
    // and independent of whether `npm run build:db` has run.
    db = new DatabaseSync(':memory:');
    db.exec(readFileSync(join(dataDir, 'schema.sql'), 'utf8'));
    db.exec(readFileSync(join(dataDir, 'seed.sql'), 'utf8'));
  });

  afterAll(() => {
    db.close();
  });

  it.each(TABLES)('table %s exists and has rows', (table) => {
    const existence = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .get(table) as { name: string } | undefined;
    expect(existence?.name).toBe(table);

    const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
    expect(n).toBeGreaterThan(0);
  });
});
