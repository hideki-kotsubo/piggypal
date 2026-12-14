import { amountToText, appendDigit, centsPerUnit, dropDigit, textToCents } from '../lib/cents';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { categoryLabel } from '../lib/starterLabels';
import { totalsByCurrency } from '../lib/filterTransactions';
import { accountLabel, formatAmount, formatOccurrenceDate, nowUtc } from '../lib/format';
import { useWidthClass } from '../lib/layout';
import { locationSuggestions } from '../lib/locationSuggestions';
import {
  addDays,
  describeCadence,
  installmentAmount,
  nextOpenOccurrence,
  openOccurrences,
  postedKeys,
  todayLocal,
} from '../lib/schedules';
import type { ScheduleFreq, ScheduledPayment } from '../lib/types';
import { AccountCurrencyPicker } from './AccountCurrencyPicker';
import { AmountKeypad } from './AmountKeypad';
import { BottomSheet } from './BottomSheet';
import { LocationSheet } from './LocationSheet';
import { CategoryPicker } from './CategoryPicker';
import { OccurrenceRow } from './SchedulesScreen';
import { RecordKindSwitch, type RecordKind } from './RecordKindSwitch';

const FREQS: { value: ScheduleFreq; labelKey: string }[] = [
  { value: 'weekly', labelKey: 'schedule.weekly' },
  { value: 'monthly', labelKey: 'schedule.monthly' },
  { value: 'yearly', labelKey: 'schedule.yearly' },
];

// docs/57 D210 — the fields that decide *when* occurrences fall. Changing
// one on a rule that already has posted (or skipped) occurrences would
// re-project its whole past and orphan that history, so on such a rule
// these are staged locally and applied as a split from a chosen date
// instead of written in place.
type TimingPatch = Partial<Pick<ScheduledPayment, 'freq' | 'intervalCount' | 'anchorDate'>>;
const TIMING_KEYS = new Set<keyof ScheduledPayment>(['freq', 'intervalCount', 'anchorDate']);

const COMING_UP = 3;

export function ScheduleScreen() {
  const { id } = useParams();
  const store = useStore();
  const { t } = useTranslation();
  if (id === 'new') return <ScheduleEditor rule={null} />;
  const rule = store.scheduledPayments.find((r) => r.id === id && !r.deletedAt);
  if (!rule) {
    return (
      <main className="home">
        <div className="app-bar">
          <Link to="/schedules" className="back-link">← {t('common.back')}</Link>
          <span className="wordmark">{t('schedules.title')}</span>
          <span style={{ width: '3rem' }} />
        </div>
        <p className="empty-note">{t('schedule.missing')}</p>
      </main>
    );
  }
  return <ScheduleEditor key={rule.id} rule={rule} />;
}

