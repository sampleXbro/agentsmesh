/** Rovo Dev permission decisions, from the loosest to the strictest. */
export type Decision = 'allow' | 'ask' | 'deny';

export const DECISIONS: readonly Decision[] = ['allow', 'ask', 'deny'];

export function isDecision(value: unknown): value is Decision {
  return value === 'allow' || value === 'ask' || value === 'deny';
}

/** An unknown value ranks like `allow`: only a stricter decision may replace it. */
export function isStricter(next: unknown, current: unknown): boolean {
  const rank = (value: unknown): number => (isDecision(value) ? DECISIONS.indexOf(value) : 0);
  return rank(next) > rank(current);
}
