import type { Transaction, TransactionSplit } from './types';

// docs/18 — pure filtering/aggregation, no React/store imports, so it's
// easy to reason about (and test later) independent of the UI that drives
// it. TransactionList owns turning URL search params into this shape.

// Record types for the Type filter: a transaction is an expense or income
// by its sign ($0 counts as an expense, like a blank "+" record); a
// transfer is its own row (docs/82).
export type RecordType = 'expense' | 'income' | 'transfer';
export const RECORD_TYPES: readonly RecordType[] = ['expense', 'income', 'transfer'];

export interface TransactionFilters {
  q: string;
  // Any combination; empty means all (no filter). parseTypes() keeps it
  // canonical: known values, fixed order, and all three collapse to [].
  types: RecordType[];
  categoryId: string | null;
  accountId: string | null;
  merchant: string | null;
  dateFrom: string | null; // YYYY-MM-DD, inclusive
  dateTo: string | null; // YYYY-MM-DD, inclusive
}

export const EMPTY_FILTERS: TransactionFilters = {
  q: '',
  types: [],
  categoryId: null,
  accountId: null,
  merchant: null,
  dateFrom: null,
  dateTo: null,
};

// URL form: "expense,transfer". Unknown values are dropped; all three is
// the same as none.
export function parseTypes(param: string | null): RecordType[] {
  const wanted = new Set((param ?? '').split(','));
  const types = RECORD_TYPES.filter((t) => wanted.has(t));
  return types.length === RECORD_TYPES.length ? [] : types;
}

export function toggleType(types: RecordType[], type: RecordType): RecordType[] {
  const next = types.includes(type) ? types.filter((t) => t !== type) : [...types, type];
  return parseTypes(next.join(','));
}

// docs/90 R-D3 — money back (a positive amount in an expense category: a
// refund, an insurance reimbursement) is part of Expense, not Income.
export function recordTypeOf(
  t: Pick<Transaction, 'amountCents' | 'categoryId'>,
  kindOf?: (categoryId: string) => 'expense' | 'income' | undefined,
): 'expense' | 'income' {
  if (t.amountCents <= 0) return 'expense';
  return t.categoryId && kindOf?.(t.categoryId) === 'expense' ? 'expense' : 'income';
}

export function hasActiveFilters(f: TransactionFilters): boolean {
  return f.q !== '' || f.types.length > 0 || f.categoryId !== null || f.accountId !== null || f.merchant !== null || f.dateFrom !== null || f.dateTo !== null;
}

// docs/50 — a split purchase has no accountId of its own; it reaches an
// account through its legs. This account's share of each split purchase
// it's part of, keyed by transaction id.
export function accountShares(splits: TransactionSplit[], accountId: string): Map<string, number> {
  const shares = new Map<string, number>();
  for (const s of splits) {
    if (s.accountId === accountId) shares.set(s.transactionId, (shares.get(s.transactionId) ?? 0) + s.amountCents);
  }
  return shares;
}

export function filterTransactions(
  all: Transaction[],
  f: TransactionFilters,
  splits: TransactionSplit[] = [],
  kindOf?: (categoryId: string) => 'expense' | 'income' | undefined,
): Transaction[] {
  const q = f.q.trim().toLowerCase();
  const shares = f.accountId ? accountShares(splits, f.accountId) : null;
  return all.filter((t) => {
    if (q) {
      const haystack = `${t.note ?? ''} ${t.merchant ?? ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    if (f.types.length > 0 && !f.types.includes(recordTypeOf(t, kindOf))) return false;
    if (f.categoryId && t.categoryId !== f.categoryId) return false;
    if (f.accountId && t.accountId !== f.accountId && !shares?.has(t.id)) return false;
    if (f.merchant && t.merchant !== f.merchant) return false;
    const day = t.occurredAt.slice(0, 10);
    if (f.dateFrom && day < f.dateFrom) return false;
    if (f.dateTo && day > f.dateTo) return false;
    return true;
  });
}

// docs/10: currencies are tracked side by side, never summed/converted —
// same convention store.balancesFor already uses for account balances.
// One line per currency actually present in the filtered set, not one
// blended number.
// `amountOf` lets an account-filtered list count only that account's
// share of a split purchase (docs/50), matching its balance.
export function totalsByCurrency(
  filtered: Transaction[],
  amountOf: (t: Transaction) => number = (t) => t.amountCents,
): { currency: string; cents: number }[] {
  const totals = new Map<string, number>();
  for (const t of filtered) {
    totals.set(t.currency, (totals.get(t.currency) ?? 0) + amountOf(t));
  }
  return [...totals.entries()].map(([currency, cents]) => ({ currency, cents }));
}

export type DatePreset = 'week' | 'month' | 'lastMonth';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
// Local date construction, not toISOString() — same reasoning as
// seed.ts's isoDaysAgo: toISOString() is UTC and can land on the wrong
// calendar day in the evening for a negative-offset timezone.
function localISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function presetRange(preset: DatePreset, today: Date = new Date()): { from: string; to: string } {
  if (preset === 'week') {
    const from = new Date(today);
    from.setDate(from.getDate() - 6);
    return { from: localISODate(from), to: localISODate(today) };
  }
  if (preset === 'month') {
    return { from: localISODate(new Date(today.getFullYear(), today.getMonth(), 1)), to: localISODate(today) };
  }
  // lastMonth
  const from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const to = new Date(today.getFullYear(), today.getMonth(), 0);
  return { from: localISODate(from), to: localISODate(to) };
}
