// docs/86 INS-D15/INS-D16 — what counts as spending, with money back.
//
// An expense (a negative amount) is spending on its own date, in its own
// category, whatever that category's kind (as before). A positive amount
// in an *expense* category is money back: it reduces that category and is
// never income. A refund linked to an expense (a received insurance claim,
// or a store refund linked to its purchase, docs/90 R-D2) counts on that
// expense's date, so a December purchase refunded in January lowers
// December. Unlinked money back counts on its own date. Balance
// adjustments are never spending.

import { isAdjustment } from './balanceAdjustment';
import type { Transaction, TransactionCoverage } from './types';

export interface SpendingRow {
  transactionId: string;
  categoryId: string | null;
  currency: string;
  date: string; // local "YYYY-MM-DD" the amount counts on
  cents: number; // > 0 spent, < 0 money back
  private: boolean; // docs/77 "Only me"
}

type Tx = Pick<
  Transaction,
  'id' | 'categoryId' | 'amountCents' | 'currency' | 'occurredAt' | 'deletedAt' | 'privateToProfileId' | 'refundOfTransactionId'
>;

export function spendingRows(
  transactions: Tx[],
  kindOf: (categoryId: string) => 'expense' | 'income' | undefined,
  coverages: Pick<TransactionCoverage, 'transactionId' | 'reimbursementTransactionId' | 'deletedAt'>[] = [],
): SpendingRow[] {
  const liveById = new Map(transactions.filter((t) => !t.deletedAt).map((t) => [t.id, t]));
  // refund id -> the date of the expense it reimburses
  const refundDate = new Map<string, string>();
  for (const c of coverages) {
    if (c.deletedAt || !c.reimbursementTransactionId) continue;
    const expense = liveById.get(c.transactionId);
    if (expense) refundDate.set(c.reimbursementTransactionId, expense.occurredAt.slice(0, 10));
  }
  for (const t of liveById.values()) {
    const purchase = t.refundOfTransactionId ? liveById.get(t.refundOfTransactionId) : undefined;
    if (purchase && !refundDate.has(t.id)) refundDate.set(t.id, purchase.occurredAt.slice(0, 10));
  }
  const rows: SpendingRow[] = [];
  for (const t of liveById.values()) {
    if (t.amountCents === 0 || isAdjustment(t)) continue;
    if (t.amountCents < 0) {
      rows.push(row(t, t.occurredAt.slice(0, 10), -t.amountCents));
      continue;
    }
    if (!t.categoryId || kindOf(t.categoryId) !== 'expense') continue;
    rows.push(row(t, refundDate.get(t.id) ?? t.occurredAt.slice(0, 10), -t.amountCents));
  }
  return rows;
}

function row(t: Tx, date: string, cents: number): SpendingRow {
  return {
    transactionId: t.id,
    categoryId: t.categoryId,
    currency: t.currency,
    date,
    cents,
    private: !!t.privateToProfileId,
  };
}

// Income totals count only income categories (money back is never income).
export function isMoneyBack(t: Pick<Transaction, 'amountCents' | 'categoryId'>, kindOf: (categoryId: string) => 'expense' | 'income' | undefined): boolean {
  return t.amountCents > 0 && !!t.categoryId && kindOf(t.categoryId) === 'expense';
}
