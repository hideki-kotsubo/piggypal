import { describe, expect, it } from 'vitest';
import { spendingRows } from './spending';

const kinds: Record<string, 'expense' | 'income'> = { health: 'expense', food: 'expense', salary: 'income' };
const kindOf = (id: string) => kinds[id];
const tx = (id: string, categoryId: string | null, amountCents: number, occurredAt: string, extra = {}) => ({
  id,
  categoryId,
  amountCents,
  currency: 'CAD',
  occurredAt,
  deletedAt: null as string | null,
  privateToProfileId: null as string | null,
  ...extra,
});

describe('spendingRows', () => {
  it('counts an expense on its own date', () => {
    const rows = spendingRows([tx('e', 'health', -10000, '2026-12-05T10:00:00')], kindOf);
    expect(rows).toEqual([expect.objectContaining({ transactionId: 'e', date: '2026-12-05', cents: 10000 })]);
  });

  it('counts a linked reimbursement against the expense, on the expense date', () => {
    const rows = spendingRows(
      [tx('e', 'health', -10000, '2026-12-05T10:00:00'), tx('r', 'health', 8000, '2027-01-10T09:00:00')],
      kindOf,
      [{ transactionId: 'e', reimbursementTransactionId: 'r', deletedAt: null }],
    );
    const refund = rows.find((r) => r.transactionId === 'r');
    expect(refund).toMatchObject({ categoryId: 'health', date: '2026-12-05', cents: -8000 });
    expect(rows.filter((r) => r.date.startsWith('2026-12')).reduce((s, r) => s + r.cents, 0)).toBe(2000);
  });

  it('counts unlinked money back in an expense category on its own date', () => {
    const rows = spendingRows([tx('ret', 'food', 1500, '2026-12-09T12:00:00')], kindOf);
    expect(rows).toEqual([expect.objectContaining({ date: '2026-12-09', cents: -1500 })]);
  });

  it('never counts income, uncategorized deposits or balance adjustments', () => {
    const rows = spendingRows(
      [
        tx('s', 'salary', 500000, '2026-12-01T09:00:00'),
        tx('u', null, 2000, '2026-12-01T09:00:00'),
        tx('a', 'cat-balance-adjustment', -700, '2026-12-01T09:00:00'),
      ],
      kindOf,
    );
    expect(rows).toEqual([]);
  });

  it('falls back to the refund date when the expense was deleted, and skips deleted rows', () => {
    const rows = spendingRows(
      [
        tx('e', 'health', -10000, '2026-12-05T10:00:00', { deletedAt: '2026-12-06T00:00:00Z' }),
        tx('r', 'health', 8000, '2027-01-10T09:00:00'),
      ],
      kindOf,
      [{ transactionId: 'e', reimbursementTransactionId: 'r', deletedAt: null }],
    );
    expect(rows).toEqual([expect.objectContaining({ transactionId: 'r', date: '2027-01-10', cents: -8000 })]);
  });
});
