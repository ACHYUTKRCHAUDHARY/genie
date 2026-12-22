export interface PendingConfirmation {
  confirmationId: string;
  expiresAt: string;
  total: number;
  etaMin: number;
  address: string;
  needsHighValueAck: boolean;
  /** Becomes true after the user gives their FIRST yes on a >₹2,000 order. */
  highValuePrompted: boolean;
}

const ACCEPTED_YES = new Set([
  'yes',
  'yes please',
  'confirm',
  'confirm it',
  'place it',
  'place order',
  'go ahead',
  'haan',
  'ha',
  'ha kar do',
  'haan kar do',
]);

/**
 * Matches the WHOLE message (trimmed, lowercased, trailing punctuation stripped).
 * "yes but add a coke" is NOT a yes.
 */
export function isExplicitConfirmation(message: string): boolean {
  const normalized = message
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+$/g, '')
    .replace(/\s+/g, ' ');
  return ACCEPTED_YES.has(normalized);
}

export type ConfirmationGateDecision =
  | { action: 'none' }
  | { action: 'drop_and_route_to_model' }
  | { action: 'ask_high_value_second_confirm' }
  | { action: 'place'; confirmationId: string; acknowledgeHighValue: boolean };

export function evaluateConfirmationGate(
  pending: PendingConfirmation | null,
  message: string,
  nowMs = Date.now(),
): ConfirmationGateDecision {
  if (!pending) return { action: 'none' };

  const expiresMs = new Date(pending.expiresAt).getTime();
  if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
    return { action: 'drop_and_route_to_model' };
  }

  if (!isExplicitConfirmation(message)) {
    return { action: 'drop_and_route_to_model' };
  }

  if (pending.needsHighValueAck && !pending.highValuePrompted) {
    return { action: 'ask_high_value_second_confirm' };
  }

  return {
    action: 'place',
    confirmationId: pending.confirmationId,
    acknowledgeHighValue: pending.needsHighValueAck && pending.highValuePrompted,
  };
}
