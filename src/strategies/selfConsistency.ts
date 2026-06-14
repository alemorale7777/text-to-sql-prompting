import type { QuestionItem } from '../types.js';
import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import type { StrategyResult } from '../types.js';
import type { PromptStrategy } from './index.js';
import { extractSql } from '../llm.js';
import { compareResultSets } from '../tasks/textToSql.js';
import { buildDecomposeSystem, questionBlock } from './prompts.js';
import { selectExemplars, DEFAULT_K } from './fewshot.js';
import { newUsage, addUsage } from './loop.js';

/** Default number of independent samples to draw. */
export const DEFAULT_SAMPLES = 5;

/** Sampling temperature for diversity. >0 so the N samples actually differ. */
export const DEFAULT_TEMPERATURE = 0.7;

/**
 * Rung 5 — `selfConsistency` (sample-and-vote over executed results).
 *
 * Technique: self-consistency, but grounded in EXECUTION rather than text. We
 * draw N independent decompose generations at temperature > 0, run each one, and
 * group the candidates by their NORMALIZED RESULT SET (reusing the task's own
 * {@link compareResultSets} multiset comparison — the exact equivalence the
 * scorer uses). The query backing the largest group of agreeing results wins.
 *
 * Why execution-grounded voting beats text voting: two correct queries can be
 * written completely differently (`COUNT(*)` vs `COUNT(id)`, different join
 * order, different aliases) yet are the SAME answer — and string voting would
 * scatter their votes. Voting on the actual rows collapses those into one group,
 * so the correct answer reliably forms the plurality even when each individual
 * phrasing is a minority. Invalid candidates simply don't get a vote.
 *
 * Ties break toward the first valid candidate encountered (sample order), which
 * is deterministic given the model's outputs.
 */
export const selfConsistency: PromptStrategy & {
  generate(
    item: QuestionItem,
    task: Task,
    llm: Llm,
    opts?: { samples?: number; temperature?: number },
  ): Promise<StrategyResult>;
} = {
  name: 'selfConsistency',
  async generate(
    item: QuestionItem,
    task: Task,
    llm: Llm,
    opts: { samples?: number; temperature?: number } = {},
  ): Promise<StrategyResult> {
    const samples = opts.samples ?? DEFAULT_SAMPLES;
    const temperature = opts.temperature ?? DEFAULT_TEMPERATURE;
    const exemplars = selectExemplars(item.question, task.exemplars(), DEFAULT_K);
    const system = buildDecomposeSystem(task, exemplars);
    const user = questionBlock(item);
    const usage = newUsage();

    // Each valid candidate joins (or starts) a group of result-equivalent rows.
    type Group = { sql: string; rows: unknown[][]; votes: number };
    const groups: Group[] = [];

    for (let i = 0; i < samples; i += 1) {
      const { text, usage: callUsage } = await llm.complete(system, user, { temperature });
      addUsage(usage, callUsage);

      const sql = extractSql(text);
      const exec = task.execute(sql);
      if (!exec.ok) continue; // invalid candidates get no vote

      const existing = groups.find((g) => compareResultSets(g.rows, exec.rows));
      if (existing) {
        existing.votes += 1;
      } else {
        // First time we've seen this result set — its SQL represents the group.
        groups.push({ sql, rows: exec.rows, votes: 1 });
      }
    }

    // Largest group wins; ties keep the earliest-seen (groups preserve sample
    // order, and find()/push() above never reorders). Fall back to the last raw
    // candidate if every sample was invalid (degenerate, but honest).
    let winner = groups[0];
    for (const g of groups) {
      if (g.votes > (winner?.votes ?? 0)) winner = g;
    }

    return { sql: winner?.sql ?? '', usage, attempts: samples };
  },
};
