import Anthropic from '@anthropic-ai/sdk';
import type { Usage } from './types.js';

/**
 * The Claude model used for the eval.
 *
 * Pinned to Claude Sonnet 4.6 — the best speed/intelligence balance for a
 * many-request text-to-SQL eval where per-call cost matters. The agent rung may
 * override per-call later; this is the default.
 */
export const MODEL = 'claude-sonnet-4-6';

/**
 * Per-MTok prices in USD for {@link MODEL}.
 *
 * Source: Anthropic model pricing for claude-sonnet-4-6 — $3.00 / 1M input
 * tokens, $15.00 / 1M output tokens (figures current as of 2026-05, per the
 * Anthropic pricing table). These are kept as named constants so the cost
 * figure is honest and trivially adjustable if pricing changes — update both
 * numbers here and every reported USD value stays correct.
 */
export const PRICE_PER_MTOK_INPUT_USD = 3.0;
export const PRICE_PER_MTOK_OUTPUT_USD = 15.0;

const MTOK = 1_000_000;

/** Compute USD cost from input/output token counts using the pinned per-MTok rates. */
export function usdFromTokens(inputTokens: number, outputTokens: number): number {
  return (
    (inputTokens / MTOK) * PRICE_PER_MTOK_INPUT_USD +
    (outputTokens / MTOK) * PRICE_PER_MTOK_OUTPUT_USD
  );
}

export interface Llm {
  complete(
    system: string,
    user: string,
    opts?: { temperature?: number },
  ): Promise<{ text: string; usage: Usage }>;
}

/**
 * Extract a SQL query from a model response.
 *
 * - If the text contains ```sql ... ``` (or bare ``` ... ```) fenced blocks,
 *   returns the contents of the LAST such block.
 * - Otherwise returns the whole text, trimmed.
 * - In both cases, trailing semicolon-only lines (dangling `;` artifacts) are
 *   stripped, while semicolons inside the SQL are preserved.
 */
export function extractSql(text: string): string {
  // Prefer ```sql fences; fall back to bare ``` fences.
  const sqlFences = [...text.matchAll(/```sql\s*\n?([\s\S]*?)```/gi)];
  const anyFences = sqlFences.length > 0 ? sqlFences : [...text.matchAll(/```\s*\n?([\s\S]*?)```/g)];

  let body: string;
  if (anyFences.length > 0) {
    body = anyFences[anyFences.length - 1]![1] ?? '';
  } else {
    body = text;
  }

  // Trim outer whitespace, then drop any *dangling* semicolon-only artifacts —
  // lone `;` lines/tokens separated from the SQL by whitespace — while keeping a
  // single statement-terminating `;` attached to the SQL body.
  // e.g. "SELECT a; SELECT b;\n;"  -> "SELECT a; SELECT b;"
  //      "SELECT 1;\n  ;  ;"       -> "SELECT 1;"
  let cleaned = body.trim();
  // Repeatedly peel a trailing run of whitespace followed by a bare `;`.
  cleaned = cleaned.replace(/(?:\s+;)+\s*$/g, '').trim();
  return cleaned;
}

/** Map an SDK message response's usage to our Usage type. */
function usageFromResponse(usage: { input_tokens: number; output_tokens: number }): Usage {
  const inputTokens = usage.input_tokens;
  const outputTokens = usage.output_tokens;
  return { inputTokens, outputTokens, usd: usdFromTokens(inputTokens, outputTokens) };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Concatenate all text blocks from an SDK message response. */
function textFromContent(content: Anthropic.Messages.ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

/**
 * Real Anthropic-backed LLM. Reads ANTHROPIC_API_KEY from the environment.
 * Retries once on 429 / 5xx with a short backoff.
 */
export class AnthropicLlm implements Llm {
  private client: Anthropic | null = null;
  private maxTokens: number;

  constructor(opts: { maxTokens?: number } = {}) {
    this.maxTokens = opts.maxTokens ?? 1024;
  }

  private getClient(): Anthropic {
    if (this.client) return this.client;
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new Error(
        'ANTHROPIC_API_KEY is not set — cannot call the Anthropic API. Set it in your environment.',
      );
    }
    this.client = new Anthropic();
    return this.client;
  }

  async complete(
    system: string,
    user: string,
    opts: { temperature?: number } = {},
  ): Promise<{ text: string; usage: Usage }> {
    const client = this.getClient();

    const request = () =>
      client.messages.create({
        model: MODEL,
        max_tokens: this.maxTokens,
        system,
        messages: [{ role: 'user', content: user }],
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      });

    let response: Anthropic.Messages.Message;
    try {
      response = await request();
    } catch (err) {
      if (isRetryable(err)) {
        await sleep(750);
        response = await request();
      } else {
        throw err;
      }
    }

    return { text: textFromContent(response.content), usage: usageFromResponse(response.usage) };
  }
}

/** True for transient errors worth one retry (429 rate limit, 5xx server/overload). */
function isRetryable(err: unknown): boolean {
  if (err instanceof Anthropic.RateLimitError) return true;
  if (err instanceof Anthropic.InternalServerError) return true;
  if (err instanceof Anthropic.APIError && typeof err.status === 'number') {
    return err.status === 429 || err.status >= 500;
  }
  return false;
}

type Responder = string[] | ((system: string, user: string) => string);

/**
 * Test double for {@link Llm}. Returns canned responses (cycling through an
 * array, or computed by a function) and records every (system, user) call.
 * Never touches the network. Usage is a fixed stub with usd derived honestly
 * from {@link usdFromTokens}.
 */
export class MockLlm implements Llm {
  readonly calls: Array<{ system: string; user: string; temperature?: number }> = [];
  private responder: Responder;
  private index = 0;
  private stubInputTokens: number;
  private stubOutputTokens: number;

  constructor(
    responder: Responder,
    stub: { inputTokens?: number; outputTokens?: number } = {},
  ) {
    this.responder = responder;
    this.stubInputTokens = stub.inputTokens ?? 100;
    this.stubOutputTokens = stub.outputTokens ?? 20;
  }

  async complete(
    system: string,
    user: string,
    opts: { temperature?: number } = {},
  ): Promise<{ text: string; usage: Usage }> {
    this.calls.push({ system, user, temperature: opts.temperature });

    let text: string;
    if (typeof this.responder === 'function') {
      text = this.responder(system, user);
    } else {
      const arr = this.responder;
      // Cycle through the queued responses (clamp to last once exhausted).
      const i = Math.min(this.index, arr.length - 1);
      text = arr[i] ?? '';
      this.index += 1;
    }

    const usage: Usage = {
      inputTokens: this.stubInputTokens,
      outputTokens: this.stubOutputTokens,
      usd: usdFromTokens(this.stubInputTokens, this.stubOutputTokens),
    };
    return { text, usage };
  }
}
