import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { amountToText, appendDigit, dropDigit, textToCents } from '../lib/cents';
import { accountLabel, formatAmount, formatDateTime } from '../lib/format';
import { isFreshBlank, markFreshBlank } from '../lib/freshBlankTransactions';
import { useAuthAccount, useVerifiedProfileId } from '../lib/auth';
import { getLocalUserId } from '../lib/identity';
import { hasHousehold, useHouseholdPeers } from '../lib/household';
import { usePane } from '../lib/pane';
import { useWidthClass } from '../lib/layout';
import type { Transfer } from '../lib/types';
import { AccountCurrencyPicker } from './AccountCurrencyPicker';
import { AmountKeypad } from './AmountKeypad';
import { BottomSheet } from './BottomSheet';
import { OnlyMeToggle } from './TransactionEditForm';
import { RecordKindSwitch, type RecordKind } from './RecordKindSwitch';

const shownInPane = new Map<string, number>();

function datePart(occurredAt: string): string {
  return occurredAt.slice(0, 10);
}
function timePart(occurredAt: string): string {
  return occurredAt.slice(11, 16);
}
function combine(date: string, time: string): string {
  return `${date}T${time}:00`;
}

// docs/82 T-D12 — one transfer: From and To (each an account and a
// currency), the amount (a second one when the currencies differ, T-D3),
// date and time, note, Only me. Autosaves like the transaction screen; a
// fresh blank one (from "+") is dropped on leaving at $0 (docs/23).
export function TransferScreen() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const store = useStore();
  const pane = usePane();
  const location = useLocation();
  const transfer = store.transfers.find((tr) => tr.id === id && !tr.deletedAt);
  const storeRef = useRef(store);
  storeRef.current = store;

  function finish() {
    if (transfer && transfer.fromAmountCents === 0 && isFreshBlank(transfer.id)) store.deleteTransfer(transfer.id);
    if (pane?.pane === 'detail') navigate({ pathname: pane.base, search: location.search });
    else navigate(-1);
  }

  const inPane = pane?.pane === 'detail';
  useEffect(() => {
    if (!inPane || !id) return;
    shownInPane.set(id, (shownInPane.get(id) ?? 0) + 1);
    return () => {
      shownInPane.set(id, (shownInPane.get(id) ?? 1) - 1);
      setTimeout(() => {
        if ((shownInPane.get(id) ?? 0) > 0) return;
        shownInPane.delete(id);
        const current = storeRef.current.transfers.find((tr) => tr.id === id && !tr.deletedAt);
        if (current && current.fromAmountCents === 0 && isFreshBlank(id)) storeRef.current.deleteTransfer(id);
      }, 0);
    };
  }, [inPane, id]);

  return (
    <main className="home">
      <div className="app-bar">
        <button className="back-link" onClick={finish}>← {t('common.back')}</button>
        <span className="wordmark">{t('transfer.title')}</span>
        {/* docs/87 — Done top right, like the record screen. */}
        {transfer ? (
          <button type="button" className="save-btn app-bar-done" onClick={finish}>
            {t('common.done')}
          </button>
        ) : (
          <span style={{ width: '3rem' }} />
        )}
      </div>
      {transfer ? (
        <div className="transaction-screen-content">
          <TransferForm key={transfer.id} transfer={transfer} onDone={finish} />
        </div>
      ) : (
        <p className="empty-note">{t('transfer.missing')}</p>
      )}
    </main>
  );
}

