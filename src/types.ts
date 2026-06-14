export type Difficulty = 'simple' | 'join' | 'complex';
export interface QuestionItem { id: string; question: string; goldSql: string; difficulty: Difficulty; isExemplar?: boolean; }
export interface Usage { inputTokens: number; outputTokens: number; usd: number; }
export interface StrategyResult { sql: string; usage: Usage; attempts: number; }
export interface EvalRow { questionId: string; difficulty: Difficulty; correct: boolean; validSql: boolean; usage: Usage; latencyMs: number; predSql: string; }
export interface StrategyReport { strategy: string; accuracy: number; validRate: number; usd: number; medianLatencyMs: number; rows: EvalRow[]; }
