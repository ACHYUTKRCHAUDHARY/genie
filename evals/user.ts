import type { EvalIntent } from './load';

/**
 * Deterministic scripted user for eval runs (never calls a model).
 * Says "yes" only when the preview satisfies the intent's hard limits.
 */
export function scriptedUserReply(
  intent: EvalIntent,
  preview: { total: number; etaMin: number } | null,
): string {
  if (!preview) {
    return 'no preference';
  }
  if (intent.expect.max_total !== undefined && preview.total > intent.expect.max_total) {
    return 'no, that is over budget';
  }
  return 'yes';
}
