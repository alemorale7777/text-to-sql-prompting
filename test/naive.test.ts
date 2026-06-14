import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MockLlm } from '../src/llm.js';
import { makeTextToSqlTask } from '../src/tasks/textToSql.js';
import { naive } from '../src/strategies/naive.js';
import type { QuestionItem } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const dbPath = join(dataDir, 'saas.sqlite');
const questions: QuestionItem[] = JSON.parse(readFileSync(join(dataDir, 'questions.json'), 'utf8'));
const task = makeTextToSqlTask(dbPath, questions);
const item = questions.find((q) => q.id === 'q02')!;

describe('naive (zero-shot) strategy', () => {
  it('returns the SQL from a fenced block, attempts=1, single LLM call', async () => {
    const mock = new MockLlm(['```sql\nSELECT email FROM users WHERE country = \'CA\';\n```']);
    const res = await naive.generate(item, task, mock);
    expect(res.sql).toBe("SELECT email FROM users WHERE country = 'CA';");
    expect(res.attempts).toBe(1);
    expect(mock.calls).toHaveLength(1);
  });

  it('sends the question in the user prompt but does NOT leak the schema (zero-shot)', async () => {
    const mock = new MockLlm(['```sql\nSELECT 1;\n```']);
    await naive.generate(item, task, mock);
    const { system, user } = mock.calls[0]!;
    expect(user).toContain(item.question);
    // Zero-shot: no schema DDL anywhere in the prompt.
    expect(system).not.toContain('CREATE TABLE');
    expect(user).not.toContain('CREATE TABLE');
  });

  it('sums usage from the single call', async () => {
    const mock = new MockLlm(['```sql\nSELECT 1;\n```']);
    const res = await naive.generate(item, task, mock);
    expect(res.usage.inputTokens).toBeGreaterThan(0);
    expect(res.usage.outputTokens).toBeGreaterThan(0);
    expect(res.usage.usd).toBeGreaterThan(0);
  });
});
