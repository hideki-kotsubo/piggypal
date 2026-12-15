import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { amountToText, textToCents } from '../lib/cents';
import { formatAmount, formatOccurrenceDate, nowLocal, transactionTitle } from '../lib/format';
import { isAdjustment } from '../lib/balanceAdjustment';
import { refundsOf } from '../lib/refunds';
import { todayLocal } from '../lib/schedules';
import type { Transaction } from '../lib/types';
import { AccountCurrencyPicker } from './AccountCurrencyPicker';
import { BottomSheet } from './BottomSheet';

// docs/90 — refunds on the record screen.
// - A purchase (negative amount): its refunds, "Refunded $X of $Y", and
//   "Log a refund" (R-D4).
// - A positive record: "Refund of" — link it to the purchase it gives
//   money back for, or unlink it (R-D5).
// Insurance reimbursements are linked through their claim instead
// (docs/86), so they get neither.
export function RefundsCard({ transaction }: { transaction: Transaction }) {
  const store = useStore();
  const { t } = useTranslation();
  const [sheet, setSheet] = useState<'log' | 'link' | null>(null);
  const isReimbursement = store.transactionCoverages.some((c) => !c.deletedAt && c.reimbursementTransactionId === transaction.id);
  if (transaction.amountCents === 0 || isAdjustment(transaction) || isReimbursement) return null;
  const categoryOf = (tx: Transaction) => store.categories.find((c) => c.id === tx.categoryId);

  if (transaction.amountCents < 0) {
    const refunds = refundsOf(store.transactions, transaction.id);
    const refunded = refunds.reduce((s, r) => s + r.amountCents, 0);
    const total = Math.abs(transaction.amountCents);
    return (
      <>
        {refunds.length > 0 ? (
          <section className="record-card">
            <div className="record-card-title">{t('refunds.title')}</div>
            {refunds.map((r) => (
              <Link key={r.id} to={`/transactions/${r.id}`} className="record-row">
                <span className="record-row-label">{formatOccurrenceDate(r.occurredAt.slice(0, 10), todayLocal())}</span>
                <span className="record-row-value">{formatAmount(r.amountCents, r.currency)} ›</span>
              </Link>
            ))}
            <button type="button" className="record-row record-row-action" onClick={() => setSheet('log')}>
              <span className="record-row-label">+ {t('refunds.logAnother')}</span>
            </button>
            <p className="field-hint record-card-hint">
              {refunded >= total
                ? t('refunds.fullyRefunded')
                : t('refunds.summary', { amount: formatAmount(refunded, transaction.currency), total: formatAmount(total, transaction.currency) })}
            </p>
          </section>
        ) : (
          <button type="button" className="text-link refund-log-link" onClick={() => setSheet('log')}>
            {t('refunds.log')}
          </button>
        )}
        {sheet === 'log' && (
          <BottomSheet title={t('refunds.log')} eyebrow={transactionTitle(transaction, categoryOf(transaction))} onClose={() => setSheet(null)}>
            <LogRefundForm purchase={transaction} remaining={Math.max(0, total - refunded)} onDone={() => setSheet(null)} />
          </BottomSheet>
        )}
      </>
    );
  }

  const purchase = transaction.refundOfTransactionId
    ? store.transactions.find((x) => x.id === transaction.refundOfTransactionId && !x.deletedAt)
    : undefined;
  return (
    <section className="record-card">
      <div className="record-card-title">{t('refunds.refund')}</div>
      <button type="button" className="record-row" onClick={() => setSheet('link')}>
        <span className="record-row-label">{t('refunds.refundOf')}</span>
        <span className={`record-row-value${purchase ? '' : ' muted'}`}>
          {purchase
            ? `${transactionTitle(purchase, categoryOf(purchase))} · ${formatAmount(Math.abs(purchase.amountCents), purchase.currency)}`
            : t('refunds.notLinked')}{' '}
          ›
        </span>
      </button>
      {purchase && (
        <p className="field-hint record-card-hint">
          <Link to={`/transactions/${purchase.id}`} className="section-link">
            {t('refunds.openPurchase')}
          </Link>
        </p>
      )}
      {sheet === 'link' && (
        <BottomSheet title={t('refunds.refundOf')} tall focusInput onClose={() => setSheet(null)}>
          <PurchasePicker refund={transaction} onDone={() => setSheet(null)} />
        </BottomSheet>
      )}
    </section>
  );
}

