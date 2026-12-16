import { amountToText, appendDigit, dropDigit, textToCents } from '../lib/cents';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { categoryLabel } from '../lib/starterLabels';
import { AccountCurrencyPicker } from './AccountCurrencyPicker';
import { AmountKeypad } from './AmountKeypad';
import { CategoryPicker } from './CategoryPicker';
import { PayerBadge } from './PayerBadge';
import { hasHousehold, householdMembers, personLabel, useHouseholdPeers } from '../lib/household';
import { accountLabel, formatAmount, formatDateTime, nowUtc, transactionTitle } from '../lib/format';
import { useWidthClass } from '../lib/layout';
import { BottomSheet } from './BottomSheet';
import { LocationSheet } from './LocationSheet';
import { RefundsCard } from './RefundsCard';
import { InsuranceCard } from './InsuranceCard';
import { plansCovering } from '../lib/insurance';
import { locationSuggestions } from '../lib/locationSuggestions';
import { useAuthAccount, useVerifiedProfileId } from '../lib/auth';
import { getLocalUserId } from '../lib/identity';
import type { Transaction } from '../lib/types';
import { Link, useNavigate } from 'react-router-dom';
import { RecordKindSwitch, type RecordKind } from './RecordKindSwitch';
import { isFreshBlank, markFreshBlank } from '../lib/freshBlankTransactions';
import { PrivateMark } from './PrivateMark';

// occurredAt is "YYYY-MM-DDTHH:MM:SS" — split for the two native inputs,
// recombine on either one's change so the other half is never lost.
function datePart(occurredAt: string): string {
  return occurredAt.slice(0, 10);
}
function timePart(occurredAt: string): string {
  return occurredAt.slice(11, 16);
}
function combine(date: string, time: string): string {
  return `${date}T${time}:00`;
}

