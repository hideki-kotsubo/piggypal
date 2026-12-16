// docs/90 — refunds linked to the purchase they give money back for.

import type { Transaction } from './types';

type Tx = Pick<Transaction, 'id' | 'amountCents' | 'deletedAt' | 'refundOfTransactionId' | 'occurredAt'>;

// A purchase's live refunds, oldest first.
export function refundsOf<T extends Tx>(all: T[], purchaseId: string): T[] {
  return all
    .filter((t) => !t.deletedAt && t.refundOfTransactionId === purchaseId && t.amountCents > 0)
    .sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : 1));
}

// Refunded cents per purchase id, for list rows. Cached per transactions
// array, so a long list builds it once per change, not once per row.
const cache = new WeakMap<readonly Tx[], Map<string, number>>();
export function refundedByPurchase(all: readonly Tx[]): Map<string, number> {
  let map = cache.get(all);
  if (!map) {
    map = new Map();
    for (const t of all) {
      if (t.deletedAt || !t.refundOfTransactionId || t.amountCents <= 0) continue;
      map.set(t.refundOfTransactionId, (map.get(t.refundOfTransactionId) ?? 0) + t.amountCents);
    }
    cache.set(all, map);
  }
  return map;
}
