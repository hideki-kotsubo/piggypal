import { describe, expect, it } from 'vitest';
import { spendingRows } from './spending';
import { recordTypeOf } from './filterTransactions';
import { refundedByPurchase, refundsOf } from './refunds';

const kinds: Record<string, 'expense' | 'income'> = { shopping: 'expense', salary: 'income' };
const kindOf = (id: string) => kinds[id];
const tx = (id: string, categoryId: string | null, amountCents: number, occurredAt: string, extra = {}) => ({
  id,
  categoryId,
  amountCents,
  currency: 'CAD',
  occurredAt,
  deletedAt: null as string | null,
  privateToProfileId: null as string | null,
  refundOfTransactionId: null as string | null,
  ...extra,
});

describe('refunds (docs/90)', () => {
  const purchase = tx('p', 'shopping', -12000, '2026-11-28T15:00:00');
  const refund = tx('r', 'shopping', 4000, '2026-12-03T10:00:00', { refundOfTransactionId: 'p' });

  it('R-D2: a linked refund counts in the purchase month, against its category', () => {
    const rows = spendingRows([purchase, refund], kindOf);
    expect(rows.find((r) => r.transactionId === 'r')).toMatchObject({ date: '2026-11-28', cents: -4000 });
    expect(rows.filter((r) => r.date.startsWith('2026-11')).reduce((s, r) => s + r.cents, 0)).toBe(8000);
  });

  it('falls back to its own date when the purchase is deleted', () => {
    const rows = spendingRows([{ ...purchase, deletedAt: 'x' }, refund], kindOf);
    expect(rows).toEqual([expect.objectContaining({ transactionId: 'r', date: '2026-12-03' })]);
  });

  it('R-D3: money back is Expense in the Type filter; income stays Income', () => {
    expect(recordTypeOf(refund, kindOf)).toBe('expense');
    expect(recordTypeOf(tx('s', 'salary', 500000, '2026-12-01T09:00:00'), kindOf)).toBe('income');
    expect(recordTypeOf(tx('u', null, 1000, '2026-12-01T09:00:00'), kindOf)).toBe('income');
    expect(recordTypeOf(purchase, kindOf)).toBe('expense');
    expect(recordTypeOf(refund)).toBe('income'); // without kinds, by sign as before
  });

  it('lists and totals a purchase’s live refunds', () => {
    const second = tx('r2', 'shopping', 1000, '2026-12-01T10:00:00', { refundOfTransactionId: 'p' });
    const gone = tx('r3', 'shopping', 999, '2026-12-02T10:00:00', { refundOfTransactionId: 'p', deletedAt: 'x' });
    const all = [purchase, refund, second, gone];
    expect(refundsOf(all, 'p').map((r) => r.id)).toEqual(['r2', 'r']);
    expect(refundedByPurchase(all).get('p')).toBe(5000);
  });
});
