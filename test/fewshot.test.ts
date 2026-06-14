import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MockLlm } from '../src/llm.js';
import { makeTextToSqlTask } from '../src/tasks/textToSql.js';
import { fewshot, selectExemplars } from '../src/strategies/fewshot.js';
import type { QuestionItem } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const dbPath = join(dataDir, 'saas.sqlite');
const questions: QuestionItem[] = JSON.parse(readFileSync(join(dataDir, 'questions.json'), 'utf8'));
const task = makeTextToSqlTask(dbPath, questions);

function ex(id: string, question: string): QuestionItem {
  return { id, question, goldSql: `SELECT '${id}';`, difficulty: 'simple', isExemplar: true };
}

describe('selectExemplars — lexical-similarity selection', () => {
  it('ranks an obviously related exemplar above an unrelated one', () => {
    const pool: QuestionItem[] = [
      ex('rel', 'How many users are in Canada by country?'),
      ex('unrel', 'What is the average invoice amount paid last year?'),
    ];
    const picked = selectExemplars('How many users are there per country?', pool, 1);
    expect(picked).toHaveLength(1);
    expect(picked[0]!.id).toBe('rel');
  });

  it('is deterministic and clamps k to the pool size', () => {
    const pool = [ex('a', 'count users by country'), ex('b', 'total paid invoices')];
    const a = selectExemplars('count users per country', pool, 5);
    const b = selectExemplars('count users per country', pool, 5);
    expect(a.map((x) => x.id)).toEqual(b.map((x) => x.id));
    expect(a).toHaveLength(2);
    expect(a[0]!.id).toBe('a');
  });

  it('returns an empty array for k<=0 or an empty pool', () => {
    expect(selectExemplars('anything', [], 3)).toEqual([]);
    expect(selectExemplars('anything', [ex('a', 'foo')], 0)).toEqual([]);
  });
});

describe('fewshot strategy', () => {
  it('puts the selected exemplars (question + SQL) into the prompt', async () => {
    const mock = new MockLlm(['```sql\nSELECT 1;\n```']);
    // q06 asks about users per country — a join/group question; the exemplar pool
    // contains q17/q20/q24 (join exemplars) which should surface.
    const item = questions.find((q) => q.id === 'q06')!;
    await fewshot.generate(item, task, mock);
    const prompt = mock.calls[0]!.system;

    const picked = selectExemplars(item.question, task.exemplars(), 3);
    expect(picked.length).toBeGreaterThan(0);
    for (const p of picked) {
      expect(prompt).toContain(p.question);
      expect(prompt).toContain(p.goldSql.trim());
    }
  });

  it('still grounds on the schema and returns extracted SQL, attempts=1', async () => {
    const mock = new MockLlm(['```sql\nSELECT 42;\n```']);
    const item = questions.find((q) => q.id === 'q02')!;
    const res = await fewshot.generate(item, task, mock);
    expect(mock.calls[0]!.system).toContain('CREATE TABLE users');
    expect(res.sql).toBe('SELECT 42;');
    expect(res.attempts).toBe(1);
  });
});
