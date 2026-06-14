import type { QuestionItem } from './types.js';

/** Result of executing a SQL query read-only against the task DB. */
export type ExecResult = { ok: true; rows: unknown[][] } | { ok: false; error: string };

/**
 * A scored text-to-SQL task: serializes its schema, exposes exemplar and scored
 * question sets, executes predicted SQL read-only, and scores predictions by
 * comparing their result set against the gold query's result set (execution-grounded).
 */
export interface Task {
  name: string;
  serializeSchema(): string; // CREATE TABLE DDL + one-line note per table
  exemplars(): QuestionItem[]; // items with isExemplar === true
  questions(): QuestionItem[]; // items WITHOUT isExemplar (the scored set)
  execute(sql: string): ExecResult; // run read-only against the DB; rows as arrays
  score(predSql: string, item: QuestionItem): boolean; // execution-grounded
}