function parsePositiveInt(v: string): number | null {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function ScheduleEditor({ rule }: { rule: ScheduledPayment | null }) {
  const store = useStore();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const isNew = rule === null;
  const today = todayLocal();

  const [draft, setDraft] = useState<ScheduledPayment>(() => {
    const accountId = store.defaultAccountId();
    return {
      id: '',
      name: '',
      accountId: accountId || null,
      categoryId: null,
      amountCents: 0,
      amountMode: 'fixed',
      currency: store.defaultCurrencyFor(accountId),
      merchant: null,
      note: null,
      paidByUserId: store.defaultPayerFor(accountId),
      kind: 'recurring',
      freq: 'monthly',
      intervalCount: 1,
      anchorDate: today,
      occurrenceCount: null,
      endDate: null,
      startIndex: 1,
      autoPost: false,
      paused: false,
      archived: false,
      deletedAt: null,
      updatedAt: nowUtc(),
    };
  });
  const [timingDraft, setTimingDraft] = useState<TimingPatch>({});
  const base: ScheduledPayment = rule ?? draft;
  const view: ScheduledPayment = { ...base, ...timingDraft };

  const posted = postedKeys(store.transactions, store.transfers);
  const history = rule
    ? store.transactions
        .filter((tx) => tx.scheduleId === rule.id)
        .sort((a, b) => ((a.occurrenceDate ?? '') < (b.occurrenceDate ?? '') ? 1 : -1))
    : [];
  // docs/82 phase 4 — a transfer rule's occurrences post as transfers.
  const transferHistory = rule
    ? store.transfers
        .filter((tr) => tr.scheduleId === rule.id)
        .sort((a, b) => ((a.occurrenceDate ?? '') < (b.occurrenceDate ?? '') ? 1 : -1))
    : [];
  const lastLoggedDate =
    [history[0]?.occurrenceDate, transferHistory[0]?.occurrenceDate].filter((d): d is string => !!d).sort().pop() ?? null;
  const loggedCount = history.length + transferHistory.length;
  const stagesTiming = !isNew && loggedCount > 0;

  // Local mirrors for free-text and keypad fields — same reason as
  // AccountForm/TransactionEditForm: binding inputs straight to store
  // values that round-trip through an async DB write jumps the cursor.
  const [nameStr, setNameStr] = useState(() => base.name);
  const [noteStr, setNoteStr] = useState(() => base.note ?? '');
  const [merchantStr, setMerchantStr] = useState(() => base.merchant ?? '');
  const [amountLocal, setAmountLocal] = useState(() => base.amountCents);
  const [countStr, setCountStr] = useState(() => (base.occurrenceCount ? String(base.occurrenceCount) : ''));
  const [startIndexStr, setStartIndexStr] = useState(() => String(base.startIndex));
  const [intervalStr, setIntervalStr] = useState(() => String(base.intervalCount));
  const wide = useWidthClass() !== 'compact';
  // docs/87 — keypad on demand (open on a new rule), panels for pickers.
  const [keypadOpen, setKeypadOpen] = useState(() => isNew);
  const [amountText, setAmountText] = useState(() => amountToText(Math.abs(base.amountCents), base.currency));
  const [sheet, setSheetState] = useState<'account' | 'currency' | 'from' | 'to' | 'category' | 'location' | null>(null);
  // A panel always closes the keypad first: it would sit behind it.
  function setSheet(next: typeof sheet) {
    if (next) setKeypadOpen(false);
    setSheetState(next);
  }
  const [endMode, setEndMode] = useState<'never' | 'date' | 'count'>(() =>
    base.endDate ? 'date' : base.kind === 'recurring' && base.occurrenceCount ? 'count' : 'never',
  );
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  function commit(patch: Partial<ScheduledPayment>) {
    if (!rule) {
      setDraft((d) => ({ ...d, ...patch }));
      return;
    }
    const timing: TimingPatch = {};
    const rest: Partial<ScheduledPayment> = {};
    for (const [k, v] of Object.entries(patch) as [keyof ScheduledPayment, never][]) {
      if (stagesTiming && TIMING_KEYS.has(k)) (timing as Record<string, unknown>)[k] = v;
      else (rest as Record<string, unknown>)[k] = v;
    }
    if (Object.keys(timing).length > 0) {
      setTimingDraft((prev) => {
        // The split needs a start date after the last logged payment —
        // default it to the next open one so a bare frequency change is
        // immediately applicable.
        const anchorDefault =
          prev.anchorDate ?? timing.anchorDate ?? nextOpenOccurrence(rule, posted, addDays(lastLoggedDate ?? today, 1))?.date ?? today;
        return { ...prev, anchorDate: anchorDefault, ...timing };
      });
    }
    if (Object.keys(rest).length > 0) store.updateScheduledPayment(rule.id, rest);
  }

  // docs/82 phase 4 — a rule with a To account is a scheduled transfer:
  // one currency, amount kept unsigned, no category/location/payer.
  const isTransfer = !!view.toAccountId;
  const direction: 'expense' | 'income' = isTransfer ? 'income' : amountLocal <= 0 ? 'expense' : 'income';
  const recordKind: RecordKind = isTransfer ? 'transfer' : direction;
  const liveAccounts = store.accounts.filter((a) => !a.archived);
  // Switching a rule's kind would orphan what it already logged, so only
  // a rule with nothing logged yet can change it.
  const canSwitchKind = isNew || loggedCount === 0;
  function pickKind(kind: RecordKind) {
    if (kind === 'transfer') {
      const to = liveAccounts.find((a) => a.id !== view.accountId);
      if (!to || !view.accountId) return;
      if (view.kind === 'installment') setKind('recurring');
      const abs = Math.abs(amountLocal);
      setAmountLocal(abs);
      setMerchantStr('');
      commit({ toAccountId: to.id, amountCents: abs, categoryId: null, merchant: null });
      return;
    }
    const abs = Math.abs(amountLocal);
    const signed = kind === 'expense' ? -abs : abs;
    setAmountLocal(signed);
    commit({ toAccountId: null, amountCents: signed });
  }
  // Picking the other side's account swaps the two, so From and To are
  // never the same account (the table refuses it).
  function pickSide(side: 'from' | 'to', accountId: string, currency: string) {
    const other = side === 'from' ? view.toAccountId : view.accountId;
    if (accountId === other) {
      commit({ accountId: view.toAccountId, toAccountId: view.accountId });
      return;
    }
    if (side === 'to') commit({ toAccountId: accountId });
    else commit(isNew ? { accountId, currency, paidByUserId: store.defaultPayerFor(accountId) } : { accountId, currency });
  }
  function setAmount(next: number) {
    setAmountLocal(next);
    commit({ amountCents: next });
  }

  const category = store.categories.find((c) => c.id === view.categoryId);
  // docs/15's Location chips, same as TransactionEditForm's — every
  // posted occurrence copies this onto its transaction (D216), so it
  // should read the same as one typed there: a set location shows alone,
  // otherwise the six most used, narrowed while typing.
  const [merchantTyping, setMerchantTyping] = useState(false);
  const locationPanelSuggestions = locationSuggestions(
    store.transactions.filter((tx) => !tx.deletedAt),
    merchantTyping ? merchantStr : '',
    { limit: 12 },
  ).filter((m) => !merchantTyping || m !== merchantStr);

  function saveNew() {
    const name = nameStr.trim();
    if (!name) return setError(t('schedule.errName'));
    if (draft.amountCents === 0) return setError(t('schedule.errAmount'));
    if (!draft.accountId) return setError(t('schedule.errAccount'));
    if (draft.toAccountId && draft.toAccountId === draft.accountId) return setError(t('schedule.errToAccount'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.anchorDate)) return setError(t('schedule.errFirstDate'));
    if (draft.kind === 'installment') {
      if (!draft.occurrenceCount || draft.occurrenceCount < 2) return setError(t('schedule.errInstallments'));
      if (draft.startIndex > draft.occurrenceCount) return setError(t('schedule.errStartIndex', { count: draft.occurrenceCount }));
    }
    if (endMode === 'date' && !draft.endDate) return setError(t('schedule.errEndDate'));
    if (endMode === 'count' && !draft.occurrenceCount) return setError(t('schedule.errCount'));
    const id = crypto.randomUUID();
    store.addScheduledPayment({ ...draft, id, name, note: noteStr.trim() || null, updatedAt: nowUtc() });
    navigate(`/schedules/${id}`, { replace: true });
  }

  // docs/57 D217 — what a delete will take with it: only payments still
  // live (skipped ones are already deleted), totalled per currency.
  const livePayments = history.filter((tx) => !tx.deletedAt);
  const liveTransfers = transferHistory.filter((tr) => !tr.deletedAt);
  const liveTotals = [
    ...totalsByCurrency(livePayments),
    ...[...new Set(liveTransfers.map((tr) => tr.fromCurrency))].map((currency) => ({
      currency,
      cents: liveTransfers.filter((tr) => tr.fromCurrency === currency).reduce((sum, tr) => sum + tr.fromAmountCents, 0),
    })),
  ]
    .map((tx) => formatAmount(Math.abs(tx.cents), tx.currency))
    .join(' + ');
  const liveCount = livePayments.length + liveTransfers.length;

  async function confirmDelete() {
    if (!rule) return;
    await store.deleteScheduledPayment(rule.id);
    navigate('/schedules', { replace: true });
  }

  async function applyTiming() {
    if (!rule || !view.anchorDate) return;
    if (lastLoggedDate && view.anchorDate <= lastLoggedDate) {
      setError(t('schedule.errTimingStart', { date: formatOccurrenceDate(lastLoggedDate, today) }));
      return;
    }
    const { anchorDate, ...rest } = timingDraft;
    const newId = await store.splitScheduledPayment(rule.id, anchorDate ?? view.anchorDate, rest);
    navigate(`/schedules/${newId}`, { replace: true });
  }

  function setKind(kind: ScheduledPayment['kind']) {
    if (kind === view.kind) return;
    // Installments always end by count; a recurring rule starts open-ended.
    const count = kind === 'installment' ? parsePositiveInt(countStr) : null;
    if (kind === 'recurring') setCountStr('');
    setEndMode('never');
    commit({ kind, occurrenceCount: count, endDate: null, startIndex: 1 });
    setStartIndexStr('1');
  }

  function setEnd(mode: 'never' | 'date' | 'count') {
    setEndMode(mode);
    if (mode === 'never') commit({ endDate: null, occurrenceCount: null });
    if (mode === 'date') commit({ occurrenceCount: null, endDate: view.endDate ?? addDays(view.anchorDate, 365) });
    if (mode === 'count') commit({ endDate: null, occurrenceCount: parsePositiveInt(countStr) });
  }

  const coming = rule && !rule.paused && !rule.archived ? openOccurrences(rule, posted, rule.anchorDate, addDays(today, 3 * 366)).slice(0, COMING_UP) : [];
  const perInstallment =
    view.kind === 'installment' && view.occurrenceCount && view.occurrenceCount > 0
      ? installmentAmount(view.amountCents, view.occurrenceCount, 2, centsPerUnit(view.currency))
      : null;
  const firstInstallment =
    view.kind === 'installment' && view.occurrenceCount ? installmentAmount(view.amountCents, view.occurrenceCount, 1, centsPerUnit(view.currency)) : null;

  const accountName = (accountId: string | null | undefined) => {
    const a = store.accounts.find((x) => x.id === accountId);
    return a ? accountLabel(a) : '—';
  };
  const amountCaption = view.kind === 'installment' ? t('schedule.purchaseTotal') : t('schedule.amountEach');

  return (
    <main className="home">
      <div className="app-bar">
        <Link to="/schedules" className="back-link">← {t('common.back')}</Link>
        <span className="wordmark">{isNew ? t('schedule.new') : t('schedule.title')}</span>
        {/* docs/87 — Done top right on a saved rule (every field autosaves);
            a new one still needs Save at the bottom, where its errors show. */}
        {isNew ? (
          <span style={{ width: '3rem' }} />
        ) : (
          <button type="button" className="save-btn app-bar-done" onClick={() => navigate('/schedules')}>
            {t('common.done')}
          </button>
        )}
      </div>

      <div className="transaction-screen-content">
        <div className={`record-form${keypadOpen && !wide ? ' with-keypad' : ''}`}>
          {/* docs/87 — the amount on top, Expense / Income / Transfer under
              it. A rule that has logged payments can still flip between
              expense and income, but not to or from a transfer. */}
          <div className="record-amount-block">
            <div className="record-card-title">{amountCaption}</div>
            {wide ? (
              <input
                className="record-amount record-amount-input"
                inputMode="decimal"
                aria-label={amountCaption}
                value={amountText}
                onChange={(e) => {
                  setAmountText(e.target.value);
                  const abs = textToCents(e.target.value, view.currency);
                  if (abs !== null) setAmount(direction === 'expense' ? -abs : abs);
                }}
              />
            ) : (
              <button
                type="button"
                className={`record-amount record-amount-tap${keypadOpen ? ' editing' : ''}`}
                aria-label={amountCaption}
                onClick={() => setKeypadOpen((o) => !o)}
              >
                {formatAmount(Math.abs(amountLocal), view.currency)}
              </button>
            )}
            {(canSwitchKind || !isTransfer) && (
              <RecordKindSwitch
                value={recordKind}
                onPick={pickKind}
                transferDisabled={!canSwitchKind || liveAccounts.length < 2 || !view.accountId}
              />
            )}
          </div>

          {isTransfer ? (
            <section className="record-card">
              <div className="record-card-title">{t('transfer.accounts')}</div>
              <button type="button" className="record-row" onClick={() => setSheet('from')}>
                <span className="record-row-label">{t('transfer.from')}</span>
                <span className="record-row-value">
                  {accountName(view.accountId)} · {view.currency}
                </span>
              </button>
              <button
                type="button"
                className="record-row record-row-action"
                onClick={() => commit({ accountId: view.toAccountId, toAccountId: view.accountId })}
              >
                <span className="record-row-label">⇅ {t('transfer.swap')}</span>
              </button>
              <button type="button" className="record-row" onClick={() => setSheet('to')}>
                <span className="record-row-label">{t('transfer.to')}</span>
                <span className="record-row-value">{accountName(view.toAccountId)}</span>
              </button>
            </section>
          ) : (
            <section className="record-card">
              <div className="record-card-title">{t('record.payment')}</div>
              <button type="button" className="record-row" onClick={() => setSheet('account')}>
                <span className="record-row-label">{t('record.account')}</span>
                <span className="record-row-value">{accountName(view.accountId)}</span>
              </button>
              <button type="button" className="record-row" onClick={() => setSheet('currency')}>
                <span className="record-row-label">{t('record.currency')}</span>
                <span className="record-row-value">{view.currency}</span>
              </button>
            </section>
          )}

          <section className="record-card">
            <div className="record-card-title">{t('record.details')}</div>
            <label className="record-row">
              <span className="record-row-label">{t('common.name')}</span>
              <input
                className="record-row-input"
                placeholder={t('schedule.namePlaceholder')}
                value={nameStr}
                onChange={(e) => {
                  setNameStr(e.target.value);
                  if (!isNew && e.target.value.trim()) commit({ name: e.target.value.trim() });
                }}
              />
            </label>
            {!isTransfer && (
              <button type="button" className="record-row" onClick={() => setSheet('category')}>
                <span className="record-row-label">{t('record.category')}</span>
                <span className={`record-row-value${category ? '' : ' muted'}`}>
                  {category ? categoryLabel(category) : t('category.uncategorized')}
                </span>
              </button>
            )}
            <label className="record-row">
              <span className="record-row-label">{t('schedule.noteEach')}</span>
              <input
                className="record-row-input"
                placeholder={nameStr || t('schedule.noteDefault')}
                value={noteStr}
                onChange={(e) => {
                  setNoteStr(e.target.value);
                  commit({ note: e.target.value.trim() || null });
                }}
              />
            </label>
            {!isTransfer && (
              <button type="button" className="record-row" onClick={() => setSheet('location')}>
                <span className="record-row-label">{t('transaction.location')}</span>
                <span className={`record-row-value${merchantStr ? '' : ' muted'}`}>{merchantStr || t('transaction.optional')}</span>
              </button>
            )}
            {!isTransfer && store.profiles.length > 1 && (
              <div className="record-row record-row-stacked">
                <span className="record-row-label">{t('transaction.paidBy')}</span>
                <div className="chip-row">
                  {store.profiles.map((p) => (
                    <button
                      key={p.id}
                      className={`chip ${view.paidByUserId === p.id ? 'picked' : ''}`}
                      onClick={() => commit({ paidByUserId: p.id })}
                    >
                      {p.displayName}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="record-card">
            <div className="record-card-title">{t('schedule.repeats')}</div>
            {!isTransfer && (
              <div className="record-row record-row-stacked">
                <div className="chip-row">
                  <button className={`chip ${view.kind === 'recurring' ? 'picked' : ''}`} onClick={() => setKind('recurring')}>
                    {t('schedule.recurring')}
                  </button>
                  <button className={`chip ${view.kind === 'installment' ? 'picked' : ''}`} onClick={() => setKind('installment')}>
                    {t('schedule.installments')}
                  </button>
                </div>
              </div>
            )}
            {view.kind === 'installment' && (
              <>
                <label className="record-row">
                  <span className="record-row-label">{t('schedule.installments')}</span>
                  <input
                    className="record-row-input"
                    inputMode="numeric"
                    placeholder="10"
                    value={countStr}
                    onChange={(e) => {
                      setCountStr(e.target.value);
                      commit({ occurrenceCount: parsePositiveInt(e.target.value) });
                    }}
                  />
                </label>
                <label className="record-row">
                  <span className="record-row-label">{t('schedule.firstHereIs')}</span>
                  <input
                    className="record-row-input"
                    inputMode="numeric"
                    value={startIndexStr}
                    onChange={(e) => {
                      setStartIndexStr(e.target.value);
                      commit({ startIndex: parsePositiveInt(e.target.value) ?? 1 });
                    }}
                  />
                </label>
                {perInstallment !== null && firstInstallment !== null && (
                  <p className="field-hint record-card-hint">
                    {view.occurrenceCount} × {formatAmount(perInstallment, view.currency)}
                    {firstInstallment !== perInstallment && t('schedule.firstOne', { amount: formatAmount(firstInstallment, view.currency) })}
                    {view.startIndex > 1 && t('schedule.startingAt', { index: view.startIndex, total: view.occurrenceCount })}
                  </p>
                )}
              </>
            )}
            <div className="record-row record-row-stacked">
              <div className="chip-row">
                {FREQS.map((f) => (
                  <button key={f.value} className={`chip ${view.freq === f.value ? 'picked' : ''}`} onClick={() => commit({ freq: f.value })}>
                    {t(f.labelKey)}
                  </button>
                ))}
              </div>
            </div>
            <label className="record-row">
              <span className="record-row-label">{t('schedule.every')}</span>
              <input
                className="record-row-input"
                inputMode="numeric"
                value={intervalStr}
                onChange={(e) => {
                  setIntervalStr(e.target.value);
                  const n = parsePositiveInt(e.target.value);
                  if (n) commit({ intervalCount: n });
                }}
              />
            </label>
            <label className="record-row">
              <span className="record-row-label">
                {stagesTiming && Object.keys(timingDraft).length > 0 ? t('schedule.newTimingStarts') : t('schedule.firstPayment')}
              </span>
              <input
                className="record-row-input"
                type="date"
                value={view.anchorDate}
                onChange={(e) => {
                  // A native date input reports '' while partially edited
                  // — never write that (see the upload handler's own
                  // occurred_at validator for what a bad date costs).
                  if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) commit({ anchorDate: e.target.value });
                }}
              />
            </label>
            <p className="field-hint record-card-hint">{describeCadence(view)}</p>

            {stagesTiming && Object.keys(timingDraft).length > 0 && (
              <div className="merge-conflict record-card-box">
                <p className="merge-conflict-title">{t('schedule.changeTimingFrom', { date: formatOccurrenceDate(view.anchorDate, today) })}</p>
                <p className="merge-conflict-detail">
                  {t('schedule.changeTimingDetail', { cadence: describeCadence(view).toLowerCase() })}
                </p>
                <div className="chip-row">
                  <button className="save-btn" onClick={() => void applyTiming()}>{t('schedule.apply')}</button>
                  <button
                    className="chip ghost"
                    onClick={() => {
                      setTimingDraft({});
                      setIntervalStr(String(base.intervalCount));
                      setError(null);
                    }}
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            )}

            {view.kind === 'recurring' && (
              <div className="record-row record-row-stacked">
                <span className="record-row-label">{t('schedule.ends')}</span>
                <div className="chip-row">
                  <button className={`chip ${endMode === 'never' ? 'picked' : ''}`} onClick={() => setEnd('never')}>{t('schedule.never')}</button>
                  <button className={`chip ${endMode === 'date' ? 'picked' : ''}`} onClick={() => setEnd('date')}>{t('schedule.onDate')}</button>
                  <button className={`chip ${endMode === 'count' ? 'picked' : ''}`} onClick={() => setEnd('count')}>{t('schedule.afterN')}</button>
                </div>
                {endMode === 'date' && (
                  <input
                    className="text-input"
                    type="date"
                    value={view.endDate ?? ''}
                    onChange={(e) => {
                      if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) commit({ endDate: e.target.value });
                    }}
                  />
                )}
                {endMode === 'count' && (
                  <input
                    className="text-input"
                    inputMode="numeric"
                    placeholder="12"
                    value={countStr}
                    onChange={(e) => {
                      setCountStr(e.target.value);
                      commit({ occurrenceCount: parsePositiveInt(e.target.value) });
                    }}
                  />
                )}
              </div>
            )}
          </section>

          <section className="record-card">
            <div className="record-card-title">{t('schedule.amount')}</div>
            <div className="record-row record-row-stacked">
              <div className="chip-row">
                <button
                  className={`chip ${view.amountMode === 'fixed' ? 'picked' : ''}`}
                  onClick={() => commit({ amountMode: 'fixed' })}
                >
                  {t('schedule.sameEveryTime')}
                </button>
                <button
                  className={`chip ${view.amountMode === 'estimated' ? 'picked' : ''}`}
                  onClick={() => commit({ amountMode: 'estimated', autoPost: false })}
                >
                  {t('schedule.varies')}
                </button>
              </div>
              {view.amountMode === 'estimated' && <p className="field-hint">{t('schedule.variesHint')}</p>}
            </div>
            {view.amountMode === 'fixed' && (
              <label className="record-row schedule-autolog">
                <span className="record-row-label">{t('schedule.autoLog')}</span>
                <input type="checkbox" checked={view.autoPost} onChange={(e) => commit({ autoPost: e.target.checked })} />
              </label>
            )}
            {view.amountMode === 'fixed' && view.autoPost && isNew && view.anchorDate < today && (
              <p className="field-hint record-card-hint">
                {t('schedule.backfillHint', { date: formatOccurrenceDate(view.anchorDate, today) })}
              </p>
            )}
          </section>

          {error && <p className="field-hint schedule-overdue">{error}</p>}

          {isNew ? (
            <div className="form-actions">
              <button className="save-btn" onClick={saveNew}>{t('schedule.save')}</button>
            </div>
          ) : (
            <div className="form-actions schedule-actions">
              {!rule.archived && (
                <button className="text-link" onClick={() => commit({ paused: !rule.paused })}>
                  {rule.paused ? t('schedule.resume') : t('schedule.pause')}
                </button>
              )}
              <button className="text-link" onClick={() => commit({ archived: !rule.archived })}>
                {rule.archived ? t('schedule.restore') : t('schedule.stop')}
              </button>
              <button className="text-link delete-link" onClick={() => setConfirmingDelete(true)}>
                {t('schedule.delete')}
              </button>
            </div>
          )}

          {rule && confirmingDelete && (
            <div className="merge-conflict">
              <p className="merge-conflict-title">
                {liveCount === 0
                  ? t('schedule.confirmDelete', { name: rule.name })
                  : t('schedule.confirmDeleteWithPayments', { name: rule.name, count: liveCount })}
              </p>
              <p className="merge-conflict-detail">
                {liveCount === 0
                  ? t('schedule.nothingLogged')
                  : t('schedule.willBeRemoved', { totals: liveTotals })}
                {' '}{t('schedule.useStopInstead')}
              </p>
              <div className="chip-row">
                <button className="save-btn schedule-delete-btn" onClick={() => void confirmDelete()}>
                  {t('schedule.deleteBtn')}
                </button>
                <button className="chip ghost" onClick={() => setConfirmingDelete(false)}>
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          )}

          {keypadOpen && !wide && (
            <div className="record-keypad-dock">
              <AmountKeypad
                amountCents={Math.abs(amountLocal)}
                currency={view.currency}
                direction={direction}
                onDigit={(d) => {
                  const abs = appendDigit(amountLocal, d, view.currency);
                  setAmount(direction === 'expense' ? -abs : abs);
                }}
                onBackspace={() => {
                  const cents = dropDigit(amountLocal, view.currency);
                  setAmount(direction === 'expense' ? -cents : cents);
                }}
                onToggleDirection={() => !isTransfer && setAmount(-amountLocal)}
                hidePreview
                closeLabel={t('record.next')}
                onClose={() => setKeypadOpen(false)}
              />
            </div>
          )}

          {(sheet === 'account' || sheet === 'from') && (
            <BottomSheet title={sheet === 'from' ? t('transfer.from') : t('record.account')} onClose={() => setSheet(null)}>
              <AccountCurrencyPicker
                accountId={view.accountId}
                currency={view.currency}
                listOnly="account"
                onChange={(accountId, currency) => {
                  if (isTransfer) pickSide('from', accountId, currency);
                  else commit(isNew ? { accountId, currency, paidByUserId: store.defaultPayerFor(accountId) } : { accountId, currency });
                  setSheet(null);
                }}
              />
              {sheet === 'from' && (
                <>
                  <div className="field-label sheet-sublabel">{t('record.currency')}</div>
                  <AccountCurrencyPicker
                    accountId={view.accountId}
                    currency={view.currency}
                    listOnly="currency"
                    onChange={(_accountId, currency) => {
                      commit({ currency });
                      setAmountText(amountToText(Math.abs(amountLocal), currency));
                      setSheet(null);
                    }}
                  />
                </>
              )}
            </BottomSheet>
          )}
          {sheet === 'currency' && (
            <BottomSheet title={t('record.currency')} onClose={() => setSheet(null)}>
              <AccountCurrencyPicker
                accountId={view.accountId}
                currency={view.currency}
                listOnly="currency"
                onChange={(_accountId, currency) => {
                  commit({ currency });
                  setAmountText(amountToText(Math.abs(amountLocal), currency));
                  setSheet(null);
                }}
              />
            </BottomSheet>
          )}
          {sheet === 'to' && (
            <BottomSheet title={t('transfer.to')} onClose={() => setSheet(null)}>
              <AccountCurrencyPicker
                accountId={view.toAccountId ?? null}
                currency={view.currency}
                listOnly="account"
                onChange={(accountId, currency) => {
                  pickSide('to', accountId, currency);
                  setSheet(null);
                }}
              />
            </BottomSheet>
          )}
          {sheet === 'category' && (
            <BottomSheet title={t('record.category')} onClose={() => setSheet(null)}>
              <CategoryPicker
                selectedId={view.categoryId}
                onPick={(categoryId) => {
                  commit({ categoryId });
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
        </div>

        {coming.length > 0 && (
          <section>
            <div className="section-label">{t('schedule.comingUp')}</div>
            <div className="day-card">
              {coming.map((o) => (
                <OccurrenceRow key={o.date} rule={rule!} occ={o} today={today} />
              ))}
            </div>
          </section>
        )}

        {transferHistory.length > 0 && (
          <section>
            <div className="section-label">{t('schedule.logged')}</div>
            <div className="day-card">
              {transferHistory.map((tr) =>
                tr.deletedAt ? (
                  <div className="tx-row" key={tr.id}>
                    <div className="tx-main">
                      <span className="tx-note">{tr.note}</span>
                      <span className="tx-meta">{formatOccurrenceDate(tr.occurrenceDate ?? '', today)} · {t('schedule.skipped')}</span>
                    </div>
                    <button className="chip ghost" onClick={() => store.updateTransfer(tr.id, { deletedAt: null })}>
                      {t('schedule.markPaid')}
                    </button>
                  </div>
                ) : (
                  <Link key={tr.id} to={`/transactions/transfers/${tr.id}`} className="tx-row tx-row-tappable">
                    <div className="tx-main">
                      <span className="tx-note">{tr.note}</span>
                      <span className="tx-meta">{formatOccurrenceDate(tr.occurrenceDate ?? '', today)}</span>
                    </div>
                    <span className="tx-amt xfer">{formatAmount(tr.fromAmountCents, tr.fromCurrency)}</span>
                  </Link>
                ),
              )}
            </div>
          </section>
        )}

        {history.length > 0 && (
          <section>
            <div className="section-label">{t('schedule.logged')}</div>
            <div className="day-card">
              {history.map((tx) =>
                tx.deletedAt ? (
                  <div className="tx-row" key={tx.id}>
                    <div className="tx-main">
                      <span className="tx-note">{tx.note}</span>
                      <span className="tx-meta">{formatOccurrenceDate(tx.occurrenceDate ?? '', today)} · {t('schedule.skipped')}</span>
                    </div>
                    {/* A skip is a soft-deleted posted row (D210), so
                        undoing it can only make it paid — it can't go
                        back to "open" without a hard delete. */}
                    <button className="chip ghost" onClick={() => store.updateTransaction(tx.id, { deletedAt: null })}>
                      {t('schedule.markPaid')}
                    </button>
                  </div>
                ) : (
                  <Link key={tx.id} to={`/transactions/${tx.id}`} className="tx-row tx-row-tappable">
                    <div className="tx-main">
                      <span className="tx-note">{tx.note}</span>
                      <span className="tx-meta">{formatOccurrenceDate(tx.occurrenceDate ?? '', today)}</span>
                    </div>
                    <span className={`tx-amt ${tx.amountCents < 0 ? 'out' : 'in'}`}>{formatAmount(tx.amountCents, tx.currency)}</span>
                  </Link>
                ),
              )}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
