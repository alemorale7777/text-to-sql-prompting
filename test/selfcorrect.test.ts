import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MockLlm } from '../src/llm.js';
import { makeTextToSqlTask } from '../src/tasks/textToSql.js';
import { selfCorrect } from '../src/strategies/selfCorrect.js';
import type { QuestionItem } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const dbPath = join(dataDir, 'saas.sqlite');
const questions: QuestionItem[] = JSON.parse(readFileSync(join(dataDir, 'questions.json'), 'utf8'));
const task = makeTextToSqlTask(dbPath, questions);
const item = questions.find((q) => q.id === 'q02')!; // emails of CA users

const VALID = "```sql\nSELECT email FROM users WHERE country = 'CA';\n```";
const INVALID = '```sql\nSELECT email FROM nope WHERE country = \'CA\';\n```';

describe('selfCorrect strategy', () => {
  it('repairs an invalid first attempt using the DB error, attempts=2', async () => {
    const mock = new MockLlm([INVALID, VALID]);
    const res = await selfCorrect.generate(item, task, mock);
    expect(res.sql).toBe("SELECT email FROM users WHERE country = 'CA';");
    expect(res.attempts).toBe(2);
    expect(mock.calls).toHaveLength(2);
    // The correction turn must feed back BOTH the bad SQL and the DB error.
    const repairUser = mock.calls[1]!.user;
    expect(repairUser).toContain('nope'); // the failing SQL is echoed
    expect(repairUser.toLowerCase()).toMatch(/error|no such table/);
  });

  it('stops immediately when the first attempt is valid, attempts=1 (no wasted call)', async () => {
    const mock = new MockLlm([VALID, INVALID]);
    const res = await selfCorrect.generate(item, task, mock);
    expect(res.sql).toBe("SELECT email FROM users WHERE country = 'CA';");
    expect(res.attempts).toBe(1);
    expect(mock.calls).toHaveLength(1);
  });

  it('gives up after maxAttempts and returns the last candidate, summing usage', async () => {
    const mock = new MockLlm([INVALID, INVALID, INVALID, VALID]);
    const res = await selfCorrect.generate(item, task, mock, { maxAttempts: 3 });
    expect(res.attempts).toBe(3);
    expect(mock.calls).toHaveLength(3);
    // Usage is summed across all 3 generations.
    expect(res.usage.inputTokens).toBe(300);
    expect(res.usage.outputTokens).toBe(60);
  });
});
