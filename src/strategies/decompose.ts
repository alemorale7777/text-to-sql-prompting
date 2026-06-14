import type { QuestionItem } from '../types.js';
import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import type { StrategyResult } from '../types.js';
import type { PromptStrategy } from './index.js';
import { extractSql } from '../llm.js';
import { buildDecomposeSystem, questionBlock } from './prompts.js';
import { selectExemplars, DEFAULT_K } from './fewshot.js';

/**
 * Rung 3 — `decompose` (schema + few-shot + chain-of-thought).
 *
 * Technique: structured reasoning. We keep the schema and retrieved exemplars
 * from `fewshot`, then add an explicit plan-before-SQL scaffold (tables → joins
 * → filters → grouping → projection). Text-to-SQL is compositional; the join and
 * complex questions fail when the model leaps straight to a query and drops a
 * join or groups by the wrong key. Forcing a written plan first turns a guess
 * into a derivation, which is where the accuracy on hard items comes from.
 *
 * The model may write as much scratch reasoning as it likes — we require the
 * final query to be the LAST ```sql block, and {@link extractSql} keeps only
 * that, so the reasoning never pollutes the executed SQL.
 *
 * This is the top single-pass rung; the rungs above it wrap THIS prompt in extra
 * control flow (retry / sampling / verify) rather than changing the prompt.
 */
export const decompose: PromptStrategy = {
  name: 'decompose',
  async generate(item: QuestionItem, task: Task, llm: Llm): Promise<StrategyResult> {
    const exemplars = selectExemplars(item.question, task.exemplars(), DEFAULT_K);
    const system = buildDecomposeSystem(task, exemplars);
    const { text, usage } = await llm.complete(system, questionBlock(item));
    return { sql: extractSql(text), usage, attempts: 1 };
  },
};
