import { describe, expect, it } from 'vitest';
import { trendCurrency } from './trendCurrency';

const tx = (currency: string, amountCents: number, occurredAt = '2026-12-05T10:00:00', deletedAt: string | null = null) => ({
  currency,
  amountCents,
  occurredAt,
  deletedAt,
});

describe('trendCurrency', () => {
  it('falls back to CAD with no spending', () => {
    expect(trendCurrency([], '2026-11-08')).toBe('CAD');
    expect(trendCurrency([tx('BRL', 500000)], '2026-11-08')).toBe('CAD'); // income only
  });

  it('picks the currency with the most expenses in the window', () => {
    expect(trendCurrency([tx('BRL', -1000), tx('BRL', -2000), tx('USD', -90000)], '2026-11-08')).toBe('BRL');
  });

  it('ignores deleted and out-of-window rows', () => {
    const rows = [tx('MXN', -100), tx('USD', -100, '2026-10-01T10:00:00'), tx('USD', -100, '2026-10-02T10:00:00'), tx('CAD', -5, undefined, '2026-12-06')];
    expect(trendCurrency(rows, '2026-11-08')).toBe('MXN');
  });

  it('breaks a tie by the larger total', () => {
    expect(trendCurrency([tx('CAD', -100), tx('USD', -900)], '2026-11-08')).toBe('USD');
  });
});
