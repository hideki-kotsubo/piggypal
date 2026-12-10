import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { appendDigit, dropDigit } from '../lib/cents';
import { formatAmount } from '../lib/format';
import { isFreshBlank, markFreshBlank } from '../lib/freshBlankTransactions';
import { useAuthAccount, useVerifiedProfileId } from '../lib/auth';
import { getLocalUserId } from '../lib/identity';
import { hasHousehold, useHouseholdPeers } from '../lib/household';
import { usePane } from '../lib/pane';
import type { Transfer } from '../lib/types';
import { AccountCurrencyPicker } from './AccountCurrencyPicker';
import { AmountKeypad } from './AmountKeypad';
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
        <span style={{ width: '3rem' }} />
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

  function commit(patch: Partial<Transfer>) {
    store.updateTransfer(transfer.id, patch);
  }

  // T-D6 — same currency means one amount, written to both sides.
  function setFrom(cents: number) {
    setFromCents(cents);
    if (sameCurrency) {
      setToCents(cents);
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
    }
    // Now two currencies: what arrived is unknown (never converted, T-D3),
    // so it starts empty with its keypad open, instead of a copy of the
    // sent amount that typing would append to.
    if (nextFromCurrency !== nextToCurrency && transfer.fromCurrency === transfer.toCurrency) {
      patch.toAmountCents = 0;
      setToCents(0);
      setKeypad('to');
    }
    commit(patch);
  }

  function swap() {
    setFromCents(toCents);
    setToCents(fromCents);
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

  return (
    <div className="account-form">
      <RecordKindSwitch value="transfer" onPick={pickKind} />

      <button type="button" className={`amount-preview amount-tap ${keypad === 'from' ? 'editing' : ''}`} onClick={() => setKeypad(keypad === 'from' ? null : 'from')}>
        {formatAmount(fromCents, transfer.fromCurrency)}
      </button>
      {!sameCurrency && (
        <button type="button" className={`amount-tap amount-received ${keypad === 'to' ? 'editing' : ''}`} onClick={() => setKeypad(keypad === 'to' ? null : 'to')}>
          {t('transfer.received', { amount: formatAmount(toCents, transfer.toCurrency) })}
        </button>
      )}
      {keypad && (
        <AmountKeypad
          amountCents={keypadCents}
          currency={keypadCurrency}
          direction="income"
          onDigit={(d) => setKeypadCents(appendDigit(keypadCents, d, keypadCurrency))}
          onBackspace={() => setKeypadCents(dropDigit(keypadCents, keypadCurrency))}
          onToggleDirection={() => {}}
          hidePreview
          closeLabel={t('transfer.next')}
          onClose={() => setKeypad(null)}
        />
      )}

      <div className="transfer-sides">
        <div className="field-label">{t('transfer.from')}</div>
        <AccountCurrencyPicker
          accountId={transfer.fromAccountId}
          currency={transfer.fromCurrency}
          onChange={(accountId, currency) => pickSide('from', accountId, currency)}
        />
        <button type="button" className="text-link transfer-swap" onClick={swap}>
          ⇅ {t('transfer.swap')}
        </button>
        <div className="field-label">{t('transfer.to')}</div>
        <AccountCurrencyPicker
          accountId={transfer.toAccountId}
          currency={transfer.toCurrency}
          onChange={(accountId, currency) => pickSide('to', accountId, currency)}
        />
        {!sameCurrency && <p className="field-hint">{t('transfer.crossCurrencyHint')}</p>}
      </div>

      {showOnlyMe && (
        <OnlyMeToggle
          transaction={transfer}
          accountIds={[transfer.fromAccountId, transfer.toAccountId]}
          signedIn={authAccount !== null}
          verified={verifiedProfileId === getLocalUserId()}
          onChange={(privateToProfileId) => commit({ privateToProfileId })}
        />
      )}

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

      <label className="field-label">
        {t('transaction.note')}
        <input
          className="text-input"
          placeholder={t('transaction.optional')}
          value={noteStr}
          onChange={(e) => {
            setNoteStr(e.target.value);
            commit({ note: e.target.value || null });
          }}
        />
      </label>

      <div className="form-actions">
        <button className="save-btn" onClick={onDone}>{t('common.done')}</button>
      </div>
      {/* docs/87 ER-D4 — Delete at the bottom, away from Back. */}
      <div className="form-actions transfer-delete">
        <button className="text-link delete-link" onClick={remove}>{t('transfer.delete')}</button>
      </div>
    </div>
  );
}
