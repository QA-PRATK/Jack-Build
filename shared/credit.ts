export type CreditStatus = 'none' | 'ok' | 'near' | 'exceeded';

/** none = no limit set, near = 80% or more of the limit used, exceeded = at or above the limit. */
export function creditStatus(limit: number, outstanding: number): CreditStatus {
  if (limit <= 0) return 'none';
  if (outstanding >= limit) return 'exceeded';
  if (outstanding * 5 >= limit * 4) return 'near';
  return 'ok';
}
