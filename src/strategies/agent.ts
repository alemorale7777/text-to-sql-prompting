import type { QuestionItem } from '../types.js';
import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import type { StrategyResult } from '../types.js';
import type { PromptStrategy } from './index.js';
import { extractSql } from '../llm.js';
import { buildDecomposeSystem, questionBlock } from './prompts.js';
import { selectExemplars, DEFAULT_K } from './fewshot.js';
import { newUsage, addUsage, runSelfCorrectLoop, defaultRepairUser } from './loop.js';
import { DEFAULT_MAX_ATTEMPTS } from './selfCorrect.js';

/** Does the text contain a fenced ```sql block (i.e. the verifier proposed a query)? */
function hasSqlFence(text: string): boolean {
  return /```sql\s*\n?[\s\S]*?```/i.test(text);
}

/**
 * Build the verification turn: hand the model the question and the chosen query
 * and ask it to either approve or emit a corrected ```sql block.
 *
 * The verifier is deliberately conservative — "only rewrite if it is actually
 * wrong" — because an over-eager verifier that always rewrites would re-roll the
 * dice and can turn a right answer into a wrong one. We only adopt its rewrite
 * when it (a) actually proposes SQL and (b) that SQL executes cleanly.
 */
function buildVerifyUser(item: QuestionItem, sql: string): string {
  return (
    `Original question:\n${item.question}\n\n` +
    'Candidate query (this already executes without error):\n```sql\n' +
    sql +
    '\n```\n\n' +
    'Carefully sanity-check that this query actually ANSWERS the question: right\n' +
    'tables and joins, correct filters/status enums, correct grouping, and the\n' +
    'columns the question asked for (no more, no fewer).\n' +
    'If it is correct, reply with a brief confirmation and DO NOT include a code\n' +
    'block. ONLY if it is genuinely wrong, output the corrected query inside a\n' +
    'single ```sql code block.'
  );
}

/**
 * Rung 6 — `agent` (compose the winning techniques + a verification pass).
 *
 * Technique: a minimal agentic loop that stacks everything proven below it —
 *   schema grounding + retrieved few-shot + chain-of-thought  (the decompose prompt)
 *   → wrapped in the execution-guided self-correct loop  (REUSED from ./loop.ts)
 *   → followed by one lightweight self-verification pass.
 *
 * The self-correct loop guarantees the query at least RUNS; verification targets
 * the failure mode the loop can't catch — a query that executes fine but answers
 * the wrong question (wrong filter, wrong column, missing GROUP BY). We ask the
 * model to re-read the question against its own SQL and only adopt a rewrite when
 * it both proposes a query AND that query executes cleanly, so verification can
 * fix a mistake but can't silently break a working answer.
 *
 * No loop logic is duplicated here: the repair behaviour lives entirely in
 * {@link runSelfCorrectLoop}; this rung only adds the verify step on top.
 */
export const agent: PromptStrategy & {
  generate(
    item: QuestionItem,
    task: Task,
    llm: Llm,
    opts?: { maxAttempts?: number },
  ): Promise<StrategyResult>;
} = {
  name: 'agent',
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

    // 1) Decompose generation wrapped in the shared self-correct loop.
    const loop = await runSelfCorrectLoop(llm, task, system, questionBlock(item), usage, {
      maxAttempts,
      buildRepairUser: defaultRepairUser,
    });
    let attempts = loop.attempts;
    let finalSql = loop.sql;

    // 2) One verification pass. Reuse the SAME decompose system prompt so the
    //    verifier sees the same schema/examples/conventions it was generated under.
    const verify = await llm.complete(system, buildVerifyUser(item, finalSql));
    addUsage(usage, verify.usage);
    attempts += 1;

    // Adopt the verifier's rewrite ONLY if it proposed SQL that executes cleanly.
    if (hasSqlFence(verify.text)) {
      const revised = extractSql(verify.text);
      if (revised && revised !== finalSql && task.execute(revised).ok) {
        finalSql = revised;
      }
    }

    return { sql: finalSql, usage, attempts };
  },
};