function TransferForm({ transfer, onDone }: { transfer: Transfer; onDone: () => void }) {
  const store = useStore();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const peers = useHouseholdPeers();
  const [authAccount] = useAuthAccount();
  const verifiedProfileId = useVerifiedProfileId();
  // Local mirrors, same reason as TransactionEditForm's: the store only
  // catches up after an async round-trip, and fast typing would race it.
  const [fromCents, setFromCents] = useState(transfer.fromAmountCents);
  const [toCents, setToCents] = useState(transfer.toAmountCents);
  const [noteStr, setNoteStr] = useState(transfer.note ?? '');
  // docs/87 ER-D2 — keypad on demand: open on a blank record.
  const [keypad, setKeypad] = useState<'from' | 'to' | null>(transfer.fromAmountCents === 0 ? 'from' : null);
  const sameCurrency = transfer.fromCurrency === transfer.toCurrency;
  const wide = useWidthClass() !== 'compact';
  // Wide windows type the amounts (docs/87); kept as text so "12." isn't
  // rewritten mid-typing.
  const [fromText, setFromText] = useState(() => amountToText(transfer.fromAmountCents, transfer.fromCurrency));
  const [toText, setToText] = useState(() => amountToText(transfer.toAmountCents, transfer.toCurrency));
  const [sheet, setSheetState] = useState<'from' | 'to' | 'when' | null>(null);
  // A panel always closes the keypad first: it would sit behind it.
  function setSheet(next: typeof sheet) {
    if (next) setKeypad(null);
    setSheetState(next);
  }

  function commit(patch: Partial<Transfer>) {
    store.updateTransfer(transfer.id, patch);
  }

  // T-D6 — same currency means one amount, written to both sides.
  function setFrom(cents: number) {
    setFromCents(cents);
    if (sameCurrency) {
      setToCents(cents);
      setToText(amountToText(cents, transfer.toCurrency));
      commit({ fromAmountCents: cents, toAmountCents: cents });
    } else commit({ fromAmountCents: cents });
  }
  function setTo(cents: number) {
    setToCents(cents);
    commit({ toAmountCents: cents });
  }

  // Picking the other side's account swaps the two sides, so From and To
  // can never be the same account (the table refuses it).
  function pickSide(side: 'from' | 'to', accountId: string, currency: string) {
    const otherId = side === 'from' ? transfer.toAccountId : transfer.fromAccountId;
    if (accountId === otherId) {
      swap();
      return;
    }
    const nextFromCurrency = side === 'from' ? currency : transfer.fromCurrency;
    const nextToCurrency = side === 'to' ? currency : transfer.toCurrency;
    const patch: Partial<Transfer> =
      side === 'from' ? { fromAccountId: accountId, fromCurrency: currency } : { toAccountId: accountId, toCurrency: currency };
    // Back to one currency: the received amount follows the sent one.
    if (nextFromCurrency === nextToCurrency && fromCents !== toCents) {
      patch.toAmountCents = fromCents;
      setToCents(fromCents);
      setToText(amountToText(fromCents, nextToCurrency));
    }
    // Now two currencies: what arrived is unknown (never converted, T-D3),
    // so it starts empty with its keypad open, instead of a copy of the
    // sent amount that typing would append to.
    if (nextFromCurrency !== nextToCurrency && transfer.fromCurrency === transfer.toCurrency) {
      patch.toAmountCents = 0;
      setToCents(0);
      setToText('');
      if (!wide) setKeypad('to');
    }
    commit(patch);
  }

  function swap() {
    setFromCents(toCents);
    setToCents(fromCents);
    setFromText(amountToText(toCents, transfer.toCurrency));
    setToText(amountToText(fromCents, transfer.fromCurrency));
    commit({
      fromAccountId: transfer.toAccountId,
      fromAmountCents: toCents,
      fromCurrency: transfer.toCurrency,
      toAccountId: transfer.fromAccountId,
      toAmountCents: fromCents,
      toCurrency: transfer.fromCurrency,
    });
  }

  function pickKind(kind: RecordKind) {
    if (kind === 'transfer') return;
    const wasBlank = fromCents === 0 && isFreshBlank(transfer.id);
    store
      .transferToTransaction(transfer.id, kind)
      .then((newId) => {
        if (!newId) return;
        if (wasBlank) markFreshBlank(newId);
        navigate(`/transactions/${newId}`, { replace: true });
      })
      .catch((err) => console.error('flowtab: transferToTransaction failed', err));
  }

  function remove() {
    if (!window.confirm(t('transfer.confirmDelete'))) return;
    store.deleteTransfer(transfer.id);
    onDone();
  }

  const keypadCents = keypad === 'to' ? toCents : fromCents;
  const keypadCurrency = keypad === 'to' ? transfer.toCurrency : transfer.fromCurrency;
  const setKeypadCents = keypad === 'to' ? setTo : setFrom;
  const showOnlyMe = (hasHousehold(peers) || transfer.privateToProfileId) && transfer.createdByUserId === getLocalUserId();
  const accountName = (accountId: string) => {
    const a = store.accounts.find((x) => x.id === accountId);
    return a ? accountLabel(a) : '—';
  };
  const sideAccountId = sheet === 'to' ? transfer.toAccountId : transfer.fromAccountId;
  const sideCurrency = sheet === 'to' ? transfer.toCurrency : transfer.fromCurrency;

  return (
    <div className={`record-form${keypad && !wide ? ' with-keypad' : ''}`}>
      {/* docs/87 — the amount on top (and what arrived, when the two
          currencies differ, T-D3), Expense / Income / Transfer under it.
          Phones use the docked keypad; wide windows type. */}
      <div className="record-amount-block">
        {wide ? (
          <input
            className="record-amount record-amount-input"
            inputMode="decimal"
            aria-label={t('record.amount')}
            value={fromText}
            onChange={(e) => {
              setFromText(e.target.value);
              const abs = textToCents(e.target.value, transfer.fromCurrency);
              if (abs !== null) setFrom(abs);
            }}
          />
        ) : (
          <button
            type="button"
            className={`record-amount record-amount-tap${keypad === 'from' ? ' editing' : ''}`}
            aria-label={t('record.amount')}
            onClick={() => setKeypad(keypad === 'from' ? null : 'from')}
          >
            {formatAmount(fromCents, transfer.fromCurrency)}
          </button>
        )}
        {!sameCurrency &&
          (wide ? (
            <label className="transfer-received-field">
              <span>{t('transfer.receivedLabel')}</span>
              <input
                className="text-input"
                inputMode="decimal"
                value={toText}
                onChange={(e) => {
                  setToText(e.target.value);
                  const abs = textToCents(e.target.value, transfer.toCurrency);
                  if (abs !== null) setTo(abs);
                }}
              />
              <span>{transfer.toCurrency}</span>
            </label>
          ) : (
            <button
              type="button"
              className={`amount-tap amount-received${keypad === 'to' ? ' editing' : ''}`}
              onClick={() => setKeypad(keypad === 'to' ? null : 'to')}
            >
              {t('transfer.received', { amount: formatAmount(toCents, transfer.toCurrency) })}
            </button>
          ))}
        <RecordKindSwitch value="transfer" onPick={pickKind} />
      </div>

      {/* From, Swap, To — each side opens its own panel. */}
      <section className="record-card">
        <div className="record-card-title">{t('transfer.accounts')}</div>
        <button type="button" className="record-row" onClick={() => setSheet('from')}>
          <span className="record-row-label">{t('transfer.from')}</span>
          <span className="record-row-value">
            {accountName(transfer.fromAccountId)} · {transfer.fromCurrency}
          </span>
        </button>
        <button type="button" className="record-row record-row-action" onClick={swap}>
          <span className="record-row-label">⇅ {t('transfer.swap')}</span>
        </button>
        <button type="button" className="record-row" onClick={() => setSheet('to')}>
          <span className="record-row-label">{t('transfer.to')}</span>
          <span className="record-row-value">
            {accountName(transfer.toAccountId)} · {transfer.toCurrency}
          </span>
        </button>
        {!sameCurrency && <p className="field-hint record-card-hint">{t('transfer.crossCurrencyHint')}</p>}
      </section>

      <section className="record-card">
        <div className="record-card-title">{t('record.details')}</div>
        <button type="button" className="record-row" onClick={() => setSheet('when')}>
          <span className="record-row-label">{t('record.when')}</span>
          <span className="record-row-value">{formatDateTime(transfer.occurredAt)}</span>
        </button>
        <label className="record-row">
          <span className="record-row-label">{t('transaction.note')}</span>
          <input
            className="record-row-input"
            placeholder={t('transaction.optional')}
            value={noteStr}
            onChange={(e) => {
              setNoteStr(e.target.value);
              commit({ note: e.target.value || null });
            }}
          />
        </label>
      </section>

      {showOnlyMe && (
        <section className="record-card">
          <div className="record-card-title">{t('record.people')}</div>
          <div className="record-row record-row-stacked">
            <OnlyMeToggle
              transaction={transfer}
              accountIds={[transfer.fromAccountId, transfer.toAccountId]}
              signedIn={authAccount !== null}
              verified={verifiedProfileId === getLocalUserId()}
              onChange={(privateToProfileId) => commit({ privateToProfileId })}
            />
          </div>
        </section>
      )}

      {/* docs/87 ER-D4 — Delete at the bottom, away from Back. */}
      <button type="button" className="text-link delete-link record-delete" onClick={remove}>
        {t('transfer.delete')}
      </button>

      {keypad && !wide && (
        <div className="record-keypad-dock">
          <AmountKeypad
            amountCents={keypadCents}
            currency={keypadCurrency}
            direction="income"
            onDigit={(d) => setKeypadCents(appendDigit(keypadCents, d, keypadCurrency))}
            onBackspace={() => setKeypadCents(dropDigit(keypadCents, keypadCurrency))}
            onToggleDirection={() => {}}
            hidePreview
            closeLabel={t('record.next')}
            onClose={() => setKeypad(null)}
          />
        </div>
      )}

      {(sheet === 'from' || sheet === 'to') && (
        <BottomSheet title={sheet === 'from' ? t('transfer.from') : t('transfer.to')} onClose={() => setSheet(null)}>
          <AccountCurrencyPicker
            accountId={sideAccountId}
            currency={sideCurrency}
            listOnly="account"
            onChange={(accountId, currency) => {
              pickSide(sheet, accountId, currency);
              setSheet(null);
            }}
          />
          <div className="field-label sheet-sublabel">{t('record.currency')}</div>
          <AccountCurrencyPicker
            accountId={sideAccountId}
            currency={sideCurrency}
            listOnly="currency"
            onChange={(_accountId, currency) => {
              pickSide(sheet, sideAccountId, currency);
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
                value={datePart(transfer.occurredAt)}
                onChange={(e) => {
                  if (!e.target.value) return;
                  commit({ occurredAt: combine(e.target.value, timePart(transfer.occurredAt)) });
                }}
              />
            </label>
            <label className="field-label">
              {t('transaction.time')}
              <input
                className="text-input"
                type="time"
                value={timePart(transfer.occurredAt)}
                onChange={(e) => {
                  if (!e.target.value) return;
                  commit({ occurredAt: combine(datePart(transfer.occurredAt), e.target.value) });
                }}
              />
            </label>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}
