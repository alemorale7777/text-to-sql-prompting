import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MockLlm } from '../src/llm.js';
import { makeTextToSqlTask } from '../src/tasks/textToSql.js';
import { schema } from '../src/strategies/schema.js';
import type { QuestionItem } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const dbPath = join(dataDir, 'saas.sqlite');
const questions: QuestionItem[] = JSON.parse(readFileSync(join(dataDir, 'questions.json'), 'utf8'));
const task = makeTextToSqlTask(dbPath, questions);
const item = questions.find((q) => q.id === 'q02')!;

describe('schema (schema-grounded) strategy', () => {
  it('includes the full schema DDL in the prompt', async () => {
    const mock = new MockLlm(['```sql\nSELECT 1;\n```']);
    await schema.generate(item, task, mock);
    const prompt = mock.calls[0]!.system + '\n' + mock.calls[0]!.user;
    // Every table's CREATE TABLE must reach the model.
    for (const t of ['plans', 'users', 'subscriptions', 'invoices', 'events']) {
      expect(prompt).toContain(`CREATE TABLE ${t}`);
    }
  });

  it('still emits dialect instructions and the question', async () => {
    const mock = new MockLlm(['```sql\nSELECT 1;\n```']);
    await schema.generate(item, task, mock);
    const { system, user } = mock.calls[0]!;
    expect(system.toLowerCase()).toContain('sqlite');
    expect(user).toContain(item.question);
  });

  it('returns extracted SQL, attempts=1', async () => {
    const mock = new MockLlm(["```sql\nSELECT email FROM users WHERE country = 'CA';\n```"]);
    const res = await schema.generate(item, task, mock);
    expect(res.sql).toBe("SELECT email FROM users WHERE country = 'CA';");
    expect(res.attempts).toBe(1);
    expect(mock.calls).toHaveLength(1);
  });
});
