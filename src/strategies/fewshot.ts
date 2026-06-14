import type { QuestionItem } from '../types.js';
import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import type { StrategyResult } from '../types.js';
import type { PromptStrategy } from './index.js';
import { extractSql } from '../llm.js';
import {
  BASE_SYSTEM,
  SQLITE_DIALECT_NOTES,
  schemaBlock,
  exemplarsBlock,
  questionBlock,
  joinSections,
} from './prompts.js';

/** How many exemplars to retrieve for the few-shot prompt. */
export const DEFAULT_K = 3;

/** Stopwords that carry no topical signal and would otherwise inflate overlap. */
const STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'is', 'are',
  'was', 'were', 'be', 'by', 'with', 'as', 'how', 'what', 'which', 'who', 'whom',
  'that', 'this', 'these', 'those', 'there', 'their', 'all', 'any', 'each', 'per',
  'do', 'does', 'did', 'have', 'has', 'had', 'from', 'into', 'list', 'show', 'give',
]);

/** Lowercase, split on non-word chars, drop stopwords/short tokens → a token SET. */
function tokenSet(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 2) continue; // drop single chars / empties
    if (STOPWORDS.has(raw)) continue;
    out.add(raw);
  }
  return out;
}

/** Jaccard similarity of two token sets: |A∩B| / |A∪B|, in [0,1]. */
function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * Select the k exemplars most lexically similar to `question`.
 *
 * Algorithm: tokenize each candidate's *question* (lowercase, strip punctuation,
 * drop stopwords/1-char tokens) into a set, then rank by Jaccard overlap with the
 * target question's token set. We retrieve by question-similarity because the
 * goal is to surface examples whose *shape* (the same tables/operations the
 * wording implies) matches the new question — a join-and-group example is far
 * more instructive for a join-and-group question than a random one.
 *
 * Determinism: ties (including the all-zeros case where nothing overlaps) break
 * by original pool order via a stable sort, so the selection is reproducible —
 * essential for an eval you want to re-run and trust.
 *
 * This is a deliberately simple lexical retriever (no embeddings, no network):
 * cheap, transparent, and fully offline-testable. An embedding retriever would
 * be the obvious upgrade, but lexical overlap already captures most of the lift
 * on a schema this size.
 */
export function selectExemplars(
  question: string,
  pool: QuestionItem[],
  k: number,
): QuestionItem[] {
  if (k <= 0 || pool.length === 0) return [];
  const target = tokenSet(question);
  // Decorate-sort-undecorate with the original index as a stable tie-breaker.
  const scored = pool.map((item, index) => ({
    item,
    index,
    score: jaccard(target, tokenSet(item.question)),
  }));
  scored.sort((x, y) => (y.score - x.score) || (x.index - y.index));
  return scored.slice(0, Math.min(k, pool.length)).map((s) => s.item);
}

/**
 * Rung 2 — `fewshot` (schema + retrieved few-shot exemplars).
 *
 * Technique: in-context learning. On top of the schema we prepend k worked
 * examples — but not random ones: {@link selectExemplars} retrieves the examples
 * most lexically similar to the question, so the demonstrations actually rhyme
 * with the task at hand. This teaches the model the project's conventions by
 * example (how status enums are filtered, the AS-aliasing style, the single-
 * fenced-block output contract) and is especially effective on join/group
 * questions where one good analogous example beats paragraphs of instruction.
 *
 * Still single-pass — reasoning scaffold and execution feedback come next.
 */
export const fewshot: PromptStrategy = {
  name: 'fewshot',
  async generate(item: QuestionItem, task: Task, llm: Llm): Promise<StrategyResult> {
    const picked = selectExemplars(item.question, task.exemplars(), DEFAULT_K);
    const system = joinSections(
      BASE_SYSTEM,
      schemaBlock(task),
      SQLITE_DIALECT_NOTES,
      exemplarsBlock(picked),
    );
    const { text, usage } = await llm.complete(system, questionBlock(item));
    return { sql: extractSql(text), usage, attempts: 1 };
  },
};
