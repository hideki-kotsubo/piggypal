import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { categoryLabel } from '../lib/starterLabels';
import { formatAmount } from '../lib/format';
import { committedForMonth, postedKeys } from '../lib/schedules';
import { spendingRows } from '../lib/spending';

export function BudgetBars() {
  const store = useStore();
  const { t } = useTranslation();
  // Local date construction, not toISOString() — that's UTC and would land
  // on the wrong month for anyone in a positive-UTC-offset timezone (local
  // midnight minus the offset rolls back into the previous UTC day).
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

  // docs/10 D40: one bar per (category, currency) that has a budget or spend
  // this month — never merged across currencies.
  const spendByKey = new Map<string, number>();
  // docs/77 — "Only me" spending counts here like any other, but only this
  // person's devices have those rows, so the rest of the household sees
  // lower totals. Said so, to the one person it applies to.
  const privateCountByKey = new Map<string, number>();
  // docs/86 INS-D15/INS-D16 — money back (an insurance refund, a return)
  // lowers its category; a refund counts in its expense's month.
  const kindById = new Map(store.categories.map((c) => [c.id, c.kind]));
  for (const r of spendingRows(store.transactions, (id) => kindById.get(id), store.transactionCoverages)) {
    if (!r.categoryId || !r.date.startsWith(monthStart.slice(0, 7))) continue;
    const key = `${r.categoryId}:${r.currency}`;
    spendByKey.set(key, (spendByKey.get(key) ?? 0) + r.cents);
    if (r.private) privateCountByKey.set(key, (privateCountByKey.get(key) ?? 0) + 1);
  }

  // docs/57 D213 — open scheduled payments still to come this month,
  // shown as their own segment after "spent", never merged into it.
  const committedByKey = committedForMonth(store.scheduledPayments, postedKeys(store.transactions, store.transfers), monthStart);

  const rows = store.budgets
    .filter((b) => b.month === monthStart)
    .map((b) => {
      const key = `${b.categoryId}:${b.currency}`;
      const category = store.categories.find((c) => c.id === b.categoryId);
      const spent = Math.max(0, spendByKey.get(key) ?? 0);
      const committed = committedByKey.get(key) ?? 0;
      return { ...b, categoryName: category ? categoryLabel(category) : '—', spent, committed };
    });

  if (rows.length === 0) return null;
  const privateCount = rows.reduce((n, r) => n + (privateCountByKey.get(`${r.categoryId}:${r.currency}`) ?? 0), 0);

  return (
    <section>
      <div className="section-label">{t('insights.thisMonth')}</div>
      {privateCount > 0 && <p className="household-hint">{t('insights.includesPrivate', { count: privateCount })}</p>}
      {rows.map((r) => {
        const pct = r.amountCents > 0 ? Math.min(100, (r.spent / r.amountCents) * 100) : 0;
        const committedPct = r.amountCents > 0 ? Math.min(100 - pct, (r.committed / r.amountCents) * 100) : 0;
        const over = r.spent > r.amountCents;
        const willBeOver = !over && r.spent + r.committed > r.amountCents;
        return (
          <div className="budget-row" key={`${r.categoryId}:${r.currency}`}>
            <div className="labels">
              <span className="name">{r.categoryName} ({r.currency})</span>
              <span className="amt">
                {formatAmount(r.spent, r.currency)} / {formatAmount(r.amountCents, r.currency)}
              </span>
            </div>
            <div className="track">
              <div className={`fill ${over ? 'over' : ''}`} style={{ width: `${pct}%` }} />
              {committedPct > 0 && (
                <div className={`fill committed ${willBeOver ? 'over' : ''}`} style={{ width: `${committedPct}%` }} />
              )}
            </div>
            {r.committed > 0 && (
              <div className="budget-committed-note">{t('insights.scheduled', { amount: formatAmount(r.committed, r.currency) })}</div>
            )}
          </div>
        );
      })}
    </section>
  );
}
