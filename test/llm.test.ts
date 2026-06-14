import { describe, it, expect } from 'vitest';
import { extractSql, usdFromTokens, MockLlm, MODEL } from '../src/llm.js';

describe('extractSql', () => {
  it('pulls SQL from a single fenced ```sql block', () => {
    const text = 'Here is the query:\n```sql\nSELECT * FROM users;\n```\nDone.';
    expect(extractSql(text)).toBe('SELECT * FROM users;');
  });

  it('returns the LAST fenced block when there are multiple', () => {
    const text = [
      '```sql',
      'SELECT 1;',
      '```',
      'On reflection, this is better:',
      '```sql',
      'SELECT 2 FROM plans;',
      '```',
    ].join('\n');
    expect(extractSql(text)).toBe('SELECT 2 FROM plans;');
  });

  it('returns trimmed text when there is no fence', () => {
    expect(extractSql('  SELECT name FROM users;  ')).toBe('SELECT name FROM users;');
  });

  it('keeps inner semicolons but strips a trailing semicolon-only artifact', () => {
    const text = '```sql\nSELECT a; SELECT b;\n;\n```';
    // Inner SQL preserved; the dangling trailing `;` line is trimmed away.
    expect(extractSql(text)).toBe('SELECT a; SELECT b;');
  });

  it('handles a bare ``` fence (no sql tag) by returning its contents', () => {
    const text = '```\nSELECT 7;\n```';
    expect(extractSql(text)).toBe('SELECT 7;');
  });
});

describe('usdFromTokens', () => {
  it('computes cost from pinned per-MTok rates', () => {
    // claude-sonnet-4-6: $3.00 / MTok input, $15.00 / MTok output.
    // 1_000_000 input + 1_000_000 output => 3 + 15 = 18 USD.
    expect(usdFromTokens(1_000_000, 1_000_000)).toBeCloseTo(18, 6);
    // 100 input + 20 output => 100/1e6*3 + 20/1e6*15 = 0.0003 + 0.0003 = 0.0006.
    expect(usdFromTokens(100, 20)).toBeCloseTo(0.0006, 9);
    expect(usdFromTokens(0, 0)).toBe(0);
  });
});

describe('MockLlm', () => {
  it('exposes a pinned MODEL id', () => {
    expect(typeof MODEL).toBe('string');
    expect(MODEL.length).toBeGreaterThan(0);
  });

  it('returns queued canned responses and records the calls', async () => {
    const mock = new MockLlm(['```sql\nSELECT 1;\n```', 'second']);
    const r1 = await mock.complete('sys-A', 'user-A');
    const r2 = await mock.complete('sys-B', 'user-B');

    expect(r1.text).toBe('```sql\nSELECT 1;\n```');
    expect(r2.text).toBe('second');

    expect(mock.calls).toHaveLength(2);
    expect(mock.calls[0]).toMatchObject({ system: 'sys-A', user: 'user-A' });
    expect(mock.calls[1]).toMatchObject({ system: 'sys-B', user: 'user-B' });
  });

  it('returns a stubbed Usage with usd derived from usdFromTokens', async () => {
    const mock = new MockLlm(['x']);
    const { usage } = await mock.complete('s', 'u');
    expect(usage.inputTokens).toBeGreaterThan(0);
    expect(usage.outputTokens).toBeGreaterThan(0);
    expect(usage.usd).toBeCloseTo(usdFromTokens(usage.inputTokens, usage.outputTokens), 9);
  });

  it('accepts a function responder', async () => {
    const mock = new MockLlm((system, user) => `${system}|${user}`);
    const { text } = await mock.complete('S', 'U');
    expect(text).toBe('S|U');
  });
});
