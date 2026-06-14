import type { QuestionItem } from '../types.js';
import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import type { StrategyResult } from '../types.js';
import type { PromptStrategy } from './index.js';
import { extractSql } from '../llm.js';
import { BASE_SYSTEM, SQLITE_DIALECT_NOTES, schemaBlock, questionBlock, joinSections } from './prompts.js';

/**
 * Rung 1 — `schema` (schema-grounded zero-shot).
 *
 * Technique: add the database schema to the system prompt. This is the single
 * biggest lever in text-to-SQL. With the CREATE TABLE DDL in context the model
 * stops *guessing* identifiers and instead binds to the real table/column names,
 * the status enums (from CHECK constraints), and the foreign-key relationships —
 * eliminating the entire class of "hallucinated a `customers.signup_date` column"
 * errors that sink the naive rung.
 *
 * We pair the DDL with explicit SQLite dialect notes (dates-as-text, money-in-
 * cents, no native boolean) so the model reads the schema *correctly* rather than
 * assuming richer column types than SQLite actually has.
 *
 * Still zero-shot (no examples) and single-pass (no execution feedback) — those
 * are the next rungs, kept separate so the schema's contribution is isolated.
 */
export const schema: PromptStrategy = {
  name: 'schema',
  async generate(item: QuestionItem, task: Task, llm: Llm): Promise<StrategyResult> {
    const system = joinSections(BASE_SYSTEM, schemaBlock(task), SQLITE_DIALECT_NOTES);
    const { text, usage } = await llm.complete(system, questionBlock(item));
    return { sql: extractSql(text), usage, attempts: 1 };
  },
};
