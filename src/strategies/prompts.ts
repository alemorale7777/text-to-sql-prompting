import type { QuestionItem } from '../types.js';
import type { Task } from '../task.js';

/**
 * Shared prompt-building blocks for the strategy ladder.
 *
 * Every rung composes from this single file so the *only* thing that varies
 * between rungs is the prompting TECHNIQUE — not incidental wording. That makes
 * the eval an honest A/B of techniques: if `schema` beats `naive`, it is because
 * of the schema, not because one happened to phrase "write SQL" more nicely.
 */

/**
 * The base system role, shared by every rung.
 *
 * Why this wording:
 *  - "expert data analyst" primes the domain; role-priming reliably nudges the
 *    model toward more careful, convention-aware SQL.
 *  - We pin the dialect to **SQLite** explicitly. The single most common
 *    text-to-SQL failure is dialect drift (e.g. emitting Postgres `ILIKE`,
 *    `NOW()`, or `LIMIT ... OFFSET` quirks). Naming the dialect up front is the
 *    cheapest accuracy win available.
 *  - "output ONLY a single ```sql code block" constrains the output shape so
 *    {@link extractSql} can reliably recover the query. Models love to add
 *    prose; one fenced block keeps extraction unambiguous.
 *  - "read-only SELECT" matches the task's execution guard — asking for what we
 *    will actually run avoids wasted attempts on DDL/DML the sandbox rejects.
 */
export const BASE_SYSTEM =
  'You are an expert data analyst who writes correct, idiomatic SQLite SQL.\n' +
  'Target dialect: SQLite (not Postgres or MySQL). Use SQLite functions and syntax.\n' +
  'The query must be a single read-only SELECT (or WITH ... SELECT) statement.\n' +
  'Output ONLY the final query inside one ```sql code block — no explanation, no prose.';

/**
 * SQLite-specific dialect reminders, added once the schema is in play.
 *
 * These call out the exact footguns this schema invites: dates are stored as
 * ISO-8601 *text*, money is in integer *cents*, and SQLite has no native boolean
 * or `ILIKE`. Spelling out the conventions the data actually uses prevents the
 * model from inventing a `DATE`/`DECIMAL`/`BOOLEAN` column type that doesn't
 * exist and writing subtly wrong comparisons.
 */
export const SQLITE_DIALECT_NOTES =
  'SQLite dialect notes:\n' +
  '- Dates/timestamps are TEXT in ISO-8601 (YYYY-MM-DD). Compare them as strings\n' +
  '  (e.g. created_at >= \'2024-01-01\') and use strftime(...) for date parts.\n' +
  '- Money is stored in integer *cents* (amount_cents, price_cents) — do not\n' +
  '  divide unless the question asks for dollars.\n' +
  '- There is no native BOOLEAN; statuses are TEXT enums (see CHECK constraints).\n' +
  '- Use LIKE (case-insensitive for ASCII) — there is no ILIKE.\n' +
  '- Prefer explicit JOIN ... ON over comma-joins.';

/** Render the task's schema as a labelled DDL block for the system prompt. */
export function schemaBlock(task: Task): string {
  return `Database schema (SQLite DDL):\n\n${task.serializeSchema().trimEnd()}`;
}

/**
 * Render one exemplar as a question→SQL pair.
 *
 * Few-shot exemplars teach BY DEMONSTRATION: the model infers the expected
 * answer shape (one fenced query, the project's column-naming style, how to
 * filter the status enums) from worked examples rather than from instructions
 * alone. We mirror the exact output contract (a ```sql block) we ask the model
 * to produce, so the examples reinforce the format.
 */
export function renderExemplar(ex: QuestionItem, n: number): string {
  return `Example ${n}\nQuestion: ${ex.question}\n\`\`\`sql\n${ex.goldSql.trim()}\n\`\`\``;
}

/** Render a selected set of exemplars as a numbered "worked examples" block. */
export function exemplarsBlock(exemplars: QuestionItem[]): string {
  if (exemplars.length === 0) return '';
  const body = exemplars.map((ex, i) => renderExemplar(ex, i + 1)).join('\n\n');
  return `Here are worked examples of the kind of question and the SQL it maps to:\n\n${body}`;
}

/**
 * The chain-of-thought reasoning scaffold used by `decompose` and every rung
 * above it.
 *
 * Text-to-SQL is a *compositional* task: the hard cases fail not because the
 * model can't write SQL, but because it skips a step (forgets a join, filters on
 * the wrong table, groups by the wrong key). Forcing an explicit table→join→
 * filter→group→project plan BEFORE the query converts a one-shot guess into a
 * structured derivation, which measurably lifts accuracy on join/complex items.
 *
 * Crucially the plan is allowed as free-form prose and the SQL is still required
 * to land in a single trailing ```sql block — so {@link extractSql} (which keeps
 * the LAST fenced block) recovers only the query, never the scratch work.
 */
export const REASONING_SCAFFOLD =
  'Think step by step before answering. Work through, in order:\n' +
  '1. Tables: which tables hold the data the question needs?\n' +
  '2. Joins: how do those tables relate (which foreign keys connect them)?\n' +
  '3. Filters: what WHERE conditions encode the question (status enums, dates,\n' +
  '   countries, NULL/NOT NULL)?\n' +
  '4. Grouping/aggregation: is a GROUP BY + aggregate (COUNT/SUM/AVG) needed?\n' +
  '   Does it need HAVING?\n' +
  '5. Projection & ordering: which columns to SELECT, and any ORDER BY / LIMIT.\n' +
  'Briefly note your plan, THEN output the final query as the LAST thing in your\n' +
  'reply, inside a single ```sql code block.';

/** Frame the natural-language question as the task for the user turn. */
export function questionBlock(item: QuestionItem): string {
  return `Question: ${item.question}`;
}

/**
 * Build the full decompose (schema + few-shot + chain-of-thought) system prompt.
 *
 * This is the strongest single-pass prompt on the ladder and is REUSED verbatim
 * as the generation prompt by every rung above `decompose` (self-correct,
 * self-consistency, agent). Centralising it here means those higher rungs differ
 * from `decompose` only in their *control flow* (retry / sampling / verify), not
 * in how they ask the question — keeping the ablation honest and the code DRY.
 *
 * @param exemplars Already-selected exemplars (pass [] to omit the few-shot block).
 */
export function buildDecomposeSystem(task: Task, exemplars: QuestionItem[]): string {
  return joinSections(
    BASE_SYSTEM,
    schemaBlock(task),
    SQLITE_DIALECT_NOTES,
    exemplarsBlock(exemplars),
    REASONING_SCAFFOLD,
  );
}

/**
 * Join non-empty prompt sections with blank-line separators. Keeps composition
 * DRY: each rung just lists the sections it wants and `falsy`/empty ones drop
 * out cleanly.
 */
export function joinSections(...sections: Array<string | undefined | null | false>): string {
  return sections.filter((s): s is string => typeof s === 'string' && s.length > 0).join('\n\n');
}
