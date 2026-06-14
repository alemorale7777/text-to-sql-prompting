import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MockLlm } from '../src/llm.js';
import { makeTextToSqlTask } from '../src/tasks/textToSql.js';
import { agent } from '../src/strategies/agent.js';
import type { QuestionItem } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const dbPath = join(dataDir, 'saas.sqlite');
const questions: QuestionItem[] = JSON.parse(readFileSync(join(dataDir, 'questions.json'), 'utf8'));
const task = makeTextToSqlTask(dbPath, questions);
const item = questions.find((q) => q.id === 'q02')!; // emails of CA users

const VALID = "```sql\nSELECT email FROM users WHERE country = 'CA';\n```";
const INVALID = "```sql\nSELECT email FROM nope WHERE country = 'CA';\n```";
// Verification reply that approves without changing the SQL.
const APPROVE = 'Looks correct: it selects emails filtered to country CA. LGTM.';

describe('agent strategy (compose winners + verify)', () => {
  it('end-to-end: valid first gen, then a verification pass — returns SQL, attempts>=1', async () => {
    // gen (valid) -> verify (approve, no change)
    const mock = new MockLlm([VALID, APPROVE]);
    const res = await agent.generate(item, task, mock);
    expect(res.sql).toBe("SELECT email FROM users WHERE country = 'CA';");
    expect(res.attempts).toBeGreaterThanOrEqual(1);
    // The agent must execute cleanly.
    const exec = task.execute(res.sql);
    expect(exec.ok).toBe(true);
  });

  it('reuses the self-correct loop: repairs an invalid first gen before verifying', async () => {
    // gen (invalid) -> repair (valid) -> verify (approve)
    const mock = new MockLlm([INVALID, VALID, APPROVE]);
    const res = await agent.generate(item, task, mock);
    expect(res.sql).toBe("SELECT email FROM users WHERE country = 'CA';");
    // 2 generations in the repair loop + 1 verification = 3 calls.
    expect(res.attempts).toBe(3);
    expect(mock.calls).toHaveLength(3);
  });

  it('respects the attempt budget (does not loop unbounded)', async () => {
    // All generations invalid; verification still runs once at the end.
    const mock = new MockLlm([INVALID, INVALID, INVALID, INVALID, INVALID]);
    const res = await agent.generate(item, task, mock, { maxAttempts: 3 });
    // <= 3 repair generations + 1 verification.
    expect(res.attempts).toBeLessThanOrEqual(4);
    expect(typeof res.sql).toBe('string');
  });

  it('applies a verifier-proposed correction when it executes cleanly', async () => {
    // gen returns a valid-but-suspect query; verifier proposes a revised query.
    const SUSPECT = "```sql\nSELECT email FROM users WHERE country = 'US';\n```";
    const REVISED = "Should be CA, not US.\n```sql\nSELECT email FROM users WHERE country = 'CA';\n```";
    const mock = new MockLlm([SUSPECT, REVISED]);
    const res = await agent.generate(item, task, mock);
    expect(res.sql).toBe("SELECT email FROM users WHERE country = 'CA';");
  });

  it('sums usage across the generation and verification calls', async () => {
    const mock = new MockLlm([VALID, APPROVE]);
    const res = await agent.generate(item, task, mock);
    // 1 gen + 1 verify = 2 calls * (100 in / 20 out).
    expect(res.usage.inputTokens).toBe(200);
    expect(res.usage.outputTokens).toBe(40);
  });
});
