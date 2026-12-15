import { spendingRows } from './spending';
import type { Transaction, TransactionCoverage, TransactionSplit, Transfer } from './types';

// docs/79 — "this month" figures for the account page (D309) and the
// Categories tree (C1). Pure, so they're unit-testable like balances.ts.
// Callers pass active (non-deleted) transactions; never blended across
// currencies (docs/10).

export interface Flow {
  currency: string;
  inCents: number; // positive
  outCents: number; // positive
}

// "YYYY-MM" for local "now", matching occurredAt's local-time prefix.
export function currentMonthKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

// Money in and out of one account in a month. A split purchase counts
// through its legs, in the parent's currency (same rule as balances.ts).
export function accountMonthFlow(
  transactions: Transaction[],
  splits: TransactionSplit[],
  accountId: string,
  monthKey: string,
): Flow[] {
  const flows = new Map<string, Flow>();
  const add = (currency: string, cents: number) => {
    const f = flows.get(currency) ?? { currency, inCents: 0, outCents: 0 };
    if (cents >= 0) f.inCents += cents;
    else f.outCents -= cents;
    flows.set(currency, f);
  };
  const inMonth = new Map<string, Transaction>();
  for (const t of transactions) {
    if (!t.occurredAt.startsWith(monthKey)) continue;
    inMonth.set(t.id, t);
    if (t.accountId === accountId) add(t.currency, t.amountCents);
  }
  for (const s of splits) {
    if (s.accountId !== accountId) continue;
    const parent = inMonth.get(s.transactionId);
    if (parent) add(parent.currency, s.amountCents);
  }
  return [...flows.values()];
}

// docs/82 T-D9 — transfers into and out of one account in a month, kept
// apart from accountMonthFlow so the account page doesn't show moving
// money between the user's own accounts as income or spending. Callers
// pass active (non-deleted) transfers.
export function accountMonthTransfers(transfers: Transfer[], accountId: string, monthKey: string): Flow[] {
  const flows = new Map<string, Flow>();
  const get = (currency: string) => {
    const f = flows.get(currency) ?? { currency, inCents: 0, outCents: 0 };
    flows.set(currency, f);
    return f;
  };
  for (const tr of transfers) {
    if (!tr.occurredAt.startsWith(monthKey)) continue;
    if (tr.fromAccountId === accountId && tr.fromAmountCents > 0) get(tr.fromCurrency).outCents += tr.fromAmountCents;
    if (tr.toAccountId === accountId && tr.toAmountCents > 0) get(tr.toCurrency).inCents += tr.toAmountCents;
  }
  return [...flows.values()];
}

export interface CategoryMonth {
  // Spent (expense) or received (income), positive, per currency.
  totals: Map<string, number>;
  count: number;
}

// Per category: what was spent (expense categories) or received (income
// categories) in a month, by currency, plus how many entries. Spending is
// net of money back (docs/86 INS-D15), and an insurance refund counts in
// its expense's month (INS-D16) — see spending.ts.
export function categoryMonthTotals(
  transactions: Transaction[],
  kindOf: (categoryId: string) => 'expense' | 'income' | undefined,
  monthKey: string,
  coverages: TransactionCoverage[] = [],
): Map<string, CategoryMonth> {
  const out = new Map<string, CategoryMonth>();
  const add = (categoryId: string, currency: string, cents: number) => {
    const entry = out.get(categoryId) ?? { totals: new Map<string, number>(), count: 0 };
    entry.totals.set(currency, (entry.totals.get(currency) ?? 0) + cents);
    entry.count += 1;
    out.set(categoryId, entry);
  };
  for (const r of spendingRows(transactions, kindOf, coverages)) {
    if (!r.categoryId || !r.date.startsWith(monthKey) || kindOf(r.categoryId) !== 'expense') continue;
    add(r.categoryId, r.currency, r.cents);
  }
  for (const t of transactions) {
    if (t.deletedAt || !t.categoryId || !t.occurredAt.startsWith(monthKey) || t.amountCents <= 0) continue;
    if (kindOf(t.categoryId) === 'income') add(t.categoryId, t.currency, t.amountCents);
  }
  // A month fully refunded (or a lone return) shows nothing, never a
  // negative total.
  for (const [id, entry] of out) {
    for (const [currency, cents] of entry.totals) if (cents <= 0) entry.totals.delete(currency);
    if (entry.totals.size === 0) out.delete(id);
  }
  return out;
}
