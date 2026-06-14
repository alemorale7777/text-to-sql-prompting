import { describe, it, expect } from 'vitest';
import { renderResultsTable, renderFailures } from '../src/eval/report.js';
import { usdFromTokens } from '../src/llm.js';
import type { EvalRow, QuestionItem, StrategyReport } from '../src/types.js';

const usage = (inT: number, outT: number) => ({
  inputTokens: inT,
  outputTokens: outT,
  usd: usdFromTokens(inT, outT),
});

function row(
  questionId: string,
  difficulty: EvalRow['difficulty'],
  correct: boolean,
  predSql: string,
): EvalRow {
  return {
    questionId,
    difficulty,
    correct,
    validSql: true,
    usage: usage(100, 20),
    latencyMs: 1200,
    predSql,
  };
}

// Two strategies, given OUT of ladder order to prove the renderer reorders them.
const reports: StrategyReport[] = [
  {
    strategy: 'schema',
    accuracy: 0.5,
    validRate: 0.9,
    usd: 0.0123,
    medianLatencyMs: 1500,
    rows: [],
  },
  {
    strategy: 'naive',
    accuracy: 0.25,
    validRate: 0.8,
    usd: 0.0011,
    medianLatencyMs: 900,
    rows: [],
  },
];

const agentReport: StrategyReport = {
  strategy: 'agent',
  accuracy: 0.5,
  validRate: 1,
  usd: 0.2,
  medianLatencyMs: 4000,
  rows: [
    row('q10', 'join', false, 'SELECT * FROM subscriptions;'),
    row('q20', 'complex', false, 'SELECT count(*) FROM invoices;'),
    row('q02', 'simple', true, "SELECT email FROM users WHERE country = 'CA';"),
  ],
};

const questions: QuestionItem[] = [
  { id: 'q10', question: 'Which users have an active subscription?', goldSql: 'X', difficulty: 'join' },
  { id: 'q20', question: 'Monthly recurring revenue by plan?', goldSql: 'Y', difficulty: 'complex' },
  { id: 'q02', question: 'Emails of Canadian users?', goldSql: 'Z', difficulty: 'simple' },
];

describe('renderResultsTable()', () => {
  it('renders a markdown table with the documented header columns', () => {
    const md = renderResultsTable(reports);
    expect(md).toContain('| Strategy | Accuracy | Valid SQL | $ / run | Median ms |');
    // A separator row beneath the header.
    expect(md).toMatch(/\|\s*-+\s*\|/);
  });

  it('orders rows by the ladder (naive before schema) regardless of input order', () => {
    const md = renderResultsTable(reports);
    const naiveAt = md.indexOf('| naive ');
    const schemaAt = md.indexOf('| schema ');
    expect(naiveAt).toBeGreaterThan(-1);
    expect(schemaAt).toBeGreaterThan(-1);
    expect(naiveAt).toBeLessThan(schemaAt);
  });

  it('formats accuracy and valid-rate as percentages', () => {
    const md = renderResultsTable(reports);
    expect(md).toContain('50.0%'); // schema accuracy
    expect(md).toContain('25.0%'); // naive accuracy
    expect(md).toContain('90.0%'); // schema valid rate
  });
});

describe('renderFailures()', () => {
  it('lists only the incorrect rows, grouped by difficulty', () => {
    const md = renderFailures(agentReport, questions);
    // Difficulty group headers for the difficulties that actually have failures.
    expect(md).toContain('join');
    expect(md).toContain('complex');
    // The correct q02 (simple) must NOT appear.
    expect(md).not.toContain('q02');
    expect(md).not.toContain('Emails of Canadian users');
  });

  it('shows the question text and predicted SQL for each failure', () => {
    const md = renderFailures(agentReport, questions);
    expect(md).toContain('Which users have an active subscription?');
    expect(md).toContain('SELECT * FROM subscriptions;');
    expect(md).toContain('Monthly recurring revenue by plan?');
    expect(md).toContain('SELECT count(*) FROM invoices;');
  });
});
