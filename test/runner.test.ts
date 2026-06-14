import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MockLlm } from '../src/llm.js';
import { makeTextToSqlTask } from '../src/tasks/textToSql.js';
import { runStrategy } from '../src/eval/runner.js';
import type { PromptStrategy } from '../src/strategies/index.js';
import type { QuestionItem } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const dbPath = join(dataDir, 'saas.sqlite');
const allQuestions: QuestionItem[] = JSON.parse(
  readFileSync(join(dataDir, 'questions.json'), 'utf8'),
);

/**
 * A tiny three-question task. Two scored questions have a gold answer the mock
 * will reproduce; one gets a valid-but-wrong query (executes fine, wrong rows).
 */
const SCORED_IDS = ['q02', 'q04', 'q05'];
const subset = allQuestions.filter((q) => SCORED_IDS.includes(q.id));
const task = makeTextToSqlTask(dbPath, subset);

/** A WRONG but executable query for q05 (returns a different number). */
const Q05_WRONG = "SELECT COUNT(*) AS signups FROM users WHERE created_at < '2025-07-01';";
/** A query that does NOT execute at all (for the validRate case). */
const Q05_INVALID = 'SELECT * FROM no_such_table;';

/**
 * Build a strategy whose generate() returns, for the question it is asked,
 * whatever the supplied responder produces — driven by a MockLlm so we exercise
 * the real LLM-call path. The responder keys off the question text in the user
 * turn, which is how every real strategy frames the question.
 */
function fakeStrategy(
  name: string,
  sqlFor: (item: QuestionItem) => string,
): PromptStrategy {
  return {
    name,
    async generate(item, _t, llm) {
      const { usage } = await llm.complete('sys', `Question: ${item.question}`);
      return { sql: sqlFor(item), usage, attempts: 1 };
    },
  };
}

function goldOrWrong(item: QuestionItem): string {
  if (item.id === 'q05') return Q05_WRONG;
  return item.goldSql; // q02, q04 → correct
}

describe('runStrategy()', () => {
  it('scores accuracy as the fraction of result-set matches', async () => {
    const mock = new MockLlm(['unused']); // strategy ignores text, just needs usage
    const report = await runStrategy(fakeStrategy('fake', goldOrWrong), task, mock);
    // 2 of 3 (q02, q04) match gold; q05 is valid but wrong.
    expect(report.accuracy).toBeCloseTo(2 / 3, 10);
    expect(report.strategy).toBe('fake');
  });

  it('counts validRate as the fraction whose SQL executed without error', async () => {
    const mock = new MockLlm(['unused']);
    const report = await runStrategy(fakeStrategy('fake', goldOrWrong), task, mock);
    // All three execute (q05 wrong-but-runs) → validRate 1.
    expect(report.validRate).toBeCloseTo(1, 10);

    // Now make q05 a query that does not execute → validRate 2/3.
    const withInvalid = (item: QuestionItem) =>
      item.id === 'q05' ? Q05_INVALID : item.goldSql;
    const report2 = await runStrategy(fakeStrategy('fake2', withInvalid), task, new MockLlm(['x']));
    expect(report2.validRate).toBeCloseTo(2 / 3, 10);
    // The invalid query is also wrong, so accuracy drops too.
    expect(report2.accuracy).toBeCloseTo(2 / 3, 10);
  });

  it('sums usd across every scored question and reports a median latency', async () => {
    const mock = new MockLlm(['unused'], { inputTokens: 100, outputTokens: 20 });
    const report = await runStrategy(fakeStrategy('fake', goldOrWrong), task, mock);
    const perCall = report.rows[0]!.usage.usd;
    expect(perCall).toBeGreaterThan(0);
    // One call per scored question (3), each with the stubbed usage.
    expect(report.usd).toBeCloseTo(perCall * 3, 10);
    expect(typeof report.medianLatencyMs).toBe('number');
    expect(report.medianLatencyMs).toBeGreaterThanOrEqual(0);
  });

  it('emits one EvalRow per scored question with the expected shape', async () => {
    const mock = new MockLlm(['unused']);
    const report = await runStrategy(fakeStrategy('fake', goldOrWrong), task, mock);
    expect(report.rows).toHaveLength(SCORED_IDS.length);

    const byId = new Map(report.rows.map((r) => [r.questionId, r]));
    const q02 = byId.get('q02')!;
    expect(q02.correct).toBe(true);
    expect(q02.validSql).toBe(true);
    expect(q02.predSql).toBe(subset.find((q) => q.id === 'q02')!.goldSql);
    expect(q02.difficulty).toBe('simple');
    expect(q02.usage.usd).toBeGreaterThan(0);
    expect(typeof q02.latencyMs).toBe('number');

    const q05 = byId.get('q05')!;
    expect(q05.correct).toBe(false); // wrong rows
    expect(q05.validSql).toBe(true); // but it executed
    expect(q05.predSql).toBe(Q05_WRONG);
  });
});