// R-D4 — the money came back: how much, into which account, when.
function LogRefundForm({ purchase, remaining, onDone }: { purchase: Transaction; remaining: number; onDone: () => void }) {
  const store = useStore();
  const { t } = useTranslation();
  const currency = purchase.currency;
  const [amountText, setAmountText] = useState(amountToText(remaining > 0 ? remaining : Math.abs(purchase.amountCents), currency));
  const [accountId, setAccountId] = useState(purchase.accountId ?? store.defaultAccountId());
  const [date, setDate] = useState(todayLocal());
  const [failed, setFailed] = useState(false);
  const cents = textToCents(amountText, currency);
  const valid = cents !== null && cents > 0 && !!accountId;
  const category = store.categories.find((c) => c.id === purchase.categoryId);

  async function log() {
    if (!valid || cents === null) return;
    const now = nowLocal();
    setFailed(false);
    try {
      const id = await store.logRefund(purchase.id, {
        accountId,
        amountCents: cents,
        occurredAt: date === now.slice(0, 10) ? now : `${date}T12:00:00`,
        note: t('refunds.note', { title: transactionTitle(purchase, category) }),
      });
      if (!id) throw new Error('refund not logged');
      onDone();
    } catch (err) {
      // Never close as if it worked (found 2026-12-15: a tab still on the
      // old local schema failed the insert with no sign of it).
      console.error('flowtab: log refund failed', err);
      setFailed(true);
    }
  }

  return (
    <div className="account-form">
      <label className="field-label">
        {t('refunds.amount')}
        <span className="insurance-amount-field">
          <input className="text-input" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          <span>{currency}</span>
        </span>
      </label>
      <div>
        <div className="field-label">{t('refunds.paidInto')}</div>
        <AccountCurrencyPicker accountId={accountId} currency={currency} listOnly="account" onChange={(id) => setAccountId(id)} />
      </div>
      <label className="field-label">
        {t('refunds.date')}
        <input
          className="text-input"
          type="date"
          value={date}
          onChange={(e) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setDate(e.target.value);
          }}
        />
      </label>
      <p className="field-hint">{t('refunds.hint')}</p>
      {failed && (
        <p className="field-error" role="alert">
          {t('refunds.failed')}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="save-btn" onClick={() => void log()} disabled={!valid}>
          {t('refunds.save')}
        </button>
      </div>
    </div>
  );
}

// R-D5 — which purchase this money came back for: expenses in the same
// currency, never the record itself, closest in time first (before the
// refund before after it), narrowed by what you type.
function PurchasePicker({ refund, onDone }: { refund: Transaction; onDone: () => void }) {
  const store = useStore();
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const candidates = useMemo(() => {
    const at = refund.occurredAt;
    return store.transactions
      .filter((x) => !x.deletedAt && x.id !== refund.id && x.amountCents < 0 && x.currency === refund.currency)
      .sort((a, b) => {
        const before = (x: Transaction) => (x.occurredAt <= at ? 0 : 1);
        if (before(a) !== before(b)) return before(a) - before(b);
        return Math.abs(Date.parse(at) - Date.parse(a.occurredAt)) - Math.abs(Date.parse(at) - Date.parse(b.occurredAt));
      });
  }, [store.transactions, refund.id, refund.occurredAt, refund.currency]);
  const needle = q.trim().toLowerCase();
  const shown = candidates
    .filter((x) => {
      if (!needle) return true;
      const cat = store.categories.find((c) => c.id === x.categoryId);
      return `${transactionTitle(x, cat)} ${x.note ?? ''} ${x.merchant ?? ''}`.toLowerCase().includes(needle);
    })
    .slice(0, 30);

  return (
    <div className="account-form">
      <input
        className="text-input"
        placeholder={t('refunds.search')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        enterKeyHint="search"
      />
      <p className="field-hint">{t('refunds.linkHint')}</p>
      <div className="refund-picker-list">
        {shown.length === 0 && <p className="field-hint">{t('refunds.noMatches', { currency: refund.currency })}</p>}
        {shown.map((x) => {
          const cat = store.categories.find((c) => c.id === x.categoryId);
          return (
            <button
              key={x.id}
              type="button"
              className={`record-row${x.id === refund.refundOfTransactionId ? ' picked' : ''}`}
              onClick={() => {
                store.linkRefund(refund.id, x.id);
                onDone();
              }}
            >
              <span className="record-row-label">
                {transactionTitle(x, cat)}
                <span className="refund-picker-date"> · {formatOccurrenceDate(x.occurredAt.slice(0, 10), todayLocal())}</span>
              </span>
              <span className="record-row-value">{formatAmount(Math.abs(x.amountCents), x.currency)}</span>
            </button>
          );
        })}
      </div>
      {refund.refundOfTransactionId && (
        <div className="form-actions">
          <button
            type="button"
            className="text-link delete-link"
            onClick={() => {
              store.linkRefund(refund.id, null);
              onDone();
            }}
          >
            {t('refunds.unlink')}
          </button>
        </div>
      )}
    </div>
  );
}