// Shared between TransactionList (the full "Transactions" screen) and
// RecentList (Home's preview) — same expand-in-place edit panel either way.
export function TransactionEditForm({ transaction, onDone }: { transaction: Transaction; onDone: () => void }) {
  const store = useStore();
  const { t } = useTranslation();
  const peers = useHouseholdPeers();
  const showHousehold = hasHousehold(peers);
  const [authAccount] = useAuthAccount();
  const verifiedProfileId = useVerifiedProfileId();
  // docs/87 — which picker sheet is open, and the keypad on demand: open
  // for a record still at 0 (a new one from "+"), closed otherwise.
  const [sheet, setSheetState] = useState<'account' | 'currency' | 'category' | 'when' | 'location' | 'leg-account' | null>(null);
  const [sheetLegId, setSheetLegId] = useState<string | null>(null);
  // A panel always closes the keypads first: they'd sit behind it.
  function setSheet(next: typeof sheet) {
    if (next) {
      setKeypadOpen(false);
      setOpenLegId(null);
    }
    setSheetState(next);
  }
  const [keypadOpen, setKeypadOpen] = useState(() => transaction.amountCents === 0);
  const wide = useWidthClass() !== 'compact';
  // Local mirror of the Note field — `transaction.note` comes straight
  // from the store, and commit() writes through an async DB round-trip
  // (PowerSync live query), so binding the input's value directly to it
  // snaps the cursor to the end on every keystroke once that round-trip
  // resolves. Same fix as AccountsScreen's Name/Institution fields: local
  // state updates synchronously for display, the store write happens on
  // the side.
  const [noteStr, setNoteStr] = useState(() => transaction.note ?? '');
  // Same local-mirror reasoning as noteStr above — docs/15.
  const [merchantStr, setMerchantStr] = useState(() => transaction.merchant ?? '');
  // Same local-mirror reasoning as noteStr/merchantStr — a real bug found
  // via Playwright verifying an unrelated feature: pressDigit/backspace/
  // toggleDirection all used to read transaction.amountCents (the prop,
  // stale until commit()'s async round-trip resolves) as the basis for
  // computing the next value. Digit presses faster than that round-trip
  // raced — a second press read the still-stale amount and silently
  // overwrote instead of appended (e.g. typing "1" then "0" fast enough
  // could persist $1.00 instead of $10.00). Mirroring the signed amount
  // locally (not just its digits) also keeps direction consistent through
  // a rapid toggle-then-digit sequence.
  const [amountCentsLocal, setAmountCentsLocal] = useState(() => transaction.amountCents);
  // ER-D10 — wide windows type the amount as text; same signed cents.
  const [amountText, setAmountText] = useState(() => amountToText(Math.abs(transaction.amountCents), transaction.currency));
  // docs/50 — same local-mirror pattern as amountCentsLocal above, but for
  // whichever one split leg's keypad is currently open (only one at a
  // time, matching this form's existing tap-to-reveal convention).
  const [openLegId, setOpenLegId] = useState<string | null>(null);
  const [legAmountLocal, setLegAmountLocal] = useState(0);
  const category = store.categories.find((c) => c.id === transaction.categoryId);
  // docs/86 — the Insurance card on expenses in a category some plan
  // covers (INS-D23), or that already have coverage; a reimbursement
  // record links back to its expense instead.
  const hasCoverage = store.transactionCoverages.some((c) => c.transactionId === transaction.id && !c.deletedAt);
  const showInsurance = transaction.amountCents <= 0 && (plansCovering(store.coverageSources, category).length > 0 || hasCoverage);
  const refundClaim = store.transactionCoverages.find((c) => c.reimbursementTransactionId === transaction.id && !c.deletedAt);
  const refundOf = refundClaim ? store.transactions.find((x) => x.id === refundClaim.transactionId && !x.deletedAt) : undefined;
  // docs/90 R-D8 — money back linked to a purchase (a refund, or an
  // insurance reimbursement) takes category, currency, location, payer and
  // "Only me" from it; only amount, account, date and note stay editable.
  const linkedPurchase =
    transaction.amountCents > 0
      ? (refundOf ??
        (transaction.refundOfTransactionId
          ? store.transactions.find((x) => x.id === transaction.refundOfTransactionId && !x.deletedAt)
          : undefined))
      : undefined;
  const locked = linkedPurchase !== undefined;
  // docs/15 Location chips: the six most used (lib/locationSuggestions).
  // Narrowing only happens while the user is typing in the field. A
  // location that's already set (stored, or just picked) shows as its
  // own single picked chip instead of the whole list: before, the stored
  // value was used as a filter, so "Costco Richmond" found nothing and
  // "Costco" found it.
  const [merchantTyping, setMerchantTyping] = useState(false);
  const activeTransactions = useMemo(() => store.transactions.filter((t) => !t.deletedAt), [store.transactions]);
  // docs/87 — the Location panel's list: most used first, narrowed only
  // while typing (a stored value isn't used as a filter, docs/15).
  const locationPanelSuggestions = useMemo(
    () =>
      locationSuggestions(activeTransactions, merchantTyping ? merchantStr : '', { excludeId: transaction.id, limit: 12 }).filter(
        (m) => !merchantTyping || m !== merchantStr,
      ),
    [activeTransactions, merchantStr, merchantTyping, transaction.id],
  );

  // <= 0, not < 0 — a brand-new blank transaction (docs/19's "+" quick-add)
  // starts at exactly $0, which a real, already-entered transaction never
  // is; treating that as expense (the common case) rather than income
  // gives digit entry the right sign from the first tap.
  // At exactly $0 the sign can't carry the direction, so the switch's pick
  // is kept here until the first digit (docs/82: Income on a blank "+").
  const [zeroDirection, setZeroDirection] = useState<'expense' | 'income'>('expense');
  const direction: 'expense' | 'income' = amountCentsLocal < 0 ? 'expense' : amountCentsLocal > 0 ? 'income' : zeroDirection;
  const navigate = useNavigate();

  // docs/50 — a split purchase's per-account breakdown. accountId is null
  // exactly when 2+ of these exist for this transaction (see db/schema.sql).
  const legs = store.transactionSplits
    .filter((s) => s.transactionId === transaction.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  const isSplit = transaction.accountId === null;
  const legsTotal = legs.reduce((sum, l) => sum + l.amountCents, 0);
  const canAddLeg = store.rankedAccounts().some((a) => !legs.some((l) => l.accountId === a.id));

  // docs/50 (revised) — while split, the total is *derived* from the legs,
  // not the other way around: every leg edit recomputes and writes the
  // sum back onto the transaction's own amountCents. Takes the
  // about-to-be-true leg list directly (not a re-read of `legs`, which
  // won't reflect an edit still in flight) so the total is never one edit
  // behind.
  function syncTotalFromLegs(nextLegs: { amountCents: number }[]) {
    const total = nextLegs.reduce((sum, l) => sum + l.amountCents, 0);
    store.updateTransaction(transaction.id, { amountCents: total });
  }

  function commit(patch: Partial<Transaction>) {
    store.updateTransaction(transaction.id, patch);
  }

  // Keypad edits the amount live, digit by digit, same as creating —
  // starts pre-loaded with the transaction's current amount rather than
  // empty. Each digit tap autosaves immediately, consistent with every
  // other field in this form (no separate "save" step for existing rows).
  function pressDigit(d: string) {
    const abs = appendDigit(amountCentsLocal, d, transaction.currency);
    const next = direction === 'expense' ? -abs : abs;
    setAmountCentsLocal(next);
    commit({ amountCents: next });
  }

  function typeAmount(text: string) {
    setAmountText(text);
    const abs = textToCents(text, transaction.currency);
    if (abs === null) return;
    const next = direction === 'expense' ? -abs : abs;
    setAmountCentsLocal(next);
    commit({ amountCents: next });
  }

  function backspace() {
    const cents = dropDigit(amountCentsLocal, transaction.currency);
    const next = direction === 'expense' ? -cents : cents;
    setAmountCentsLocal(next);
    commit({ amountCents: next });
  }

  function toggleDirection() {
    // docs/50 — a split record's total is the legs' sum, so flipping its
    // kind flips every leg (before, only the total flipped and no longer
    // matched its legs).
    if (isSplit) {
      for (const l of legs) store.updateTransactionSplit(l.id, { amountCents: -l.amountCents });
      syncTotalFromLegs(legs.map((l) => ({ amountCents: -l.amountCents })));
      setAmountCentsLocal(-legsTotal);
      return;
    }
    if (amountCentsLocal === 0) {
      setZeroDirection((d) => (d === 'expense' ? 'income' : 'expense'));
      return;
    }
    const next = -amountCentsLocal;
    setAmountCentsLocal(next);
    commit({ amountCents: next });
  }

  // docs/82 D339 — Transfer turns this record into a transfer, keeping its
  // amount, date, note and account (as From). Not offered on a split
  // purchase or without a second account.
  const canTransfer = !isSplit && store.rankedAccounts().some((a) => a.id !== transaction.accountId);
  function pickKind(kind: RecordKind) {
    if (kind !== 'transfer') {
      if (kind !== direction) toggleDirection();
      return;
    }
    const wasBlank = transaction.amountCents === 0 && isFreshBlank(transaction.id);
    store
      .transactionToTransfer(transaction.id)
      .then((id) => {
        if (!id) return;
        if (wasBlank) markFreshBlank(id);
        navigate(`/transactions/transfers/${id}`, { replace: true });
      })
      .catch((err) => console.error('flowtab: transactionToTransfer failed', err));
  }

  function remove() {
    if (!window.confirm(t('transaction.confirmDelete'))) return;
    store.deleteTransaction(transaction.id);
    onDone();
  }

  // docs/50 — enters split mode: seeds 2 legs (the transaction's current
  // account + full amount, and a different account with $0) so the common
  // "mostly card A, a bit of card B" case needs minimal retyping.
  function beginSplit() {
    if (transaction.accountId === null) return; // already split
    const currentAccountId = transaction.accountId;
    const alternative = store.rankedAccounts().find((a) => a.id !== currentAccountId);
    // Unlike every other write in this form, startSplit/endSplit are
    // multi-statement db.writeTransaction calls specifically so a failure
    // partway through can't leave a half-applied state (see StoreApi's own
    // comment) — but that guarantee only holds if a real failure actually
    // surfaces instead of being silently swallowed by a bare `void`. If
    // this throws (e.g. the local schema doesn't yet have
    // transaction_splits — needs a real page reload to pick up after a
    // schema change, not just component hot-reload), the transaction
    // itself should have rolled back to its pre-split state; report it
    // rather than leaving the UI looking like the split "worked."
    store.startSplit(transaction.id, [
      { id: crypto.randomUUID(), accountId: currentAccountId, amountCents: transaction.amountCents },
      { id: crypto.randomUUID(), accountId: alternative?.id ?? currentAccountId, amountCents: 0 },
    ]).catch((err) => {
      console.error('flowtab: startSplit failed', err);
      window.alert(t('transaction.splitStartFailed'));
    });
  }

  // Leaves split mode: restores a real accountId, defaulting to whichever
  // leg carried the largest portion (most representative of "which account
  // this really belongs to" going forward) — user can still change it via
  // the now-restored normal account picker.
  function cancelSplit() {
    const largest = [...legs].sort((a, b) => Math.abs(b.amountCents) - Math.abs(a.amountCents))[0];
    setOpenLegId(null);
    // The keypad's local mirror (amountCentsLocal) is about to take back
    // over display duty from the plain derived-total text — resync it now
    // rather than leaving it holding whatever value it had before split
    // mode hid it, which could be stale if legs were edited in between.
    setAmountCentsLocal(legsTotal);
    store.endSplit(transaction.id, largest?.accountId ?? store.rankedAccounts()[0]?.id ?? '').catch((err) => {
      console.error('flowtab: endSplit failed', err);
      window.alert(t('transaction.splitCancelFailed'));
    });
  }

  function addLeg() {
    const usedIds = new Set(legs.map((l) => l.accountId));
    const nextAccount = store.rankedAccounts().find((a) => !usedIds.has(a.id));
    if (!nextAccount) return;
    // Starts at $0 — doesn't change the total (already the sum of the
    // existing legs), so no syncTotalFromLegs call needed here.
    store.addTransactionSplit({
      id: crypto.randomUUID(),
      transactionId: transaction.id,
      accountId: nextAccount.id,
      amountCents: 0,
      updatedAt: nowUtc(),
    });
  }

  function toggleLegKeypad(legId: string, currentAmount: number) {
    if (openLegId === legId) {
      setOpenLegId(null);
      return;
    }
    setKeypadOpen(false);
    setOpenLegId(legId);
    setLegAmountLocal(currentAmount);
  }

  // docs/50 (revised) — each leg edit below also recomputes the total from
  // the legs as they'll be *after* this change (not the current `legs`,
  // which is one render behind the edit in flight).
  // A leg's sign follows the record's kind (the keypad has no sign key).
  const legDir: 'expense' | 'income' = transaction.amountCents > 0 ? 'income' : 'expense';
  function legPressDigit(d: string) {
    if (!openLegId) return;
    const dir = legDir;
    const abs = appendDigit(legAmountLocal, d, transaction.currency);
    const next = dir === 'expense' ? -abs : abs;
    setLegAmountLocal(next);
    store.updateTransactionSplit(openLegId, { amountCents: next });
    syncTotalFromLegs(legs.map((l) => (l.id === openLegId ? { ...l, amountCents: next } : l)));
  }

  function legBackspace() {
    if (!openLegId) return;
    const dir = legDir;
    const cents = dropDigit(legAmountLocal, transaction.currency);
    const next = dir === 'expense' ? -cents : cents;
    setLegAmountLocal(next);
    store.updateTransactionSplit(openLegId, { amountCents: next });
    syncTotalFromLegs(legs.map((l) => (l.id === openLegId ? { ...l, amountCents: next } : l)));
  }

  const account = store.accounts.find((a) => a.id === transaction.accountId);
  const showOnlyMe = (showHousehold || transaction.privateToProfileId !== null) && transaction.createdByUserId === getLocalUserId();
  const showKeypad = keypadOpen && !wide && !isSplit;
  const openLeg = legs.find((l) => l.id === openLegId);
  const sheetLeg = legs.find((l) => l.id === sheetLegId);
  const accountName = (id: string | null) => {
    const a = store.accounts.find((x) => x.id === id);
    return a ? accountLabel(a) : '—';
  };

  return (
    <div className={`record-form${showKeypad || openLeg ? ' with-keypad' : ''}`}>
      {/* docs/87 ER-D2/ER-D3/ER-D10 — the amount on top, Expense / Income /
          Transfer under it. Phones type with the keypad (on demand);
          wide windows type into a plain field. While split, the total is
          the legs' sum and isn't edited here (docs/50). */}
      <div className="record-amount-block">
        {isSplit ? (
          <div className="record-amount">{formatAmount(Math.abs(transaction.amountCents), transaction.currency)}</div>
        ) : wide ? (
          <input
            className="record-amount record-amount-input"
            inputMode="decimal"
            aria-label={t('record.amount')}
            value={amountText}
            onChange={(e) => typeAmount(e.target.value)}
          />
        ) : (
          <button
            type="button"
            className={`record-amount record-amount-tap${keypadOpen ? ' editing' : ''}`}
            aria-label={t('record.amount')}
            onClick={() => {
              setOpenLegId(null);
              setKeypadOpen((o) => !o);
            }}
          >
            {formatAmount(Math.abs(amountCentsLocal), transaction.currency)}
          </button>
        )}
        {!locked && <RecordKindSwitch value={direction} onPick={pickKind} transferDisabled={!canTransfer} />}
      </div>

      {/* ER-D1/ER-D5 — Payment: account, currency, split. */}
      <section className="record-card">
        <div className="record-card-title">{t('record.payment')}</div>
        {!isSplit && (
          <button type="button" className="record-row" onClick={() => setSheet('account')}>
            <span className="record-row-label">{t('record.account')}</span>
            <span className="record-row-value">{account ? accountLabel(account) : '—'}</span>
          </button>
        )}
        {locked ? (
          <div className="record-row">
            <span className="record-row-label">{t('record.currency')}</span>
            <span className="record-row-value">{transaction.currency}</span>
          </div>
        ) : (
          <button type="button" className="record-row" onClick={() => setSheet('currency')}>
            <span className="record-row-label">{t('record.currency')}</span>
            <span className="record-row-value">{transaction.currency}</span>
          </button>
        )}

        {isSplit && legs.length === 0 ? (
          // Should never happen — startSplit is atomic and always seeds 2
          // legs — but a failure partway through could still land here.
          // Never leave the account genuinely unset with no way back.
          <div className="split-editor">
            <p className="split-remaining-note">{t('transaction.noAccount')}</p>
            <AccountCurrencyPicker
              accountId={null}
              currency={transaction.currency}
              onChange={(accountId) => {
                setAmountCentsLocal(legsTotal);
                store.endSplit(transaction.id, accountId).catch((err) => {
                  console.error('flowtab: endSplit (recovery) failed', err);
                });
              }}
            />
          </div>
        ) : isSplit ? (
          <>
            {/* ER-D5 — each part is a row: account (panel) and amount
                (docked keypad, or typed on wide windows). */}
            {legs.map((leg) => (
              <div className="record-row record-leg" key={leg.id}>
                <button
                  type="button"
                  className="record-leg-account"
                  onClick={() => {
                    setSheetLegId(leg.id);
                    setSheet('leg-account');
                  }}
                >
                  {accountName(leg.accountId)} ›
                </button>
                {wide ? (
                  <input
                    className="record-row-input record-leg-input"
                    inputMode="decimal"
                    aria-label={t('record.amount')}
                    defaultValue={amountToText(Math.abs(leg.amountCents), transaction.currency)}
                    onChange={(e) => {
                      const abs = textToCents(e.target.value, transaction.currency);
                      if (abs === null) return;
                      const next = legDir === 'expense' ? -abs : abs;
                      store.updateTransactionSplit(leg.id, { amountCents: next });
                      syncTotalFromLegs(legs.map((l) => (l.id === leg.id ? { ...l, amountCents: next } : l)));
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className={`record-leg-amount${openLegId === leg.id ? ' editing' : ''}`}
                    onClick={() => toggleLegKeypad(leg.id, leg.amountCents)}
                  >
                    {formatAmount(Math.abs(openLegId === leg.id ? legAmountLocal : leg.amountCents), transaction.currency)}
                  </button>
                )}
                {legs.length > 2 && (
                  <button
                    type="button"
                    className="split-leg-remove"
                    aria-label={t('transaction.removeLeg')}
                    onClick={() => {
                      if (openLegId === leg.id) setOpenLegId(null);
                      store.removeTransactionSplit(leg.id);
                      syncTotalFromLegs(legs.filter((l) => l.id !== leg.id));
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
            {canAddLeg && (
              <button type="button" className="record-row record-row-action" onClick={addLeg}>
                <span className="record-row-label">{t('transaction.addLeg')}</span>
              </button>
            )}
            <button type="button" className="record-row record-row-action record-row-warn" onClick={cancelSplit}>
              <span className="record-row-label">{t('transaction.cancelSplit')}</span>
            </button>
          </>
        ) : locked ? null : (
          <button type="button" className="record-row record-row-action" onClick={beginSplit}>
            <span className="record-row-label">{t('transaction.split')}</span>
          </button>
        )}
      </section>

      {/* ER-D1/ER-D7/ER-D8 — Details. */}
      <section className="record-card">
        <div className="record-card-title">{t('record.details')}</div>
        {locked ? (
          <div className="record-row">
            <span className="record-row-label">{t('record.category')}</span>
            <span className={`record-row-value${category ? '' : ' muted'}`}>
              {category ? categoryLabel(category) : t('category.uncategorized')}
            </span>
          </div>
        ) : (
          <button type="button" className="record-row" onClick={() => setSheet('category')}>
            <span className="record-row-label">{t('record.category')}</span>
            <span className={`record-row-value${category ? '' : ' muted'}`}>
              {category ? categoryLabel(category) : t('category.uncategorized')}
            </span>
          </button>
        )}
        <button type="button" className="record-row" onClick={() => setSheet('when')}>
          <span className="record-row-label">{t('record.when')}</span>
          <span className="record-row-value">{formatDateTime(transaction.occurredAt)}</span>
        </button>
        <label className="record-row">
          <span className="record-row-label">{t('transaction.note')}</span>
          <input
            className="record-row-input"
            placeholder={t('transaction.optional')}
            value={noteStr}
            onChange={(e) => {
              const v = e.target.value;
              setNoteStr(v);
              commit({ note: v || null });
            }}
          />
        </label>
        {!locked && (
          <button type="button" className="record-row" onClick={() => setSheet('location')}>
            <span className="record-row-label">{t('transaction.location')}</span>
            <span className={`record-row-value${merchantStr ? '' : ' muted'}`}>{merchantStr || t('transaction.optional')}</span>
          </button>
        )}
      </section>

      {/* docs/86 INS-D8 — Insurance, on health expenses (or any expense
          that already has coverage). */}
      {showInsurance && <InsuranceCard transaction={transaction} />}
      {refundOf && (
        <p className="field-hint insurance-refund-of">
          {t('insurance.refundOf')}{' '}
          <Link to={`/transactions/${refundOf.id}`} className="section-link">
            {transactionTitle(refundOf, store.categories.find((c) => c.id === refundOf.categoryId))} · {formatAmount(Math.abs(refundOf.amountCents), refundOf.currency)}
          </Link>
        </p>
      )}

      {/* docs/90 — a purchase's refunds, or what a refund is for. */}
      <RefundsCard transaction={transaction} />

      {/* ER-D6 — People, only when it has something to show. */}
      {!locked && (showHousehold || showOnlyMe) && (
        <section className="record-card">
          <div className="record-card-title">{t('record.people')}</div>
          {showHousehold && (
            <>
              <div className="record-row record-row-stacked">
                <span className="record-row-label">{t('transaction.paidBy')}</span>
                <div className="chip-row">
                  {householdMembers(peers, store.profiles).map((m) => (
                    <button
                      key={m.userId}
                      className={`chip chip-payer ${m.userId === transaction.paidByUserId ? 'picked' : ''}`}
                      onClick={() => commit({ paidByUserId: m.userId })}
                    >
                      <PayerBadge label={m.label} mine={m.isYou} />
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
              {/* createdByUserId is immutable (docs/24 D110): read-only. */}
              <div className="record-row">
                <span className="record-row-label">{t('record.loggedBy')}</span>
                <span className="record-row-value muted">{personLabel(transaction.createdByUserId, peers, store.profiles)}</span>
              </div>
            </>
          )}
          {showOnlyMe && (
            <div className="record-row record-row-stacked">
              <OnlyMeToggle
                transaction={transaction}
                accountIds={isSplit ? legs.map((l) => l.accountId) : transaction.accountId ? [transaction.accountId] : []}
                signedIn={authAccount !== null}
                verified={verifiedProfileId === getLocalUserId()}
                onChange={(privateToProfileId) => commit({ privateToProfileId })}
              />
            </div>
          )}
        </section>
      )}

      {/* ER-D4 — Delete at the bottom, same confirm as before. */}
      <button type="button" className="text-link delete-link record-delete" onClick={remove}>
        {t('transaction.delete')}
      </button>

      {/* ER-D2 — docked keypad; its last key, Next, closes it. */}
      {showKeypad && (
        <div className="record-keypad-dock">
          <AmountKeypad
            amountCents={Math.abs(amountCentsLocal)}
            currency={transaction.currency}
            direction={direction}
            onDigit={pressDigit}
            onBackspace={backspace}
            onToggleDirection={toggleDirection}
            hidePreview
            closeLabel={t('record.next')}
            onClose={() => setKeypadOpen(false)}
          />
        </div>
      )}

      {openLeg && !wide && (
        <div className="record-keypad-dock">
          <AmountKeypad
            amountCents={Math.abs(legAmountLocal)}
            currency={transaction.currency}
            direction={legDir}
            onDigit={legPressDigit}
            onBackspace={legBackspace}
            onToggleDirection={() => {}}
            hidePreview
            closeLabel={t('record.next')}
            onClose={() => setOpenLegId(null)}
          />
        </div>
      )}

      {sheet === 'leg-account' && sheetLeg && (
        <BottomSheet title={t('record.account')} onClose={() => setSheet(null)}>
          <AccountCurrencyPicker
            accountId={sheetLeg.accountId}
            currency={transaction.currency}
            listOnly="account"
            onChange={(accountId) => {
              // Two parts on one account make no sense: picking another
              // part's account swaps the two, like From/To on transfers.
              const other = legs.find((l) => l.id !== sheetLeg.id && l.accountId === accountId);
              if (other) store.updateTransactionSplit(other.id, { accountId: sheetLeg.accountId });
              store.updateTransactionSplit(sheetLeg.id, { accountId });
              setSheet(null);
            }}
          />
        </BottomSheet>
      )}
      {sheet === 'location' && (
        <LocationSheet
          value={merchantStr}
          suggestions={locationPanelSuggestions}
          onType={(v) => {
            setMerchantStr(v);
            setMerchantTyping(true);
            commit({ merchant: v.trim() || null });
          }}
          onPick={(m) => {
            setMerchantStr(m ?? '');
            setMerchantTyping(false);
            commit({ merchant: m });
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'account' && (
        <BottomSheet title={t('record.account')} onClose={() => setSheet(null)}>
          <AccountCurrencyPicker
            accountId={transaction.accountId}
            currency={transaction.currency}
            listOnly="account"
            onChange={(accountId, currency) => {
              commit({ accountId, currency });
              setSheet(null);
            }}
          />
        </BottomSheet>
      )}
      {sheet === 'currency' && (
        <BottomSheet title={t('record.currency')} onClose={() => setSheet(null)}>
          <AccountCurrencyPicker
            accountId={transaction.accountId}
            currency={transaction.currency}
            listOnly="currency"
            onChange={(_accountId, currency) => {
              commit({ currency });
              setAmountText(amountToText(Math.abs(amountCentsLocal), currency));
              setSheet(null);
            }}
          />
        </BottomSheet>
      )}
      {sheet === 'category' && (
        <BottomSheet title={t('record.category')} onClose={() => setSheet(null)}>
          <CategoryPicker
            selectedId={transaction.categoryId}
            onPick={(categoryId) => {
              commit({ categoryId });
              setSheet(null);
            }}
          />
        </BottomSheet>
      )}
      {sheet === 'when' && (
        <BottomSheet title={t('record.when')} onClose={() => setSheet(null)}>
          <div className="field-pair">
            <label className="field-label">
              {t('transaction.date')}
              <input
                className="text-input"
                type="date"
                value={datePart(transaction.occurredAt)}
                onChange={(e) => {
                  // Native date inputs can fire an empty value while a typed
                  // date is incomplete — never write that.
                  if (!e.target.value) return;
                  commit({ occurredAt: combine(e.target.value, timePart(transaction.occurredAt)) });
                }}
              />
            </label>
            <label className="field-label">
              {t('transaction.time')}
              <input
                className="text-input"
                type="time"
                value={timePart(transaction.occurredAt)}
                onChange={(e) => {
                  if (!e.target.value) return;
                  commit({ occurredAt: combine(datePart(transaction.occurredAt), e.target.value) });
                }}
              />
            </label>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}

// docs/77 — "Only me". Offered only on records this person logged, and
// usable once their profile has a PIN and this device is verified as them
// (the server enforces both; this only explains what's missing). Turning
// it off is always allowed.
export function OnlyMeToggle({
  transaction,
  accountIds,
  signedIn,
  verified,
  onChange,
}: {
  // docs/82 — a transfer uses this too; only the flag is read.
  transaction: Pick<Transaction, 'privateToProfileId'>;
  accountIds: string[];
  signedIn: boolean;
  verified: boolean;
  onChange: (privateToProfileId: string | null) => void;
}) {
  const store = useStore();
  const { t } = useTranslation();
  const me = getLocalUserId();
  const hasPin = store.profiles.find((p) => p.id === me)?.hasPin ?? false;
  // Local mirror, same reason as the form's other fields: the store only
  // catches up after the async DB round-trip, and a checkbox bound to it
  // would flip back in between.
  const [isPrivate, setIsPrivate] = useState(() => transaction.privateToProfileId !== null);
  const canTurnOn = signedIn && hasPin && verified;
  // Someone else's (or a shared) account shows a different balance to
  // the rest of the household once this row is hidden from them.
  const othersAccount = accountIds.some((id) => store.accounts.find((a) => a.id === id)?.ownerUserId !== me);

  return (
    <div>
      <label className="schedule-toggle">
        <input
          type="checkbox"
          checked={isPrivate}
          disabled={!isPrivate && !canTurnOn}
          onChange={(e) => {
            setIsPrivate(e.target.checked);
            onChange(e.target.checked ? me : null);
          }}
        />
        <PrivateMark />
        <span>{t('transaction.onlyMe')}</span>
      </label>
      {isPrivate ? (
        <p className="field-hint">
          {t('transaction.onlyMeOn')}
          {othersAccount && ` ${t('transaction.onlyMeAccountNote')}`}
        </p>
      ) : !signedIn ? (
        <p className="field-hint">{t('transaction.onlyMeNeedsSignIn')}</p>
      ) : !hasPin ? (
        <p className="field-hint">
          <Link to="/settings/household/pin">{t('transaction.onlyMeNeedsPin')}</Link>
        </p>
      ) : !verified ? (
        <p className="field-hint">
          <Link to="/settings/household/pin?mode=verify">{t('transaction.onlyMeNeedsVerify')}</Link>
        </p>
      ) : (
        <p className="field-hint">{t('transaction.onlyMeOff')}</p>
      )}
    </div>
  );
}
