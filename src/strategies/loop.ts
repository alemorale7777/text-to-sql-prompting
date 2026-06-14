import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import type { Usage } from '../types.js';
import { extractSql } from '../llm.js';

/** A running usage total; mutated in place as a strategy accumulates LLM calls. */
export interface UsageAccumulator {
  inputTokens: number;
  outputTokens: number;
  usd: number;
}

/** A fresh zeroed accumulator. */
export function newUsage(): UsageAccumulator {
  return { inputTokens: 0, outputTokens: 0, usd: 0 };
}

/** Fold one call's usage into the running total. */
export function addUsage(acc: UsageAccumulator, u: Usage): void {
  acc.inputTokens += u.inputTokens;
  acc.outputTokens += u.outputTokens;
  acc.usd += u.usd;
}

/** Outcome of the generate-execute-repair loop. */
export interface LoopResult {
  sql: string;
  rows: unknown[][] | null; // executed rows of the returned SQL (null if it never ran ok)
  ok: boolean; // did the returned SQL execute without error?
  attempts: number; // number of LLM generations made
}

/**
 * The self-correct execution loop — the shared engine behind `selfCorrect` and
 * the `agent` rung (so the repair behaviour is defined ONCE, not duplicated).
 *
 * Flow:
 *   1. Generate a candidate from (system, user).
 *   2. Execute it against the task DB.
 *   3. If it ran clean → return it immediately (no wasted calls).
 *   4. If it errored AND we have budget left → send the failing SQL + the exact
 *      DB error back and ask for a corrected ```sql block, then loop.
 *   5. Out of budget → return the last candidate (best effort).
 *
 * Feeding the model the *real* execution error ("no such column: foo") is what
 * makes this work: it converts a blind retry into a grounded debugging step,
 * which is the whole point of execution-guided correction.
 *
 * @param buildRepairUser  Produces the correction turn from the failing SQL and
 *   the DB error message. Injected so callers control the repair wording while
 *   sharing the control flow.
 */
export async function runSelfCorrectLoop(
  llm: Llm,
  task: Task,
  system: string,
  initialUser: string,
  usage: UsageAccumulator,
  opts: {
    maxAttempts: number;
    buildRepairUser: (failingSql: string, dbError: string) => string;
  },
): Promise<LoopResult> {
  let user = initialUser;
  let attempts = 0;
  let lastSql = '';

  while (attempts < opts.maxAttempts) {
    const { text, usage: callUsage } = await llm.complete(system, user);
    addUsage(usage, callUsage);
    attempts += 1;

    const sql = extractSql(text);
    lastSql = sql;
    const exec = task.execute(sql);

    if (exec.ok) {
      return { sql, rows: exec.rows, ok: true, attempts };
    }

    // Errored — if there's no budget left, return this candidate as-is.
    if (attempts >= opts.maxAttempts) break;

    // Otherwise feed the failing SQL + DB error back for a correction pass.
    user = opts.buildRepairUser(sql, exec.error);
  }

  return { sql: lastSql, rows: null, ok: false, attempts };
}

/** Default correction-turn wording: echo the failing SQL + the DB error. */
export function defaultRepairUser(failingSql: string, dbError: string): string {
  return (
    'The previous query failed to execute against the SQLite database.\n\n' +
    'Failing query:\n```sql\n' +
    failingSql +
    '\n```\n\n' +
    `Database error:\n${dbError}\n\n` +
    'Fix the query so it runs correctly and still answers the original question. ' +
    'Re-check table and column names against the schema. ' +
    'Output ONLY the corrected query inside a single ```sql code block.'
  );
}
