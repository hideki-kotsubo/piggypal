import { describe, expect, it } from 'vitest';
import { entryTotals, filterTransfers, mergeEntries, transferAmountFor } from './transferList';
import { EMPTY_FILTERS } from './filterTransactions';
import type { Transaction, Transfer } from './types';

function transfer(overrides: Partial<Transfer>): Transfer {
  return {
    id: 'tr-1',
    fromAccountId: 'chq',
    fromAmountCents: 50000,
    fromCurrency: 'CAD',
    toAccountId: 'neo',
    toAmountCents: 50000,
    toCurrency: 'CAD',
    occurredAt: '2026-12-10T09:00:00',
    note: null,
    source: 'manual',
    importSourceId: null,
    createdByUserId: 'u-1',
    privateToProfileId: null,
    deletedAt: null,
    updatedAt: '2026-12-10T09:00:00',
    ...overrides,
  };
}

function tx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 't-1',
    accountId: 'chq',
    categoryId: 'groceries',
    amountCents: -2000,
    currency: 'CAD',
    occurredAt: '2026-12-10T12:00:00',
    note: null,
    merchant: null,
    source: 'manual',
    aiRaw: null,
    deletedAt: null,
    paidByUserId: 'u-1',
    createdByUserId: 'u-1',
    privateToProfileId: null,
    scheduleId: null,
    occurrenceDate: null,
    updatedAt: '2026-12-10T12:00:00',
    ...overrides,
  };
}

const names: Record<string, string> = { chq: 'Scotiabank Chequing', neo: 'Neo Mastercard', wise: 'Wise' };
const nameOf = (id: string) => names[id] ?? id;

describe('mergeEntries', () => {
  it('orders transactions and transfers together, newest first', () => {
    const entries = mergeEntries([tx({ occurredAt: '2026-12-10T12:00:00' })], [transfer({ occurredAt: '2026-12-10T15:00:00' })]);
    expect(entries.map((e) => e.kind)).toEqual(['transfer', 'tx']);
  });
});

describe('filterTransfers', () => {
  it('hides transfers under a category or location filter', () => {
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, categoryId: 'groceries' }, nameOf)).toEqual([]);
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, merchant: 'Costco' }, nameOf)).toEqual([]);
    // Type filter: transfers only when Transfer is one of the picked types.
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, types: ['expense', 'income'] }, nameOf)).toEqual([]);
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, types: ['transfer'] }, nameOf)).toHaveLength(1);
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, types: ['income', 'transfer'] }, nameOf)).toHaveLength(1);
  });

  it('keeps a transfer under either side’s account', () => {
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, accountId: 'chq' }, nameOf)).toHaveLength(1);
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, accountId: 'neo' }, nameOf)).toHaveLength(1);
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, accountId: 'wise' }, nameOf)).toHaveLength(0);
  });

  it('searches the note and both account names', () => {
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, q: 'neo' }, nameOf)).toHaveLength(1);
    expect(filterTransfers([transfer({ note: 'Card payment' })], { ...EMPTY_FILTERS, q: 'payment' }, nameOf)).toHaveLength(1);
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, q: 'itau' }, nameOf)).toHaveLength(0);
  });

  it('respects the date range', () => {
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, dateFrom: '2026-12-11' }, nameOf)).toHaveLength(0);
    expect(filterTransfers([transfer({})], { ...EMPTY_FILTERS, dateTo: '2026-12-10' }, nameOf)).toHaveLength(1);
  });
});

describe('transferAmountFor', () => {
  it('is negative on the from side and positive on the to side, each in its own currency', () => {
    const tr = transfer({ toAccountId: 'wise', toAmountCents: 1_850_000, toCurrency: 'BRL' });
    expect(transferAmountFor(tr, 'chq')).toEqual({ cents: -50000, currency: 'CAD' });
    expect(transferAmountFor(tr, 'wise')).toEqual({ cents: 1_850_000, currency: 'BRL' });
    expect(transferAmountFor(tr, 'neo')).toBeNull();
  });
});

describe('entryTotals', () => {
  const entries = mergeEntries([tx({})], [transfer({})]);

  it('leaves transfers out of an unfiltered total (never spending)', () => {
    expect(entryTotals(entries, (t) => t.amountCents, null)).toEqual([{ currency: 'CAD', cents: -2000 }]);
  });

  it('counts the account’s side when the list is one account’s', () => {
    expect(entryTotals(entries, (t) => t.amountCents, 'chq')).toEqual([{ currency: 'CAD', cents: -52000 }]);
  });
});
