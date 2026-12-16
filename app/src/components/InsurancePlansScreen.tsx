import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { formatAmount, nowUtc, transactionTitle } from '../lib/format';
import { todayLocal } from '../lib/schedules';
import { ADJUSTMENT_CATEGORY_ID } from '../lib/balanceAdjustment';
import { PLAN_TYPES, daysWaiting, defaultCategoryIds, kindForPlanType, pendingClaims } from '../lib/insurance';
import { categoryLabel } from '../lib/starterLabels';
import type { CoverageSource, Dependent, DependentKind, PlanType } from '../lib/types';
import { BottomSheet } from './BottomSheet';

// docs/86 INS-D12 — Settings → Insurance: the plans you use, each with a
// type (INS-D22) and the categories it covers (INS-D23). A plan is
// archived, never deleted, so past records keep their coverage. What a
// plan covered is recorded on each expense (the record screen's Insurance
// card), not here.
export function InsurancePlansScreen() {
  const store = useStore();
  const { t } = useTranslation();
  // A plan's sheet, by id (null = new); `employer` picks which kind a new
  // one is (docs/91 E-D6: employers have their own card and form).
  const [sheet, setSheet] = useState<{ id: string | null; employer?: boolean } | null>(null);
  // INS-D26 — children and pets: the add/edit sheet, by id (null = new).
  const [depSheet, setDepSheet] = useState<{ id: string | null } | null>(null);
  const dependents = store.dependents.filter((d) => !d.deletedAt);
  const activeDeps = dependents.filter((d) => !d.archived);
  const archivedDeps = dependents.filter((d) => d.archived);
  const editingDep = depSheet?.id ? dependents.find((d) => d.id === depSheet.id) ?? null : null;
  const plans = store.coverageSources.filter((p) => !p.deletedAt);
  const active = plans.filter((p) => !p.archived);
  const activeInsurance = active.filter((p) => p.planType !== 'employer');
  const activeEmployers = active.filter((p) => p.planType === 'employer');
  const archived = plans.filter((p) => p.archived);
  const people = store.profiles.filter((p) => !p.deletedAt);
  const personName = (id: string | null) => people.find((p) => p.id === id)?.displayName ?? null;
  const editing = sheet?.id ? plans.find((p) => p.id === sheet.id) ?? null : null;
  // docs/86 INS-D7 — claims still waiting, oldest first; totals per currency.
  const pending = pendingClaims(store.transactionCoverages, store.transactions);
  const today = todayLocal();
  const pendingTotals = new Map<string, number>();
  for (const p of pending) pendingTotals.set(p.expense.currency, (pendingTotals.get(p.expense.currency) ?? 0) + p.coverage.amountCents);
  // Two tabs, kept in the URL so Back returns to the same one. Without a
  // choice: Pending while something waits, else Plans.
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'plans' || params.get('tab') === 'pending' ? params.get('tab') : pending.length > 0 ? 'pending' : 'plans';

  return (
    <main className="home">
      <div className="app-bar">
        <Link to="/settings" className="back-link">← {t('common.back')}</Link>
        <span className="wordmark">{t('insurance.title')}</span>
        <span style={{ width: '3rem' }} />
      </div>

      <div className="transaction-screen-content">
        <div className="record-form">
          <div className="segmented insurance-tabs" role="tablist">
            {(['pending', 'plans'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                className={tab === k ? 'on' : ''}
                onClick={() => setParams({ tab: k }, { replace: true })}
              >
                {k === 'pending'
                  ? pending.length > 0
                    ? `${t('insurance.tabPending')} (${pending.length})`
                    : t('insurance.tabPending')
                  : t('insurance.tabSetup')}
              </button>
            ))}
          </div>
          {tab === 'pending' && pending.length === 0 && <p className="field-hint">{t('insurance.noPending')}</p>}
          {tab === 'pending' && pending.length > 0 && (
            <section className="record-card">
              <div className="record-card-title">{t('insurance.pendingTitle')}</div>
              {pending.map(({ coverage, expense, since }) => {
                const days = daysWaiting(since, today);
                return (
                  <Link key={coverage.id} to={`/transactions/${expense.id}?claim=${coverage.id}`} className="record-row pending-claim-row">
                    <span className="record-row-label">
                      <span className="pending-claim-title">{transactionTitle(expense, store.categories.find((c) => c.id === expense.categoryId))}</span>
                      <span className="pending-claim-meta">
                        {[plans.find((p) => p.id === coverage.sourceId)?.name, days === 0 ? t('insurance.waitingToday') : t('insurance.waitingDays', { count: days })]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <span className="record-row-value">{formatAmount(coverage.amountCents, expense.currency)} ›</span>
                  </Link>
                );
              })}
              <p className="field-hint record-card-hint">
                {t('insurance.pendingTotal', {
                  amount: [...pendingTotals].map(([cur, cents]) => formatAmount(cents, cur)).join(' + '),
                })}
              </p>
            </section>
          )}
          {tab === 'plans' && (
          <>
          <section className="record-card">
            <div className="record-card-title">{t('insurance.insurancePlans')}</div>
            {activeInsurance.length === 0 && <p className="field-hint record-card-hint">{t('insurance.noPlans')}</p>}
            {activeInsurance.map((p) => (
              <button key={p.id} type="button" className="record-row" onClick={() => setSheet({ id: p.id })}>
                <span className="record-row-label insurance-plan-name">{p.name}</span>
                <span className="record-row-value muted">
                  {[t(`insurance.types.${p.planType}`), personName(p.holderProfileId)].filter(Boolean).join(' · ')}
                </span>
              </button>
            ))}
            <button type="button" className="record-row record-row-action" onClick={() => setSheet({ id: null })}>
              <span className="record-row-label">+ {t('insurance.addPlan')}</span>
            </button>
          </section>

          {/* docs/91 E-D6 — employers aren't insurance: their own card. */}
          <section className="record-card">
            <div className="record-card-title">{t('insurance.employers')}</div>
            {activeEmployers.length === 0 && <p className="field-hint record-card-hint">{t('insurance.noEmployers')}</p>}
            {activeEmployers.map((p) => (
              <button key={p.id} type="button" className="record-row" onClick={() => setSheet({ id: p.id })}>
                <span className="record-row-label insurance-plan-name">{p.name}</span>
                <span className="record-row-value muted">{personName(p.holderProfileId) ?? ''}</span>
              </button>
            ))}
            <button type="button" className="record-row record-row-action" onClick={() => setSheet({ id: null, employer: true })}>
              <span className="record-row-label">+ {t('insurance.addEmployer')}</span>
            </button>
          </section>

          {/* INS-D26 — patients who never pay: children and pets. */}
          <section className="record-card">
            <div className="record-card-title">{t('dependents.title')}</div>
            {activeDeps.map((d) => (
              <button key={d.id} type="button" className="record-row" onClick={() => setDepSheet({ id: d.id })}>
                <span className="record-row-label insurance-plan-name">{d.name}</span>
                <span className="record-row-value muted">{t(`dependents.kinds.${d.kind}`)}</span>
              </button>
            ))}
            <button type="button" className="record-row record-row-action" onClick={() => setDepSheet({ id: null })}>
              <span className="record-row-label">+ {t('dependents.add')}</span>
            </button>
            <p className="field-hint record-card-hint">{t('dependents.hint')}</p>
          </section>

          {(archived.length > 0 || archivedDeps.length > 0) && (
            <section className="record-card">
              <div className="record-card-title">{t('insurance.archived')}</div>
              {archived.map((p) => (
                <div key={p.id} className="record-row">
                  <span className="record-row-label">{p.name}</span>
                  <button type="button" className="text-link" onClick={() => store.updateCoverageSource(p.id, { archived: false })}>
                    {t('insurance.restore')}
                  </button>
                </div>
              ))}
              {archivedDeps.map((d) => (
                <div key={d.id} className="record-row">
                  <span className="record-row-label">{d.name}</span>
                  <button type="button" className="text-link" onClick={() => store.updateDependent(d.id, { archived: false })}>
                    {t('insurance.restore')}
                  </button>
                </div>
              ))}
            </section>
          )}

          <p className="field-hint">{t('insurance.plansHint')}</p>
          </>
          )}
        </div>
      </div>

      {depSheet && (
        <BottomSheet title={editingDep ? editingDep.name : t('dependents.add')} onClose={() => setDepSheet(null)}>
          <DependentForm key={depSheet.id ?? 'new'} dependent={editingDep} onDone={() => setDepSheet(null)} />
        </BottomSheet>
      )}
      {sheet && (
        <BottomSheet
          title={editing ? editing.name || t('insurance.plan') : sheet.employer ? t('insurance.addEmployer') : t('insurance.addPlan')}
          onClose={() => setSheet(null)}
        >
          <PlanForm key={sheet.id ?? 'new'} plan={editing} newEmployer={!!sheet.employer} onDone={() => setSheet(null)} />
        </BottomSheet>
      )}
    </main>
  );
}

// INS-D26 — a child or pet: a name and a kind. Saved edits apply as you
// type, like plans; archiving hides it from new expenses but keeps it on
// the ones it's already the patient of.
function DependentForm({ dependent, onDone }: { dependent: Dependent | null; onDone: () => void }) {
  const store = useStore();
  const { t } = useTranslation();
  const isNew = dependent === null;
  const [name, setName] = useState(dependent?.name ?? '');
  const [kind, setKind] = useState<DependentKind>(dependent?.kind ?? 'child');

  function save() {
    const trimmed = name.trim();
    if (!trimmed) return;
    store.addDependent({ id: crypto.randomUUID(), name: trimmed, kind, archived: false, deletedAt: null, updatedAt: nowUtc() });
    onDone();
  }

  return (
    <div className="account-form">
      <label className="field-label">
        {t('common.name')}
        <input
          className="text-input"
          autoFocus={isNew}
          placeholder={t('dependents.namePlaceholder')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!isNew && e.target.value.trim()) store.updateDependent(dependent.id, { name: e.target.value.trim() });
          }}
          onKeyDown={(e) => {
            if (isNew && e.key === 'Enter') save();
          }}
        />
      </label>
      <div className="segmented" role="radiogroup" aria-label={t('dependents.kind')}>
        {(['child', 'pet'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            className={kind === k ? 'on' : ''}
            onClick={() => {
              setKind(k);
              if (!isNew) store.updateDependent(dependent.id, { kind: k });
            }}
          >
            {t(`dependents.kinds.${k}`)}
          </button>
        ))}
      </div>
      <p className="field-hint">{kind === 'pet' ? t('dependents.petHint') : t('dependents.childHint')}</p>
      {isNew ? (
        <button type="button" className="save-btn" disabled={!name.trim()} onClick={save}>
          {t('common.add')}
        </button>
      ) : (
        <button
          type="button"
          className="text-link delete-link"
          onClick={() => {
            store.updateDependent(dependent.id, { archived: true });
            onDone();
          }}
        >
          {t('dependents.archive')}
        </button>
      )}
    </div>
  );
}

