import type { QuestionItem } from '../types.js';
import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import type { StrategyResult } from '../types.js';
import type { PromptStrategy } from './index.js';
import { extractSql } from '../llm.js';
import { BASE_SYSTEM, questionBlock } from './prompts.js';

/**
 * Rung 0 — `naive` (zero-shot).
 *
 * Technique: pure zero-shot. The model gets the output contract ("you write
 * SQLite SQL, emit one ```sql block") and the bare question — and NOTHING about
 * the database. No schema, no examples, no reasoning scaffold.
 *
 * Why it exists: it is the floor of the ladder. Whatever accuracy this reaches
 * is what an LLM can do by *guessing* plausible table/column names from the
 * question's wording alone. Every higher rung is measured against this floor, so
 * the lift from simply pasting the schema (the next rung) is made visible.
 *
 * `task` is intentionally unused here — `naive` is defined by withholding it.
 */
export const naive: PromptStrategy = {
  name: 'naive',
  async generate(item: QuestionItem, _task: Task, llm: Llm): Promise<StrategyResult> {
    const { text, usage } = await llm.complete(BASE_SYSTEM, questionBlock(item));
    return { sql: extractSql(text), usage, attempts: 1 };
  },
};
