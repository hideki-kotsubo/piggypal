import { Fragment, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { categoryLabel } from '../lib/starterLabels';
import { accountLabel, formatAmount, formatTime, groupByDay, transactionTitle } from '../lib/format';
import {
  accountShares,
  filterTransactions,
  hasActiveFilters,
  parseTypes,
  presetRange,
  RECORD_TYPES,
  toggleType,
  type DatePreset,
  type RecordType,
  type TransactionFilters,
} from '../lib/filterTransactions';
import { CategoryPicker } from './CategoryPicker';
import { getLocalUserId } from '../lib/identity';
import { hasHousehold, personLabel, useHouseholdPeers } from '../lib/household';
import { PayerBadge } from './PayerBadge';
import { PrivateMark } from './PrivateMark';
import { RowAmount } from './RowAmount';
import type { Transaction } from '../lib/types';
import { entryTotals, filterTransfers, mergeEntries } from '../lib/transferList';
import { TransferRow } from './TransferRow';

const MERCHANT_CAP = 8;
// Rows rendered at first, and added each time the end comes into view.
// A few years of imported history is thousands of rows; rendering them
// all made opening a transaction and coming Back visibly slow.
const PAGE_SIZE = 150;
// How far each filter combination was scrolled out, so Back (which
// remounts this screen) brings back the same rows instead of page one.
const shownByQuery = new Map<string, number>();
const DATE_PRESETS: { id: DatePreset; labelKey: string }[] = [
  { id: 'week', labelKey: 'filter.thisWeek' },
  { id: 'month', labelKey: 'filter.thisMonth' },
  { id: 'lastMonth', labelKey: 'filter.lastMonth' },
];

type FilterKey = 'type' | 'category' | 'account' | 'merchant' | 'date';

export function TransactionList() {
  const store = useStore();
  const { t } = useTranslation();
  const peers = useHouseholdPeers();
  const showPayerBadge = hasHousehold(peers);
  const [searchParams, setSearchParams] = useSearchParams();
  const [openFilter, setOpenFilter] = useState<FilterKey | null>(null);
  const [merchantExpanded, setMerchantExpanded] = useState(false);
  const [customDateOpen, setCustomDateOpen] = useState(false);

  // The search box keeps its own text. It used to read it back from the
  // URL, but React Router applies URL changes as a transition: while the
  // list re-filtered (slow with years of history), React put the input back
  // to its old value and the next keystroke built on that, dropping
  // letters. The URL still gets every change (Back keeps the search), and
  // the list filters on a deferred copy so typing never waits for it.
  const [searchText, setSearchText] = useState(() => searchParams.get('q') ?? '');
  const deferredSearch = useDeferredValue(searchText);
  const filters: TransactionFilters = useMemo(
    () => ({
      q: deferredSearch,
      types: parseTypes(searchParams.get('type')),
      categoryId: searchParams.get('category'),
      accountId: searchParams.get('account'),
      merchant: searchParams.get('merchant'),
      dateFrom: searchParams.get('from'),
      dateTo: searchParams.get('to'),
    }),
    [searchParams, deferredSearch],
  );

  // docs/18 D85: filter state lives in the URL, not local useState — a
  // filtered result links to /transactions/:id (docs/17), and hitting Back
  // from there unmounts this component entirely, which would silently
  // drop local state on every such round-trip. replace:true keeps every
  // keystroke in the search box from polluting browser history.
  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(searchParams);
    if (value === null || value === '') next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
  }

  function toggleFilter(key: FilterKey) {
    setOpenFilter((open) => (open === key ? null : key));
  }

  const queryKey = searchParams.toString();
  const all = useMemo(
    () => store.transactions.filter((tx) => !tx.deletedAt).sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1)),
    [store.transactions],
  );
  const filtered = useMemo(() => {
    // docs/90 R-D3 — the Type filter needs each category's kind.
    const kinds = new Map(store.categories.map((c) => [c.id, c.kind]));
    return filterTransactions(all, filters, store.transactionSplits, (id) => kinds.get(id));
  }, [all, filters, store.transactionSplits, store.categories]);
  // docs/50 — filtered by account, a split purchase counts (and shows)
  // only that account's share, same as the account's balance and page.
  const accountFilter = filters.accountId;
  const shares = useMemo(
    () => (accountFilter ? accountShares(store.transactionSplits, accountFilter) : null),
    [store.transactionSplits, accountFilter],
  );
  const amountOf = useCallback((tx: Transaction) => shares?.get(tx.id) ?? tx.amountCents, [shares]);
  // docs/82 — transfers join the list. They count in totals only inside
  // one account's list (that account's side), never as spending.
  const accountById = useMemo(() => new Map(store.accounts.map((a) => [a.id, a])), [store.accounts]);
  const filteredTransfers = useMemo(() => {
    const name = (id: string) => {
      const a = accountById.get(id);
      return a ? accountLabel(a) : '';
    };
    return filterTransfers(
      store.transfers.filter((tr) => !tr.deletedAt),
      filters,
      name,
    );
  }, [store.transfers, filters, accountById]);
  const entries = useMemo(() => mergeEntries(filtered, filteredTransfers), [filtered, filteredTransfers]);
  const totals = useMemo(() => entryTotals(entries, amountOf, accountFilter), [entries, amountOf, accountFilter]);
  // Day subtotals come from the whole day, even when the page ends midway
  // through it (docs/35).
  const dayTotals = useMemo(() => {
    const m = new Map<string, ReturnType<typeof entryTotals>>();
    for (const g of groupByDay(entries)) m.set(g.key, entryTotals(g.items, amountOf, accountFilter));
    return m;
  }, [entries, amountOf, accountFilter]);
  const categoryById = useMemo(() => new Map(store.categories.map((c) => [c.id, c])), [store.categories]);
  const splitCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of store.transactionSplits) m.set(s.transactionId, (m.get(s.transactionId) ?? 0) + 1);
    return m;
  }, [store.transactionSplits]);

  const [shown, setShown] = useState(() => shownByQuery.get(queryKey) ?? PAGE_SIZE);
  const [shownFor, setShownFor] = useState(queryKey);
  if (shownFor !== queryKey) {
    // A new search or filter starts again from the top.
    setShownFor(queryKey);
    setShown(shownByQuery.get(queryKey) ?? PAGE_SIZE);
  }
  useEffect(() => {
    shownByQuery.set(queryKey, shown);
  }, [queryKey, shown]);
  const visible = entries.length > shown ? entries.slice(0, shown) : entries;
  const hasMore = visible.length < entries.length;
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShown((n) => n + PAGE_SIZE);
      },
      { rootMargin: '800px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, shown]);
  const filtersActive = hasActiveFilters(filters);

  const rankedMerchants = store.rankedMerchants();
  const merchantChips = merchantExpanded ? rankedMerchants : rankedMerchants.slice(0, MERCHANT_CAP);
  const merchantHiddenCount = rankedMerchants.length - merchantChips.length;

  function pickPreset(preset: DatePreset) {
    const r = presetRange(preset);
    const next = new URLSearchParams(searchParams);
    next.set('from', r.from);
    next.set('to', r.to);
    setSearchParams(next, { replace: true });
    setCustomDateOpen(false);
    setOpenFilter(null);
  }
  function isPresetActive(preset: DatePreset): boolean {
    const r = presetRange(preset);
    return filters.dateFrom === r.from && filters.dateTo === r.to;
  }
  function clearDateRange() {
    const next = new URLSearchParams(searchParams);
    next.delete('from');
    next.delete('to');
    setSearchParams(next, { replace: true });
    setCustomDateOpen(false);
    setOpenFilter(null);
  }
  const matchesPreset = DATE_PRESETS.some((p) => isPresetActive(p.id));
  const activePreset = DATE_PRESETS.find((p) => isPresetActive(p.id));
  const showCustomInputs = customDateOpen || (Boolean(filters.dateFrom || filters.dateTo) && !matchesPreset);

  // Type filter: several can be on at once, so picking one keeps the
  // panel open. Expense/Income/Transfer use the same words as the record
  // switch (docs/82 RecordKindSwitch).
  const typeLabel = (type: RecordType) => t(`recordKind.${type}`);
  function pickType(type: RecordType | null) {
    setParam('type', type === null ? null : toggleType(filters.types, type).join(','));
  }
  const typeTriggerLabel = filters.types.length > 0 ? filters.types.map(typeLabel).join(' + ') : t('filter.type');

  const selectedCategory = filters.categoryId ? store.categories.find((c) => c.id === filters.categoryId) : undefined;
  const selectedAccount = filters.accountId ? store.accounts.find((a) => a.id === filters.accountId) : undefined;
  const dateTriggerLabel = activePreset
    ? t(activePreset.labelKey)
    : filters.dateFrom || filters.dateTo
      ? t('filter.custom')
      : t('filter.dateRange');

  return (
    <main className="home">
      <div className="app-bar">
        <Link to="/" className="back-link">← {t('common.back')}</Link>
        <span className="wordmark">{t('transactions.title')}</span>
        <div className="app-bar-actions">
          {all.length >= 2 && (
            <Link to="/transactions/duplicates" className="icon-btn" aria-label={t('transactions.findDuplicates')} data-testid="find-duplicates-btn">
              ⇄
            </Link>
          )}
        </div>
      </div>

      <div className="tx-filters">
        <div className="search-input-row">
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <circle cx="5.5" cy="5.5" r="4.5" stroke="currentColor" strokeWidth="1.3" />
            <path d="M9 9L12 12" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
          <input
            placeholder={t('transactions.searchPlaceholder')}
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              setParam('q', e.target.value);
            }}
          />
        </div>

        {/* docs/18: collapsed trigger chips, same convention as
            AccountCurrencyPicker's account/currency pills — tap to reveal
            one filter's options at a time, picking a value both sets it
            and closes the panel. The trigger itself shows the picked
            value and turns accent-colored when active, rather than also
            duplicating it as a separate removable pill underneath — the
            same value showing twice read as redundant. Clearing a filter
            happens by reopening its panel and tapping "All
            categories"/"Any location"/etc, already the first option there. */}
        <div className="pill-row filter-trigger-row">
          <button className={`pill-tap ${filters.types.length > 0 ? 'active' : ''}`} onClick={() => toggleFilter('type')}>
            {typeTriggerLabel} ▾
          </button>
          <button className={`pill-tap ${selectedCategory ? 'active' : ''}`} onClick={() => toggleFilter('category')}>
            {selectedCategory ? categoryLabel(selectedCategory) : t('filter.category')} ▾
          </button>
          <button className={`pill-tap ${selectedAccount ? 'active' : ''}`} onClick={() => toggleFilter('account')}>
            {selectedAccount ? accountLabel(selectedAccount) : t('filter.account')} ▾
          </button>
          {rankedMerchants.length > 0 && (
            <button className={`pill-tap ${filters.merchant ? 'active' : ''}`} onClick={() => toggleFilter('merchant')}>
              {filters.merchant ?? t('filter.location')} ▾
            </button>
          )}
          <button className={`pill-tap ${filters.dateFrom || filters.dateTo ? 'active' : ''}`} onClick={() => toggleFilter('date')}>
            {dateTriggerLabel} ▾
          </button>
        </div>

        {openFilter === 'type' && (
          <div className="chip-row" role="group" aria-label={t('filter.type')}>
            <button className={`chip ${filters.types.length === 0 ? 'picked' : ''}`} onClick={() => { pickType(null); setOpenFilter(null); }}>
              {t('filter.allTypes')}
            </button>
            {RECORD_TYPES.map((type) => (
              <button
                key={type}
                className={`chip ${filters.types.includes(type) ? 'picked' : ''}`}
                aria-pressed={filters.types.includes(type)}
                onClick={() => pickType(type)}
              >
                {typeLabel(type)}
              </button>
            ))}
          </div>
        )}

        {openFilter === 'category' && (
          <div className="chip-row">
            <button className={`chip ${!filters.categoryId ? 'picked' : ''}`} onClick={() => { setParam('category', null); setOpenFilter(null); }}>
              {t('filter.allCategories')}
            </button>
          </div>
        )}
        {openFilter === 'category' && (
          <CategoryPicker selectedId={filters.categoryId} onPick={(id) => { setParam('category', id); setOpenFilter(null); }} />
        )}

        {openFilter === 'account' && (
          <div className="chip-row">
            <button className={`chip ${!filters.accountId ? 'picked' : ''}`} onClick={() => { setParam('account', null); setOpenFilter(null); }}>
              {t('filter.allAccounts')}
            </button>
            {store.rankedAccounts().map((a) => (
              <button
                key={a.id}
                className={`chip ${a.id === filters.accountId ? 'picked' : ''}`}
                onClick={() => { setParam('account', a.id); setOpenFilter(null); }}
              >
                {accountLabel(a)}
              </button>
            ))}
          </div>
        )}

        {openFilter === 'merchant' && (
          <div className="chip-row">
            <button className={`chip ${!filters.merchant ? 'picked' : ''}`} onClick={() => { setParam('merchant', null); setOpenFilter(null); }}>
              {t('filter.anyLocation')}
            </button>
            {merchantChips.map((m) => (
              <button
                key={m}
                className={`chip ${m === filters.merchant ? 'picked' : ''}`}
                onClick={() => { setParam('merchant', m); setOpenFilter(null); }}
              >
                {m}
              </button>
            ))}
            {merchantHiddenCount > 0 && (
              <button className="chip ghost" onClick={() => setMerchantExpanded(true)}>
                {t('picker.more', { count: merchantHiddenCount })}
              </button>
            )}
          </div>
        )}

        {openFilter === 'date' && (
          <>
            <div className="chip-row">
              <button className={`chip ${!filters.dateFrom && !filters.dateTo ? 'picked' : ''}`} onClick={clearDateRange}>
                {t('filter.allDates')}
              </button>
              {DATE_PRESETS.map((p) => (
                <button key={p.id} className={`chip ${isPresetActive(p.id) ? 'picked' : ''}`} onClick={() => pickPreset(p.id)}>
                  {t(p.labelKey)}
                </button>
              ))}
              <button className={`chip ${showCustomInputs ? 'picked' : ''}`} onClick={() => setCustomDateOpen((o) => !o)}>
                {t('filter.custom')}
              </button>
            </div>
            {showCustomInputs && (
              <div className="field-pair">
                <label className="field-label">
                  {t('filter.from')}
                  <input
                    className="text-input"
                    type="date"
                    value={filters.dateFrom ?? ''}
                    onChange={(e) => setParam('from', e.target.value)}
                  />
                </label>
                <label className="field-label">
                  {t('filter.to')}
                  <input
                    className="text-input"
                    type="date"
                    value={filters.dateTo ?? ''}
                    onChange={(e) => setParam('to', e.target.value)}
                  />
                </label>
              </div>
            )}
          </>
        )}
      </div>

      {entries.length > 0 && (
        <div className="totals-row">
          <span>{t('transactions.count', { count: entries.length })}</span>
          {totals.map((tx) => (
            <b key={tx.currency}>{formatAmount(tx.cents, tx.currency)}</b>
          ))}
        </div>
      )}

      {entries.length === 0 ? (
        <p className="empty-note">{filtersActive ? t('transactions.noMatches') : t('transactions.empty')}</p>
      ) : (
        <div className="recent" style={{ marginTop: '0.5rem' }}>
          {groupByDay(visible).map((group) => (
            <Fragment key={group.key}>
              <div className="day-label">
                <span>{group.label}</span>
                <span className="day-subtotal">
                  {(dayTotals.get(group.key) ?? []).map((tx, i) => (
                    <span key={tx.currency}>{i > 0 && ' · '}{formatAmount(tx.cents, tx.currency)}</span>
                  ))}
                </span>
              </div>
              <div className="day-card">
                {group.items.map((entry) => {
                  if (entry.kind === 'transfer') {
                    return (
                      <TransferRow
                        key={entry.id}
                        transfer={entry.transfer}
                        accountId={accountFilter}
                        showTime
                        search={searchParams.size ? `?${searchParams}` : ''}
                      />
                    );
                  }
                  const tx = entry.tx;
                  const category = tx.categoryId ? categoryById.get(tx.categoryId) : undefined;
                  const account = tx.accountId ? accountById.get(tx.accountId) : undefined;
                  // docs/50 — a split transaction has no single account;
                  // show how many legs it's split across instead of the
                  // misleading '—' fallback (it has 2+ accounts, not zero).
                  const share = shares?.get(tx.id);
                  const accountSegment =
                    share !== undefined
                      ? t('accounts.splitLeg', { total: formatAmount(tx.amountCents, tx.currency) })
                      : tx.accountId === null
                      ? t('transaction.splitCount', { count: splitCounts.get(tx.id) ?? 0 })
                      : account
                        ? accountLabel(account)
                        : '—';
                  return (
                    <NavLink key={tx.id} to={{ pathname: `/transactions/${tx.id}`, search: searchParams.size ? `?${searchParams}` : '' }} className="tx-row tx-row-tappable">
                      <div className="tx-left">
                        {showPayerBadge && (
                          <PayerBadge label={personLabel(tx.paidByUserId, peers, store.profiles)} mine={tx.paidByUserId === getLocalUserId()} />
                        )}
                        <div className="tx-main">
                          <span className="tx-note">
                            {tx.privateToProfileId && <PrivateMark />}
                            {transactionTitle(tx, category)}
                          </span>
                          {/* day-label above already carries the date — just time here, still genuinely new info */}
                          <span className="tx-meta">
                            {category ? categoryLabel(category) : t('category.uncategorized')} · {formatTime(tx.occurredAt)} · {accountSegment}
                          </span>
                        </div>
                      </div>
                      <RowAmount tx={tx} cents={amountOf(tx)} />
                    </NavLink>
                  );
                })}
              </div>
            </Fragment>
          ))}
          {hasMore && <div ref={sentinel} className="list-sentinel" aria-hidden="true" style={{ height: 1 }} />}
        </div>
      )}
    </main>
  );
}
