import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { compareResultSets, makeTextToSqlTask } from '../src/tasks/textToSql.js';
import type { QuestionItem } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const dbPath = join(dataDir, 'saas.sqlite');

describe('compareResultSets — execution-grounded multiset comparison', () => {
  it('treats identical rows in a different row ORDER as equal', () => {
    const a = [
      ['US', 3],
      ['CA', 1],
    ];
    const b = [
      ['CA', 1],
      ['US', 3],
    ];
    expect(compareResultSets(a, b)).toBe(true);
  });

  it('treats different VALUES as not equal', () => {
    const a = [['US', 3]];
    const b = [['US', 4]];
    expect(compareResultSets(a, b)).toBe(false);
  });

  it('normalizes numbers: 1, 1.0, and "1" all compare equal', () => {
    // Policy: cells are normalized by stringified value where numeric values
    // collapse via String(Number(x)), so 1 and 1.0 both become "1", and the
    // string "1" also normalizes to "1".
    expect(compareResultSets([[1]], [[1.0]])).toBe(true);
    expect(compareResultSets([[1]], [['1']])).toBe(true);
    expect(compareResultSets([[1.5]], [['1.5']])).toBe(true);
    // Distinct numbers stay distinct.
    expect(compareResultSets([[1]], [[2]])).toBe(false);
  });

  it('treats a different row COUNT as not equal', () => {
    const a = [['US', 3], ['CA', 1]];
    const b = [['US', 3]];
    expect(compareResultSets(a, b)).toBe(false);
  });

  it('handles NULL: NULL equals NULL but not a non-null value', () => {
    expect(compareResultSets([[null]], [[null]])).toBe(true);
    expect(compareResultSets([['x', null]], [['x', null]])).toBe(true);
    expect(compareResultSets([[null]], [[0]])).toBe(false);
    expect(compareResultSets([[null]], [['']])).toBe(false);
  });

  it('treats a column-COUNT mismatch as not equal', () => {
    const a = [['US', 3]];
    const b = [['US']];
    expect(compareResultSets(a, b)).toBe(false);
  });

  it('preserves column ORDER within a row (cells are not sorted)', () => {
    // Same multiset of cell values but swapped columns must NOT compare equal.
    expect(compareResultSets([['a', 'b']], [['b', 'a']])).toBe(false);
  });
});

describe('Task.score — execution-grounded scoring against the real DB', () => {
  let task: ReturnType<typeof makeTextToSqlTask>;
  let questions: QuestionItem[];

  beforeAll(() => {
    const all = JSON.parse(readFileSync(join(dataDir, 'questions.json'), 'utf8')) as QuestionItem[];
    questions = all;
    task = makeTextToSqlTask(dbPath, all);
  });

  it('scores pred === gold as correct for several real questions', () => {
    for (const id of ['q01', 'q06', 'q17']) {
      const item = questions.find((q) => q.id === id)!;
      expect(task.score(item.goldSql, item)).toBe(true);
    }
  });

  it('scores an obviously-wrong SQL as incorrect', () => {
    const item = questions.find((q) => q.id === 'q01')!; // COUNT(*) of users
    expect(task.score('SELECT 1 AS wrong;', item)).toBe(false);
  });

  it('scores invalid SQL as incorrect (does not throw)', () => {
    const item = questions.find((q) => q.id === 'q01')!;
    expect(task.score('SELECT FROM nope', item)).toBe(false);
  });
});

describe('Task — execute / serializeSchema / exemplars / questions', () => {
  let task: ReturnType<typeof makeTextToSqlTask>;
  let all: QuestionItem[];

  beforeAll(() => {
    all = JSON.parse(readFileSync(join(dataDir, 'questions.json'), 'utf8')) as QuestionItem[];
    task = makeTextToSqlTask(dbPath, all);
  });

  it('execute returns ok rows for a SELECT', () => {
    const res = task.execute('SELECT COUNT(*) FROM users;');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.rows.length).toBe(1);
      expect(res.rows[0]!.length).toBe(1);
    }
  });

  it('execute returns an error for invalid SQL rather than throwing', () => {
    const res = task.execute('SELECT FROM nope');
    expect(res.ok).toBe(false);
  });

  it('execute rejects a non-SELECT (write) statement', () => {
    const res = task.execute('CREATE TABLE hack (a)');
    expect(res.ok).toBe(false);
  });

  it('serializeSchema emits CREATE TABLE for every table plus a note line', () => {
    const schema = task.serializeSchema();
    for (const t of ['plans', 'users', 'subscriptions', 'invoices', 'events']) {
      expect(schema).toContain(`CREATE TABLE ${t}`);
    }
    expect(schema).toContain('-- ');
  });

  it('exemplars() returns only isExemplar items; questions() returns the rest', () => {
    const ex = task.exemplars();
    const qs = task.questions();
    expect(ex.length).toBeGreaterThan(0);
    expect(ex.every((q) => q.isExemplar === true)).toBe(true);
    expect(qs.every((q) => q.isExemplar !== true)).toBe(true);
    expect(ex.length + qs.length).toBe(all.length);
  });
});
