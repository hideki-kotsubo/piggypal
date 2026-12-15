import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { formatAmount } from '../lib/format';
import { coverageSummary } from '../lib/insurance';
import type { Transaction } from '../lib/types';

// A record's amount in a list. On an insured expense (docs/86) a small
// line under it says what the visit really cost and where the claim is:
// "of CA$120 · insured", "CA$80 back", "CA$80 claim pending". The amount
// itself stays what left the account, so day totals still add up.
export function RowAmount({ tx, cents }: { tx: Transaction; cents?: number }) {
  const store = useStore();
  const { t } = useTranslation();
  const amount = cents ?? tx.amountCents;
  const main = <span className={`tx-amt ${amount < 0 ? 'out' : 'in'}`}>{formatAmount(amount, tx.currency)}</span>;
  if (tx.amountCents > 0) return main;
  const s = coverageSummary(store.transactionCoverages, tx);
  if (!s) return main;
  const parts: string[] = [];
  if (s.counterCents > 0) parts.push(t('insurance.rowFullPrice', { amount: formatAmount(s.fullPriceCents, tx.currency) }));
  if (s.receivedCents > 0) parts.push(t('insurance.rowBack', { amount: formatAmount(s.receivedCents, tx.currency) }));
  if (s.pendingCents > 0) parts.push(t('insurance.rowPending', { amount: formatAmount(s.pendingCents, tx.currency) }));
  if (parts.length === 0) return main;
  return (
    <span className="tx-amt-col">
      {main}
      <span className="tx-amt-sub">{parts.join(' · ')}</span>
    </span>
  );
}
