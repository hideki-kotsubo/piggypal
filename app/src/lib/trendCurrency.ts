import { isAdjustment } from './balanceAdjustment';
// docs/07 keeps the trend chart to one currency. There's no "primary
// currency" setting yet (docs/10), and hardcoding CAD left the chart flat
// at zero for anyone spending in reais or pesos. Until the setting exists:
// the currency with the most expenses in the window, CAD when there are
// none, ties to the larger total.
export function trendCurrency(
  transactions: { currency: string; amountCents: number; occurredAt: string; deletedAt?: string | null; categoryId?: string | null }[],
  fromDate: string, // local "YYYY-MM-DD", inclusive
  fallback = 'CAD',
): string {
  const seen = new Map<string, { count: number; total: number }>();
  for (const tx of transactions) {
    if (tx.deletedAt || tx.amountCents >= 0 || tx.occurredAt.slice(0, 10) < fromDate || isAdjustment(tx)) continue;
    const s = seen.get(tx.currency) ?? { count: 0, total: 0 };
    s.count += 1;
    s.total += -tx.amountCents;
    seen.set(tx.currency, s);
  }
  let best = fallback;
  let bestStats = { count: 0, total: 0 };
  for (const [currency, s] of seen) {
    if (s.count > bestStats.count || (s.count === bestStats.count && s.total > bestStats.total)) {
      best = currency;
      bestStats = s;
    }
  }
  return best;
}
