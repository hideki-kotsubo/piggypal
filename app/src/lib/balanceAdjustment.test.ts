import { describe, expect, it } from 'vitest';
import { ADJUSTMENT_CATEGORY_ID, adjustmentCents, isAdjustment } from './balanceAdjustment';
import { trendCurrency } from './trendCurrency';

describe('balance adjustment', () => {
  it('logs what takes the balance to the real one', () => {
    expect(adjustmentCents(120000, 100000)).toBe(-20000);
    expect(adjustmentCents(-50000, -42000)).toBe(8000); // card owed less than Flowtab thought
    expect(adjustmentCents(0, 30000)).toBe(30000);
    expect(adjustmentCents(5000, 5000)).toBe(0);
  });

  it('recognises an adjustment by its category', () => {
    expect(isAdjustment({ categoryId: ADJUSTMENT_CATEGORY_ID })).toBe(true);
    expect(isAdjustment({ categoryId: 'cat-food' })).toBe(false);
    expect(isAdjustment({ categoryId: null })).toBe(false);
  });

  it('never lets adjustments pick the trend currency', () => {
    const txs = [
      { currency: 'BRL', amountCents: -900000, occurredAt: '2026-12-01T10:00:00', categoryId: ADJUSTMENT_CATEGORY_ID },
      { currency: 'CAD', amountCents: -1000, occurredAt: '2026-12-02T10:00:00', categoryId: 'cat-food' },
    ];
    expect(trendCurrency(txs, '2026-11-01', 'USD')).toBe('CAD');
  });
});
