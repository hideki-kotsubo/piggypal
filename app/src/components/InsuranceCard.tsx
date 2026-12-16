import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { amountToText, textToCents } from '../lib/cents';
import { accountLabel, formatAmount, formatOccurrenceDate, nowLocal, nowUtc } from '../lib/format';
import { coveragesOf, planCovers } from '../lib/insurance';
import { todayLocal } from '../lib/schedules';
import type { Transaction, TransactionCoverage } from '../lib/types';
import { AccountCurrencyPicker } from './AccountCurrencyPicker';
import { BottomSheet } from './BottomSheet';

// docs/86 — the record screen's Insurance card, on expenses in a category
// some plan covers (INS-D23): who was treated (health plans only), what
// each plan covered at the counter (information only) and the claims sent
// (claimed → received | denied). A received claim's money is its own
// record (INS-D14), created here.
export function InsuranceCard({ transaction }: { transaction: Transaction }) {
  const store = useStore();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<{ id: string | null } | null>(null);
  const coverages = coveragesOf(store.transactionCoverages, transaction.id);
  const plans = store.coverageSources.filter((p) => !p.deletedAt);
  const livePlans = plans.filter((p) => !p.archived);
  const people = store.profiles.filter((p) => !p.deletedAt);
  const planName = (id: string) => plans.find((p) => p.id === id)?.name ?? '—';
  const currency = transaction.currency;
  const category = store.categories.find((c) => c.id === transaction.categoryId);
  // INS-D18 — a patient only means something for health plans.
  const health =
    livePlans.some((p) => p.planType === 'health' && planCovers(p, category)) ||
    coverages.some((c) => plans.find((p) => p.id === c.sourceId)?.planType === 'health');
  const deductible = coverages.reduce((s, c) => s + (c.status === 'denied' ? 0 : c.deductibleCents ?? 0), 0);

  // The three numbers (docs/86): what left the account, what the plans
  // paid (at the counter, or received), and the two together.
  const paid = Math.abs(transaction.amountCents);
  const counter = coverages.filter((c) => c.kind === 'counter').reduce((s, c) => s + c.amountCents, 0);
  const received = coverages.filter((c) => c.status === 'received').reduce((s, c) => s + c.amountCents, 0);
  const pending = coverages.filter((c) => c.status === 'claimed').reduce((s, c) => s + c.amountCents, 0);
  const editing = sheet?.id ? coverages.find((c) => c.id === sheet.id) ?? null : null;

  return (
    <section className="record-card">
      <div className="record-card-title">{t('insurance.section')}</div>

      {/* INS-D18 — who was treated, once there's a household. */}
      {health && people.length > 1 && (
        <div className="record-row record-row-stacked">
          <span className="record-row-label">{t('insurance.patient')}</span>
          <div className="chip-row">
            {people.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`chip ${(transaction.patientProfileId ?? transaction.paidByUserId) === p.id ? 'picked' : ''}`}
                onClick={() => store.updateTransaction(transaction.id, { patientProfileId: p.id })}
              >
                {p.displayName}
              </button>
            ))}
          </div>
        </div>
      )}

      {coverages.map((c) => (
        <button key={c.id} type="button" className="record-row" onClick={() => setSheet({ id: c.id })}>
          <span className="record-row-label">
            {planName(c.sourceId)} · {c.kind === 'counter' ? t('insurance.counter') : t(`insurance.status.${c.status ?? 'claimed'}`)}
          </span>
          <span className={`record-row-value${c.status === 'denied' ? ' muted' : ''}`}>{formatAmount(c.amountCents, currency)}</span>
        </button>
      ))}

      {livePlans.length > 0 ? (
        <button type="button" className="record-row record-row-action" onClick={() => setSheet({ id: null })}>
          <span className="record-row-label">+ {t('insurance.addCoverage')}</span>
        </button>
      ) : (
        <button type="button" className="record-row record-row-action" onClick={() => navigate('/settings/insurance?tab=plans')}>
          <span className="record-row-label">{t('insurance.addPlanFirst')}</span>
        </button>
      )}

      {coverages.length > 0 && (
        <p className="field-hint record-card-hint insurance-numbers">
          {t('insurance.numbers', {
            outOfPocket: formatAmount(Math.max(0, paid - received), currency),
            covered: formatAmount(counter + received, currency),
            fullPrice: formatAmount(paid + counter, currency),
          })}
          {deductible > 0 && ` · ${t('insurance.deductibleLine', { amount: formatAmount(deductible, currency) })}`}
          {pending > 0 && ` · ${t('insurance.pending', { amount: formatAmount(pending, currency) })}`}
        </p>
      )}

      {sheet && (
        <BottomSheet
          title={editing ? planName(editing.sourceId) : t('insurance.addCoverage')}
          eyebrow={t('insurance.section')}
          onClose={() => setSheet(null)}
        >
          <CoverageForm key={sheet.id ?? 'new'} transaction={transaction} coverage={editing} onDone={() => setSheet(null)} />
        </BottomSheet>
      )}
    </section>
  );
}

