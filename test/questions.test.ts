import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { QuestionItem } from '../src/types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');

const questions: QuestionItem[] = JSON.parse(
  readFileSync(join(dataDir, 'questions.json'), 'utf8'),
);

describe('questions.json dataset integrity', () => {
  let db: DatabaseSync;

  beforeAll(() => {
    db = new DatabaseSync(':memory:');
    db.exec(readFileSync(join(dataDir, 'schema.sql'), 'utf8'));
    db.exec(readFileSync(join(dataDir, 'seed.sql'), 'utf8'));
  });

  afterAll(() => {
    db.close();
  });

  it('has roughly 40 questions with the expected difficulty mix', () => {
    expect(questions.length).toBeGreaterThanOrEqual(38);
    const by = (d: string) => questions.filter((q) => q.difficulty === d).length;
    expect(by('simple')).toBeGreaterThanOrEqual(12);
    expect(by('join')).toBeGreaterThanOrEqual(10);
    expect(by('complex')).toBeGreaterThanOrEqual(8);
  });

  it('reserves a few-shot exemplar pool', () => {
    const exemplars = questions.filter((q) => q.isExemplar === true).length;
    expect(exemplars).toBeGreaterThanOrEqual(6);
    expect(exemplars).toBeLessThanOrEqual(12);
  });

  it('has unique, well-formed ids and non-empty fields', () => {
    const ids = new Set<string>();
    for (const q of questions) {
      expect(q.id, `id present`).toBeTruthy();
      expect(ids.has(q.id), `duplicate id ${q.id}`).toBe(false);
      ids.add(q.id);
      expect(q.question.trim().length, `question text for ${q.id}`).toBeGreaterThan(0);
      expect(q.goldSql.trim().length, `goldSql for ${q.id}`).toBeGreaterThan(0);
      expect(['simple', 'join', 'complex']).toContain(q.difficulty);
    }
  });

  it.each(questions.map((q) => [q.id, q] as const))(
    'gold SQL for %s executes and returns a defined row set',
    (_id, q) => {
      let rows: unknown[];
      expect(() => {
        rows = db.prepare(q.goldSql).all();
      }, `gold SQL for ${q.id} should execute without error:\n${q.goldSql}`).not.toThrow();
      // @ts-expect-error rows is assigned inside the expect callback above
      expect(Array.isArray(rows), `result for ${q.id} is an array`).toBe(true);
    },
  );
});