function PlanForm({ plan, newEmployer, onDone }: { plan: CoverageSource | null; newEmployer: boolean; onDone: () => void }) {
  const store = useStore();
  const { t } = useTranslation();
  const isNew = plan === null;
  const [name, setName] = useState(plan?.name ?? '');
  const [holder, setHolder] = useState<string | null>(plan?.holderProfileId ?? null);
  const [planType, setPlanType] = useState<PlanType>(plan?.planType ?? (newEmployer ? 'employer' : 'health'));
  const [categoryIds, setCategoryIds] = useState<string[]>(
    plan?.categoryIds ?? defaultCategoryIds(newEmployer ? 'employer' : 'health', store.categories),
  );
  // docs/91 E-D6 — an employer's form has no Type row, and an insurance
  // plan can't become an employer.
  const employer = planType === 'employer';
  // A new plan's categories follow its type until the person picks some.
  const [touched, setTouched] = useState(!isNew);
  const people = store.profiles.filter((p) => !p.deletedAt);

  function pickType(next: PlanType) {
    setPlanType(next);
    if (!isNew) store.updateCoverageSource(plan.id, { planType: next, kind: kindForPlanType(next) });
    else if (!touched) setCategoryIds(defaultCategoryIds(next, store.categories));
  }

  function setCovered(next: string[]) {
    setTouched(true);
    setCategoryIds(next);
    if (!isNew) store.updateCoverageSource(plan.id, { categoryIds: next });
  }

  function save() {
    const trimmed = name.trim();
    if (!trimmed) return;
    store.addCoverageSource({
      id: crypto.randomUUID(),
      name: trimmed,
      kind: kindForPlanType(planType),
      holderProfileId: holder,
      planType,
      categoryIds,
      archived: false,
      deletedAt: null,
      updatedAt: nowUtc(),
    });
    onDone();
  }

  return (
    <div className="account-form">
      <label className="field-label">
        {t('common.name')}
        <input
          className="text-input"
          placeholder={employer ? t('insurance.employerNamePlaceholder') : t('insurance.planNamePlaceholder')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!isNew && e.target.value.trim()) store.updateCoverageSource(plan.id, { name: e.target.value.trim() });
          }}
        />
      </label>

      {!employer && (
        <div>
          <div className="field-label">{t('insurance.planType')}</div>
          <div className="chip-row">
            {PLAN_TYPES.filter((k) => k !== 'employer').map((k) => (
              <button key={k} type="button" className={`chip ${planType === k ? 'picked' : ''}`} onClick={() => pickType(k)}>
                {t(`insurance.types.${k}`)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Remounted while a new plan's categories still follow its type, so
          the open groups follow too. */}
      <CoveredCategories key={isNew && !touched ? planType : 'picked'} selected={categoryIds} employer={employer} onChange={setCovered} />

      {/* Whose plan — only once there's a household to choose from. */}
      {people.length > 1 && (
        <div>
          <div className="field-label">{employer ? t('insurance.whoseEmployer') : t('insurance.whosePlan')}</div>
          <div className="chip-row">
            {people.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`chip ${holder === p.id ? 'picked' : ''}`}
                onClick={() => {
                  const next = holder === p.id ? null : p.id;
                  setHolder(next);
                  if (!isNew) store.updateCoverageSource(plan.id, { holderProfileId: next });
                }}
              >
                {p.displayName}
              </button>
            ))}
          </div>
        </div>
      )}

      {isNew ? (
        <div className="form-actions">
          <button type="button" className="save-btn" onClick={save} disabled={!name.trim()}>
            {employer ? t('insurance.saveEmployer') : t('insurance.savePlan')}
          </button>
        </div>
      ) : (
        <>
          <p className="field-hint">{employer ? t('insurance.archiveEmployerHint') : t('insurance.archiveHint')}</p>
          <div className="form-actions">
            <button
              type="button"
              className="text-link delete-link"
              onClick={() => {
                store.updateCoverageSource(plan.id, { archived: true });
                onDone();
              }}
            >
              {employer ? t('insurance.archiveEmployer') : t('insurance.archive')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// INS-D23 — the expense categories a plan covers. A group's chip opens it:
// "All of <group>" covers every subcategory, now and later; or pick some.
function CoveredCategories({
  selected,
  employer,
  onChange,
}: {
  selected: string[];
  employer: boolean;
  onChange: (next: string[]) => void;
}) {
  const store = useStore();
  const { t } = useTranslation();
  const live = store.categories.filter((c) => c.kind === 'expense' && !c.archived && c.id !== ADJUSTMENT_CATEGORY_ID);
  const groups = live.filter((c) => !c.parentId);
  const childrenOf = (id: string) => live.filter((c) => c.parentId === id);
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(groups.filter((g) => childrenOf(g.id).some((c) => selected.includes(c.id))).map((g) => g.id)),
  );
  const has = (id: string) => selected.includes(id);
  const toggle = (id: string) => onChange(has(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <div className="insurance-covers">
      <div className="field-label">{t('insurance.covers')}</div>
      <p className="field-hint">{employer ? t('insurance.coversEmployerHint') : t('insurance.coversHint')}</p>
      <div className="chip-row">
        {groups.map((g) => {
          const kids = childrenOf(g.id);
          if (kids.length === 0) {
            return (
              <button key={g.id} type="button" className={`chip ${has(g.id) ? 'picked' : ''}`} onClick={() => toggle(g.id)}>
                {categoryLabel(g)}
              </button>
            );
          }
          const count = kids.filter((c) => has(c.id)).length;
          const isOpen = open.has(g.id);
          return (
            <button
              key={g.id}
              type="button"
              className={`chip ${has(g.id) || count > 0 ? 'picked' : ''}`}
              aria-expanded={isOpen}
              onClick={() =>
                setOpen((prev) => {
                  const next = new Set(prev);
                  if (next.has(g.id)) next.delete(g.id);
                  else next.add(g.id);
                  return next;
                })
              }
            >
              {categoryLabel(g)} {isOpen ? '▾' : '▸'}
              {has(g.id) ? ` ${t('insurance.all')}` : count > 0 ? ` ${count}` : ''}
            </button>
          );
        })}
      </div>
      {groups
        .filter((g) => open.has(g.id) && childrenOf(g.id).length > 0)
        .map((g) => (
          <div key={g.id} className="insurance-covers-group">
            <div className="sheet-sublabel field-label">{categoryLabel(g)}</div>
            <div className="chip-row">
              <button
                type="button"
                className={`chip ${has(g.id) ? 'picked' : ''}`}
                onClick={() => {
                  const kids = new Set(childrenOf(g.id).map((c) => c.id));
                  // The whole group replaces its single picks, and back.
                  onChange(has(g.id) ? selected.filter((x) => x !== g.id) : [...selected.filter((x) => !kids.has(x)), g.id]);
                }}
              >
                {t('insurance.allOf', { group: categoryLabel(g) })}
              </button>
              {!has(g.id) &&
                childrenOf(g.id).map((c) => (
                  <button key={c.id} type="button" className={`chip ${has(c.id) ? 'picked' : ''}`} onClick={() => toggle(c.id)}>
                    {categoryLabel(c)}
                  </button>
                ))}
            </div>
          </div>
        ))}
    </div>
  );
}
