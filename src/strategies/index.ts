import type { QuestionItem } from '../types.js';
import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import type { StrategyResult } from '../types.js';

/**
 * A prompting strategy: one rung on the ladder. Given a question, the task
 * (schema + exemplars + executor), and an LLM, it produces a SQL prediction
 * plus the cost (`usage`) and number of generations (`attempts`) it took.
 *
 * All strategies share this interface so the eval harness can run the whole
 * ladder uniformly and attribute every accuracy delta to the technique alone.
 */
export interface PromptStrategy {
  name: string;
  generate(item: QuestionItem, task: Task, llm: Llm): Promise<StrategyResult>;
}

import { naive } from './naive.js';
import { schema } from './schema.js';
import { fewshot } from './fewshot.js';
import { decompose } from './decompose.js';
import { selfCorrect } from './selfCorrect.js';
import { selfConsistency } from './selfConsistency.js';
import { agent } from './agent.js';

/**
 * The ladder, in increasing-sophistication order. Each rung adds exactly one
 * technique to the one before it, so the eval reads as a clean ablation:
 *   naive → +schema → +few-shot → +reasoning → +self-correct → +self-consistency → +agent
 */
export const STRATEGIES: PromptStrategy[] = [
  naive,
  schema,
  fewshot,
  decompose,
  selfCorrect,
  selfConsistency,
  agent,
];
