import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MockLlm } from '../src/llm.js';
import { makeTextToSqlTask } from '../src/tasks/textToSql.js';
import { selfConsistency } from '../src/strategies/selfConsistency.js';
import type { QuestionItem } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const dbPath = join(dataDir, 'saas.sqlite');
const questions: QuestionItem[] = JSON.parse(readFileSync(join(dataDir, 'questions.json'), 'utf8'));
const task = makeTextToSqlTask(dbPath, questions);
const item = questions.find((q) => q.id === 'q01')!; // total user count

// Two SQLs that produce the SAME result set (group A = majority) and one that
// produces a different result set (group B = minority).
const A1 = '```sql\nSELECT COUNT(*) AS n FROM users;\n```';
const A2 = '```sql\nSELECT COUNT(id) AS n FROM users;\n```';
const B = "```sql\nSELECT COUNT(*) AS n FROM users WHERE country = 'CA';\n```";

describe('selfConsistency strategy', () => {
  it('returns the SQL from the largest result-equivalent group (majority vote)', async () => {
    const mock = new MockLlm([A1, A2, B]);
    const res = await selfConsistency.generate(item, task, mock, { samples: 3 });
    // The winning SQL must produce result set A (total user count = 40), not B.
    const exec = task.execute(res.sql);
    expect(exec.ok).toBe(true);
    if (exec.ok) {
      expect(exec.rows).toEqual([[40]]);
    }
    expect(res.attempts).toBe(3);
    expect(mock.calls).toHaveLength(3);
  });

  it('samples at a temperature > 0 to diversify candidates', async () => {
    const mock = new MockLlm([A1, A2, A1]);
    await selfConsistency.generate(item, task, mock, { samples: 3 });
    for (const call of mock.calls) {
      expect(call.temperature).toBeGreaterThan(0);
    }
  });

  it('ignores invalid candidates and still votes among the valid ones', async () => {
    const INVALID = '```sql\nSELECT FROM nope;\n```';
    const mock = new MockLlm([INVALID, A1, A2]);
    const res = await selfConsistency.generate(item, task, mock, { samples: 3 });
    const exec = task.execute(res.sql);
    expect(exec.ok).toBe(true);
    if (exec.ok) expect(exec.rows).toEqual([[40]]);
    expect(res.attempts).toBe(3); // attempts counts all samples drawn
  });

  it('sums usage across all N samples', async () => {
    const mock = new MockLlm([A1, A2, B]);
    const res = await selfConsistency.generate(item, task, mock, { samples: 3 });
    expect(res.usage.inputTokens).toBe(300);
    expect(res.usage.outputTokens).toBe(60);
  });
});
