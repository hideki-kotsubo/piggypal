import type { ScheduledPayment, Transaction, Transfer } from './types';
import type { TransactionFilters } from './filterTransactions';

// docs/82 T-D14 — transfers in the lists. Pure, like filterTransactions.ts.
//
// A transfer is its own row type (never a Transaction, D337), so lists
// merge the two into one date-ordered sequence of entries.

export type ListEntry =
  | { kind: 'tx'; id: string; occurredAt: string; tx: Transaction }
  | { kind: 'transfer'; id: string; occurredAt: string; transfer: Transfer };

export function mergeEntries(transactions: Transaction[], transfers: Transfer[]): ListEntry[] {
  const entries: ListEntry[] = [
    ...transactions.map((tx) => ({ kind: 'tx' as const, id: tx.id, occurredAt: tx.occurredAt, tx })),
    ...transfers.map((transfer) => ({ kind: 'transfer' as const, id: transfer.id, occurredAt: transfer.occurredAt, transfer })),
  ];
  return entries.sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : a.occurredAt > b.occurredAt ? -1 : 0));
}

// Same filters as transactions. A transfer has no category and no
// location, so either filter hides it. Search looks at the note and both
// account names.
export function filterTransfers(
  all: Transfer[],
  f: TransactionFilters,
  accountName: (accountId: string) => string,
): Transfer[] {
  if (f.categoryId || f.merchant) return [];
  if (f.types.length > 0 && !f.types.includes('transfer')) return [];
  const q = f.q.trim().toLowerCase();
  return all.filter((tr) => {
    if (q) {
      const haystack = `${tr.note ?? ''} ${accountName(tr.fromAccountId)} ${accountName(tr.toAccountId)}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    if (f.accountId && tr.fromAccountId !== f.accountId && tr.toAccountId !== f.accountId) return false;
    const day = tr.occurredAt.slice(0, 10);
    if (f.dateFrom && day < f.dateFrom) return false;
    if (f.dateTo && day > f.dateTo) return false;
    return true;
  });
}

// What a transfer moves for one account: negative on the from side,
// positive on the to side, each in its own currency. Null when the
// account is neither side.
export function transferAmountFor(tr: Transfer, accountId: string): { cents: number; currency: string } | null {
  if (tr.fromAccountId === accountId) return { cents: -tr.fromAmountCents, currency: tr.fromCurrency };
  if (tr.toAccountId === accountId) return { cents: tr.toAmountCents, currency: tr.toCurrency };
  return null;
}

// Totals for a list: transactions as given, plus — only when the list is
// one account's (accountId set) — that account's side of each transfer,
// so the figure matches the account's balance movement. Without an
// account, transfers move money between the user's own accounts and add
// nothing (T-D2, never spending or income).
export function entryTotals(
  entries: ListEntry[],
  txAmount: (tx: Transaction) => number,
  accountId: string | null,
): { currency: string; cents: number }[] {
  const totals = new Map<string, number>();
  const add = (currency: string, cents: number) => totals.set(currency, (totals.get(currency) ?? 0) + cents);
  for (const e of entries) {
    if (e.kind === 'tx') add(e.tx.currency, txAmount(e.tx));
    else if (accountId) {
      const side = transferAmountFor(e.transfer, accountId);
      if (side) add(side.currency, side.cents);
    }
  }
  return [...totals.entries()].map(([currency, cents]) => ({ currency, cents }));
}

// docs/82 — both sides of each transfer, shaped like split legs, for
// referencedAccountIds (seed.ts): a starter account used only in a
// transfer is not "untouched" and must not be dropped.
export function transferAccountRefs(transfers: Transfer[]): { accountId: string }[] {
  return transfers.flatMap((tr) => [{ accountId: tr.fromAccountId }, { accountId: tr.toAccountId }]);
}

// docs/82 phase 4 — a scheduled transfer's destination counts as use too
// (its From side is the rule's accountId, already counted).
export function scheduleTargetRefs(rules: Pick<ScheduledPayment, 'toAccountId'>[]): { accountId: string }[] {
  return rules.flatMap((r) => (r.toAccountId ? [{ accountId: r.toAccountId }] : []));
}