function CoverageForm({
  transaction,
  coverage,
  onDone,
}: {
  transaction: Transaction;
  coverage: TransactionCoverage | null;
  onDone: () => void;
}) {
  const store = useStore();
  const { t } = useTranslation();
  const isNew = coverage === null;
  const currency = transaction.currency;
  const category = store.categories.find((c) => c.id === transaction.categoryId);
  // Plans that cover this category first (INS-D23), then the rest.
  const plans = store.coverageSources
    .filter((p) => !p.deletedAt && (!p.archived || p.id === coverage?.sourceId))
    .sort((a, b) => Number(planCovers(b, category)) - Number(planCovers(a, category)));
  const [sourceId, setSourceId] = useState(coverage?.sourceId ?? plans[0]?.id ?? '');
  const [kind, setKind] = useState<TransactionCoverage['kind']>(coverage?.kind ?? 'claim');
  const [amountText, setAmountText] = useState(coverage ? amountToText(coverage.amountCents, currency) : '');
  const [claimedOn, setClaimedOn] = useState(coverage?.claimedOn ?? todayLocal());
  const [deductibleText, setDeductibleText] = useState(
    coverage?.deductibleCents ? amountToText(coverage.deductibleCents, currency) : '',
  );
  const [receiving, setReceiving] = useState(false);
  const received = coverage?.status === 'received';
  const refund = received ? store.transactions.find((x) => x.id === coverage.reimbursementTransactionId) : undefined;
  const refundAccount = refund ? store.accounts.find((a) => a.id === refund.accountId) : undefined;

  function patch(p: Partial<TransactionCoverage>) {
    if (!isNew) store.updateCoverage(coverage.id, p);
  }

  function add() {
    const cents = textToCents(amountText, currency);
    if (!sourceId || cents === null || cents <= 0) return;
    store.addCoverage({
      id: crypto.randomUUID(),
      transactionId: transaction.id,
      sourceId,
      kind,
      amountCents: cents,
      status: kind === 'claim' ? 'claimed' : null,
      claimedOn: kind === 'claim' ? claimedOn : null,
      deductibleCents: deductibleFromText(deductibleText),
      reimbursementTransactionId: null,
      note: null,
      deletedAt: null,
      updatedAt: nowUtc(),
    });
    // INS-D18 — the patient defaults to whoever paid, once coverage exists.
    if (!transaction.patientProfileId) store.updateTransaction(transaction.id, { patientProfileId: transaction.paidByUserId });
    onDone();
  }

  // INS-D24 — optional; empty or zero means none.
  function deductibleFromText(text: string): number | null {
    const cents = textToCents(text, currency);
    return cents !== null && cents > 0 ? cents : null;
  }

  if (receiving && coverage) {
    return <ReceiveForm transaction={transaction} coverage={coverage} onDone={onDone} onCancel={() => setReceiving(false)} />;
  }

  const amountValid = (() => {
    const cents = textToCents(amountText, currency);
    return cents !== null && cents > 0;
  })();

  return (
    <div className="account-form">
      <div>
        <div className="field-label">{t('insurance.plan')}</div>
        <div className="chip-row">
          {plans.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`chip ${sourceId === p.id ? 'picked' : ''}`}
              onClick={() => {
                setSourceId(p.id);
                patch({ sourceId: p.id });
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>

      {/* Counter vs claim: fixed once a claim's money has arrived. */}
      {!received && (
        <div className="segmented" role="radiogroup" aria-label={t('insurance.how')}>
          {(['counter', 'claim'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              className={kind === k ? 'on' : ''}
              onClick={() => {
                if (k === kind) return;
                setKind(k);
                patch(k === 'claim' ? { kind: k, status: 'claimed', claimedOn } : { kind: k, status: null, claimedOn: null });
              }}
            >
              {k === 'counter' ? t('insurance.counter') : t('insurance.claim')}
            </button>
          ))}
        </div>
      )}
      <p className="field-hint">{kind === 'counter' ? t('insurance.counterHint') : t('insurance.claimHint')}</p>

      <label className="field-label">
        {kind === 'counter' ? t('insurance.amountCovered') : received ? t('insurance.amountReceived') : t('insurance.amountClaimed')}
        <span className="insurance-amount-field">
          <input
            className="text-input"
            inputMode="decimal"
            placeholder="0.00"
            value={amountText}
            disabled={received}
            onChange={(e) => {
              setAmountText(e.target.value);
              const cents = textToCents(e.target.value, currency);
              if (cents !== null && cents > 0) patch({ amountCents: cents });
            }}
          />
          <span>{currency}</span>
        </span>
      </label>
      {received && <p className="field-hint">{t('insurance.receivedEditHint')}</p>}

      <label className="field-label">
        {t('insurance.deductible')}
        <span className="insurance-amount-field">
          <input
            className="text-input"
            inputMode="decimal"
            placeholder={t('insurance.optional')}
            value={deductibleText}
            onChange={(e) => {
              setDeductibleText(e.target.value);
              const text = e.target.value.trim();
              if (text === '') patch({ deductibleCents: null });
              else if (textToCents(text, currency) !== null) patch({ deductibleCents: deductibleFromText(text) });
            }}
          />
          <span>{currency}</span>
        </span>
      </label>

      {kind === 'claim' && (
        <label className="field-label">
          {t('insurance.claimedOn')}
          <input
            className="text-input"
            type="date"
            value={claimedOn}
            onChange={(e) => {
              if (!/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) return;
              setClaimedOn(e.target.value);
              patch({ claimedOn: e.target.value });
            }}
          />
        </label>
      )}

      {isNew ? (
        <div className="form-actions">
          <button type="button" className="save-btn" onClick={add} disabled={!sourceId || !amountValid}>
            {t('insurance.add')}
          </button>
        </div>
      ) : kind === 'claim' ? (
        <div className="insurance-claim-actions">
          {coverage.status === 'claimed' && (
            <>
              <button type="button" className="save-btn" onClick={() => setReceiving(true)}>
                {t('insurance.markReceived')}
              </button>
              <button type="button" className="text-link" onClick={() => store.updateCoverage(coverage.id, { status: 'denied' })}>
                {t('insurance.markDenied')}
              </button>
            </>
          )}
          {coverage.status === 'denied' && (
            <button type="button" className="text-link" onClick={() => store.updateCoverage(coverage.id, { status: 'claimed' })}>
              {t('insurance.reopen')}
            </button>
          )}
          {received && (
            <>
              <p className="field-hint">
                {t('insurance.receivedLine', {
                  amount: formatAmount(coverage.amountCents, currency),
                  date: refund ? formatOccurrenceDate(refund.occurredAt.slice(0, 10), todayLocal()) : '—',
                  account: refundAccount ? accountLabel(refundAccount) : '—',
                })}
              </p>
              <button type="button" className="text-link" onClick={() => void store.unreceiveClaim(coverage.id)}>
                {t('insurance.undoReceived')}
              </button>
            </>
          )}
        </div>
      ) : null}

      {!isNew && !received && (
        <div className="form-actions">
          <button
            type="button"
            className="text-link delete-link"
            onClick={() => {
              store.deleteCoverage(coverage.id);
              onDone();
            }}
          >
            {t('insurance.remove')}
          </button>
        </div>
      )}
    </div>
  );
}

// INS-D14 — the money arrived: how much, into which account, when. Logged
// as its own record (positive, the expense's category).
function ReceiveForm({
  transaction,
  coverage,
  onDone,
  onCancel,
}: {
  transaction: Transaction;
  coverage: TransactionCoverage;
  onDone: () => void;
  onCancel: () => void;
}) {
  const store = useStore();
  const { t } = useTranslation();
  const currency = transaction.currency;
  const [amountText, setAmountText] = useState(amountToText(coverage.amountCents, currency));
  const [accountId, setAccountId] = useState(transaction.accountId ?? store.defaultAccountId());
  const [date, setDate] = useState(todayLocal());
  const plan = store.coverageSources.find((p) => p.id === coverage.sourceId);
  const cents = textToCents(amountText, currency);
  const valid = cents !== null && cents > 0 && !!accountId;

  async function log() {
    if (!valid || cents === null) return;
    const now = nowLocal();
    const occurredAt = date === now.slice(0, 10) ? now : `${date}T12:00:00`;
    await store.receiveClaim(coverage.id, {
      accountId,
      amountCents: cents,
      occurredAt,
      note: t('insurance.reimbursementNote', { plan: plan?.name ?? '' }),
    });
    onDone();
  }

  return (
    <div className="account-form">
      <label className="field-label">
        {t('insurance.amountReceived')}
        <span className="insurance-amount-field">
          <input className="text-input" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          <span>{currency}</span>
        </span>
      </label>
      <div>
        <div className="field-label">{t('insurance.paidInto')}</div>
        <AccountCurrencyPicker accountId={accountId} currency={currency} listOnly="account" onChange={(id) => setAccountId(id)} />
      </div>
      <label className="field-label">
        {t('insurance.receivedOn')}
        <input
          className="text-input"
          type="date"
          value={date}
          onChange={(e) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setDate(e.target.value);
          }}
        />
      </label>
      <p className="field-hint">{t('insurance.receiveHint')}</p>
      <div className="form-actions">
        <button type="button" className="save-btn" onClick={() => void log()} disabled={!valid}>
          {t('insurance.logDeposit')}
        </button>
        <button type="button" className="text-link" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}
