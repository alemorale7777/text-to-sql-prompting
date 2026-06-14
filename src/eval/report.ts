import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { EvalRow, QuestionItem, StrategyReport } from '../types.js';
import { STRATEGIES } from '../strategies/index.js';

/** Ladder order (naive → … → agent), the canonical row order for every render. */
const LADDER_ORDER: string[] = STRATEGIES.map((s) => s.name);

/** Human-readable label for each difficulty bucket in the failure report. */
const DIFFICULTY_ORDER: ReadonlyArray<EvalRow['difficulty']> = ['simple', 'join', 'complex'];

/** Sort reports into ladder order; unknown strategies fall to the end, stably. */
function inLadderOrder(reports: StrategyReport[]): StrategyReport[] {
  const rank = (name: string) => {
    const i = LADDER_ORDER.indexOf(name);
    return i === -1 ? LADDER_ORDER.length : i;
  };
  return [...reports].sort((a, b) => rank(a.strategy) - rank(b.strategy));
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * Render the headline results table: one row per strategy in ladder order, with
 * accuracy and valid-SQL as percentages, cost summed per run, and median latency.
 *
 * Pure: takes the in-memory reports, returns a markdown string. The ablation
 * reads top-to-bottom — each rung adds one technique to the one above it.
 */
export function renderResultsTable(reports: StrategyReport[]): string {
  const header = '| Strategy | Accuracy | Valid SQL | $ / run | Median ms |';
  const sep = '| --- | --- | --- | --- | --- |';
  const lines = inLadderOrder(reports).map((r) => {
    return `| ${r.strategy} | ${pct(r.accuracy)} | ${pct(r.validRate)} | ` +
      `$${r.usd.toFixed(4)} | ${Math.round(r.medianLatencyMs)} |`;
  });
  return [header, sep, ...lines].join('\n') + '\n';
}

/**
 * Render the agent rung's INCORRECT predictions, grouped by difficulty.
 *
 * This is the candid half of the eval: showing exactly which questions the best
 * strategy still gets wrong (and the SQL it produced) is more honest — and more
 * useful — than a single headline number. Correct rows are omitted.
 */
export function renderFailures(agentReport: StrategyReport, questions: QuestionItem[]): string {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const failures = agentReport.rows.filter((r) => !r.correct);

  const parts: string[] = [
    `# Failure analysis — \`${agentReport.strategy}\` strategy`,
    '',
    failures.length === 0
      ? '_No incorrect predictions in this run._'
      : `${failures.length} of ${agentReport.rows.length} scored questions were answered ` +
        `incorrectly by the \`${agentReport.strategy}\` strategy. Grouped by difficulty:`,
    '',
  ];

  for (const difficulty of DIFFICULTY_ORDER) {
    const group = failures.filter((r) => r.difficulty === difficulty);
    if (group.length === 0) continue;
    parts.push(`## ${difficulty} (${group.length})`, '');
    for (const r of group) {
      const q = byId.get(r.questionId);
      const questionText = q?.question ?? '(question text unavailable)';
      parts.push(
        `- **${r.questionId}** — ${questionText}`,
        '',
        '  Predicted SQL:',
        '',
        '  ```sql',
        ...r.predSql.split('\n').map((l) => `  ${l}`),
        '  ```',
        '',
      );
    }
  }

  return parts.join('\n').trimEnd() + '\n';
}

// ---------------------------------------------------------------------------
// Honest placeholders — used when results.json is absent. NO fabricated numbers.
// ---------------------------------------------------------------------------

const REPRODUCE_CMD = 'npm run build:db && npm run eval && npm run report';

/** The placeholder results.md: real header, empty (—) table, honest note. */
export function placeholderResultsMd(): string {
  const header = '| Strategy | Accuracy | Valid SQL | $ / run | Median ms |';
  const sep = '| --- | --- | --- | --- | --- |';
  const rows = LADDER_ORDER.map((name) => `| ${name} | — | — | — | — |`);
  return [
    '# Results — text-to-SQL prompting ladder',
    '',
    '> These numbers are produced by a **real** eval run against the Anthropic API.',
    '> They are intentionally blank here so nothing is fabricated. To populate them:',
    '>',
    '> ```bash',
    `> ${REPRODUCE_CMD}`,
    '> ```',
    '',
    header,
    sep,
    ...rows,
    '',
    '_(run `npm run eval` with `ANTHROPIC_API_KEY` set to populate this table)_',
    '',
  ].join('\n');
}

/** The placeholder docs/FAILURES.md: explains it is populated by a real run. */
export function placeholderFailuresMd(): string {
  return [
    '# Failure analysis — `agent` strategy',
    '',
    '> This file lists the questions the best (`agent`) strategy still answers',
    '> incorrectly, with the SQL it produced — the candid half of the eval.',
    '>',
    '> It is blank until a real run populates it (no fabricated failures):',
    '>',
    '> ```bash',
    `> ${REPRODUCE_CMD}`,
    '> ```',
    '',
    '_(run `npm run eval` with `ANTHROPIC_API_KEY` set, then `npm run report`, to populate this file)_',
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// main(): read results.json → write results.md + docs/FAILURES.md. If results
// are absent, write the honest placeholders instead of crashing.
// ---------------------------------------------------------------------------

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..', '..');
const dataDir = join(repoRoot, 'data');

function main(): void {
  const resultsPath = join(repoRoot, 'results.json');
  const resultsMdPath = join(repoRoot, 'results.md');
  const docsDir = join(repoRoot, 'docs');
  const failuresPath = join(docsDir, 'FAILURES.md');
  if (!existsSync(docsDir)) mkdirSync(docsDir, { recursive: true });

  if (!existsSync(resultsPath)) {
    writeFileSync(resultsMdPath, placeholderResultsMd(), 'utf8');
    writeFileSync(failuresPath, placeholderFailuresMd(), 'utf8');
    console.log(
      'results.json not found — wrote honest PLACEHOLDER results.md + docs/FAILURES.md.\n' +
        `Run \`${REPRODUCE_CMD}\` (with ANTHROPIC_API_KEY) to populate them with real numbers.`,
    );
    return;
  }

  const reports: StrategyReport[] = JSON.parse(readFileSync(resultsPath, 'utf8'));
  const questions: QuestionItem[] = JSON.parse(
    readFileSync(join(dataDir, 'questions.json'), 'utf8'),
  );

  const table = renderResultsTable(reports);
  const resultsMd = [
    '# Results — text-to-SQL prompting ladder',
    '',
    'Execution-grounded accuracy of each prompting rung over the scored question',
    'set. Generated by `npm run report` from a real `npm run eval` run.',
    '',
    table,
  ].join('\n');
  writeFileSync(resultsMdPath, resultsMd, 'utf8');

  const agentReport =
    reports.find((r) => r.strategy === 'agent') ?? reports[reports.length - 1];
  if (agentReport) {
    writeFileSync(failuresPath, renderFailures(agentReport, questions), 'utf8');
  }

  console.log(`Wrote results.md and docs/FAILURES.md from ${resultsPath}.`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('report.ts')) {
  main();
}
