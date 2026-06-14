import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MockLlm } from '../src/llm.js';
import { makeTextToSqlTask } from '../src/tasks/textToSql.js';
import { decompose } from '../src/strategies/decompose.js';
import type { QuestionItem } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const dbPath = join(dataDir, 'saas.sqlite');
const questions: QuestionItem[] = JSON.parse(readFileSync(join(dataDir, 'questions.json'), 'utf8'));
const task = makeTextToSqlTask(dbPath, questions);
const item = questions.find((q) => q.id === 'q06')!;

describe('decompose (chain-of-thought) strategy', () => {
  it('extracts ONLY the final SQL block, discarding the reasoning prose', async () => {
    const reasoning = [
      'Plan:',
      '1. Tables: users.',
      '2. Joins: none.',
      '3. Filters: none.',
      '4. Grouping: GROUP BY country with COUNT(*).',
      '5. Projection: country, count, ORDER BY count DESC.',
      '',
      '```sql',
      'SELECT country, COUNT(*) AS n FROM users GROUP BY country ORDER BY n DESC;',
      '```',
    ].join('\n');
    const mock = new MockLlm([reasoning]);
    const res = await decompose.generate(item, task, mock);
    expect(res.sql).toBe('SELECT country, COUNT(*) AS n FROM users GROUP BY country ORDER BY n DESC;');
    expect(res.sql).not.toContain('Plan:');
    expect(res.attempts).toBe(1);
  });

  it('instructs the model to reason step by step and grounds on schema + examples', async () => {
    const mock = new MockLlm(['```sql\nSELECT 1;\n```']);
    await decompose.generate(item, task, mock);
    const system = mock.calls[0]!.system.toLowerCase();
    expect(system).toContain('step by step');
    expect(system).toContain('tables');
    expect(system).toContain('joins');
    expect(mock.calls[0]!.system).toContain('CREATE TABLE users');
  });
});
