import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { EvalRow, QuestionItem, StrategyReport } from '../types.js';
import type { Task } from '../task.js';
import type { Llm } from '../llm.js';
import { AnthropicLlm } from '../llm.js';
import type { PromptStrategy } from '../strategies/index.js';
import { STRATEGIES } from '../strategies/index.js';
import { makeTextToSqlTask } from '../tasks/textToSql.js';

/** Median of a numeric array (sorted copy; mean of the two middles when even). */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

/**
 * Run one strategy over a task's scored question set and aggregate the metrics.
 *
 * PURE & TESTABLE: the {@link Llm} is injected, so this runs offline with a
 * MockLlm and never touches the network itself — the only I/O is reading the
 * already-open task DB to execute and score the predicted SQL.
 *
 * Per question we time the strategy's generation, execute the predicted SQL once
 * to learn whether it is *valid* (ran without error), score it against the gold
 * result set (execution-grounded — see {@link Task.score}), and record an
 * {@link EvalRow}. The report rolls those rows up into accuracy, valid-rate,
 * summed USD, and a median latency.
 */
export async function runStrategy(
  strategy: PromptStrategy,
  task: Task,
  llm: Llm,
): Promise<StrategyReport> {
  const items = task.questions();
  const rows: EvalRow[] = [];

  for (const item of items) {
    const start = Date.now();
    const result = await strategy.generate(item, task, llm);
    const latencyMs = Date.now() - start;

    const exec = task.execute(result.sql);
    const validSql = exec.ok;
    // Only a query that executed can be correct; score is the multiset compare.
    const correct = validSql && task.score(result.sql, item);

    rows.push({
      questionId: item.id,
      difficulty: item.difficulty,
      correct,
      validSql,
      usage: result.usage,
      latencyMs,
      predSql: result.sql,
    });
  }

  const n = rows.length || 1;
  const accuracy = rows.filter((r) => r.correct).length / n;
  const validRate = rows.filter((r) => r.validSql).length / n;
  const usd = rows.reduce((sum, r) => sum + r.usage.usd, 0);
  const medianLatencyMs = median(rows.map((r) => r.latencyMs));

  return {
    strategy: strategy.name,
    accuracy,
    validRate,
    usd,
    medianLatencyMs,
    rows,
  };
}

// ---------------------------------------------------------------------------
// main(): the real eval. Runs every rung over the scored set against the live
// Anthropic API and writes results.json. Network-only — never imported by tests.
// ---------------------------------------------------------------------------

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', '..', 'data');
const repoRoot = join(__dirname, '..', '..');

async function main(): Promise<void> {
  // Honesty guard: no key → do not run, do not write, exit non-zero.
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error(
      'ANTHROPIC_API_KEY is not set.\n' +
        'Set ANTHROPIC_API_KEY to run the eval (a real run hits the Anthropic API\n' +
        'and costs money). See the README "Reproduce" section. No results were written.',
    );
    process.exit(1);
    return;
  }

  const dbPath = join(dataDir, 'saas.sqlite');
  const questions: QuestionItem[] = JSON.parse(
    readFileSync(join(dataDir, 'questions.json'), 'utf8'),
  );
  const task = makeTextToSqlTask(dbPath, questions);
  const scoredCount = task.questions().length;

  const llm = new AnthropicLlm();
  const reports: StrategyReport[] = [];

  console.log(
    `Running ${STRATEGIES.length} strategies over ${scoredCount} scored questions ` +
      `(model via AnthropicLlm). This makes real API calls.\n`,
  );

  // Sequential across strategies to keep rate-limit pressure modest; runStrategy
  // is itself sequential per question for the same reason.
  for (const strategy of STRATEGIES) {
    process.stdout.write(`→ ${strategy.name} … `);
    const report = await runStrategy(strategy, task, llm);
    console.log(
      `accuracy ${(report.accuracy * 100).toFixed(1)}%  ` +
        `valid ${(report.validRate * 100).toFixed(1)}%  ` +
        `$${report.usd.toFixed(4)}  ` +
        `median ${Math.round(report.medianLatencyMs)}ms`,
    );
    reports.push(report);
  }

  const outPath = join(repoRoot, 'results.json');
  writeFileSync(outPath, JSON.stringify(reports, null, 2) + '\n', 'utf8');
  console.log(`\nWrote ${outPath}. Run \`npm run report\` to render results.md + docs/FAILURES.md.`);
}

// Run only when invoked directly (tsx src/eval/runner.ts), never on import.
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('runner.ts')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
