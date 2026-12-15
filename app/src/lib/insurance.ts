// docs/86 — health insurance: which categories are health, and the money
// back that reduces spending.

import type { Category, TransactionCoverage } from './types';

// INS-D17 — the starter Health group and the four children a plan usually
// covers. Marked on the server by the migration, and on a device's own
// seed / one-time backfill. (Not Fitness/Gym, which some installs have.)
export const STARTER_HEALTH_CATEGORY_IDS: ReadonlySet<string> = new Set([
  'cat-health',
  'cat-health-medical',
  'cat-health-dental',
  'cat-health-pharmacy',
  'cat-health-vision',
]);

export function isHealthCategory(category: Pick<Category, 'isHealth'> | undefined): boolean {
  return !!category?.isHealth;
}

// The live coverage rows of one expense, counter coverage first.
export function coveragesOf(all: TransactionCoverage[], transactionId: string): TransactionCoverage[] {
  return all
    .filter((c) => c.transactionId === transactionId && !c.deletedAt)
    .sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind === 'counter' ? -1 : 1));
}
