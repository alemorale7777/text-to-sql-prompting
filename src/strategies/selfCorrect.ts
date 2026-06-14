import type { QuestionItem } from '../types.js';
import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import type { StrategyResult } from '../types.js';
import type { PromptStrategy } from './index.js';
import { buildDecomposeSystem, questionBlock } from './prompts.js';
import { selectExemplars, DEFAULT_K } from './fewshot.js';
import { newUsage, runSelfCorrectLoop, defaultRepairUser } from './loop.js';

/** Default maximum number of generations (1 initial + up to 2 repairs). */
export const DEFAULT_MAX_ATTEMPTS = 3;

/**
 * Rung 4 — `selfCorrect` (decompose + execution-guided repair).
 *
 * Technique: execution feedback. We generate with the full decompose prompt,
 * then actually RUN the SQL. If SQLite rejects it (no such column, syntax error,
 * ambiguous join…), we hand the model its own failing query plus the verbatim DB
 * error and ask for a fix — repeating up to `maxAttempts`. Most LLM SQL errors
 * are shallow and self-evident once the engine names them, so a single grounded
 * repair turn recovers a large share of otherwise-lost questions.
 *
 * Honesty notes:
 *  - We stop the instant a candidate executes cleanly — no wasted calls.
 *  - `attempts` counts only the generations actually made (1 when the first
 *    query already runs), and usage is summed across them, so cost is reported
 *    truthfully.
 *  - "Executes" only means "didn't error"; it does not prove correctness — that
 *    extra check is what the `agent` rung adds on top of this same loop.
 *
 * The loop itself lives in ./loop.ts and is REUSED by `agent` (no duplication).
 */
export const selfCorrect: PromptStrategy & {
  generate(
    item: QuestionItem,
    task: Task,
    llm: Llm,
    opts?: { maxAttempts?: number },
  ): Promise<StrategyResult>;
} = {
  name: 'selfCorrect',
  async generate(
    item: QuestionItem,
    task: Task,
    llm: Llm,
    opts: { maxAttempts?: number } = {},
  ): Promise<StrategyResult> {
    const maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    const exemplars = selectExemplars(item.question, task.exemplars(), DEFAULT_K);
    const system = buildDecomposeSystem(task, exemplars);
    const usage = newUsage();

    const result = await runSelfCorrectLoop(llm, task, system, questionBlock(item), usage, {
      maxAttempts,
      buildRepairUser: defaultRepairUser,
    });

    return { sql: result.sql, usage, attempts: result.attempts };
  },
};
