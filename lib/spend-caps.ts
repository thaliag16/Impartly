// Daily caps on paid model calls (UTC days), read from the environment. The database counts
// (supabase/migrations/*_daily_spend_caps.sql); these are the limits it counts against.
// Answers per person per day is MAX_ANSWERS_PER_DAY (lib/answer/prompt.ts).
//
// Every cap always applies: a missing or mistyped value means the default, and a huge one
// is held to a ceiling, so no setting can mean "no limit". 0 turns the paid call off.

export interface SpendCaps {
  /** Spoken answers a day across the whole app. */
  answersTotal: number;
  /** Summaries a day for one person. */
  summariesPerUser: number;
  /** Summaries a day across the whole app. */
  summariesTotal: number;
}

/** About 2.5 times the busiest day so far for one person (21 summaries). */
export const DEFAULT_SUMMARIES_PER_USER_PER_DAY = 50;
export const DEFAULT_SUMMARIES_PER_DAY = 300;
export const DEFAULT_TOTAL_ANSWERS_PER_DAY = 50;

function capFromEnv(raw: string | undefined, fallback: number, ceiling: number): number {
  const value = raw?.trim() ?? "";
  if (!/^-?\d+$/.test(value)) return fallback;
  return Math.min(Math.max(Number(value), 0), ceiling);
}

export function spendCapsFromEnv(env: Record<string, string | undefined>): SpendCaps {
  return {
    answersTotal: capFromEnv(env.MAX_TOTAL_ANSWERS_PER_DAY, DEFAULT_TOTAL_ANSWERS_PER_DAY, 2_000),
    summariesPerUser: capFromEnv(env.MAX_SUMMARIES_PER_DAY, DEFAULT_SUMMARIES_PER_USER_PER_DAY, 500),
    summariesTotal: capFromEnv(env.MAX_TOTAL_SUMMARIES_PER_DAY, DEFAULT_SUMMARIES_PER_DAY, 10_000),
  };
}
