import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { nowUtc } from '../lib/format';
import type { CoverageSource } from '../lib/types';
import { BottomSheet } from './BottomSheet';

// docs/86 INS-D12 — Settings → Health insurance: the plans you use. A plan
// is archived, never deleted, so past records keep their coverage. What a
// plan covered is recorded on each health expense (the record screen's
// Insurance card), not here.
export function InsurancePlansScreen() {
  const store = useStore();
  const { t } = useTranslation();
  const [sheet, setSheet] = useState<{ id: string | null } | null>(null);
  const plans = store.coverageSources.filter((p) => !p.deletedAt);
  const active = plans.filter((p) => !p.archived);
  const archived = plans.filter((p) => p.archived);
  const people = store.profiles.filter((p) => !p.deletedAt);
  const personName = (id: string | null) => people.find((p) => p.id === id)?.displayName ?? null;
  const editing = sheet?.id ? plans.find((p) => p.id === sheet.id) ?? null : null;

  return (
    <main className="home">
      <div className="app-bar">
        <Link to="/settings" className="back-link">← {t('common.back')}</Link>
        <span className="wordmark">{t('insurance.title')}</span>
        <span style={{ width: '3rem' }} />
      </div>

      <div className="record-form">
        <section className="record-card">
          <div className="record-card-title">{t('insurance.plans')}</div>
          {active.length === 0 && <p className="field-hint record-card-hint">{t('insurance.noPlans')}</p>}
          {active.map((p) => (
            <button key={p.id} type="button" className="record-row" onClick={() => setSheet({ id: p.id })}>
              <span className="record-row-label insurance-plan-name">{p.name}</span>
              <span className="record-row-value muted">{personName(p.holderProfileId) ?? ''}</span>
            </button>
          ))}
          <button type="button" className="record-row record-row-action" onClick={() => setSheet({ id: null })}>
            <span className="record-row-label">+ {t('insurance.addPlan')}</span>
          </button>
        </section>

        {archived.length > 0 && (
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
          </section>
        )}

        <p className="field-hint">{t('insurance.plansHint')}</p>
      </div>

      {sheet && (
        <BottomSheet title={editing ? editing.name || t('insurance.plan') : t('insurance.addPlan')} onClose={() => setSheet(null)}>
          <PlanForm key={sheet.id ?? 'new'} plan={editing} onDone={() => setSheet(null)} />
        </BottomSheet>
      )}
    </main>
  );
}

function PlanForm({ plan, onDone }: { plan: CoverageSource | null; onDone: () => void }) {
  const store = useStore();
  const { t } = useTranslation();
  const isNew = plan === null;
  const [name, setName] = useState(plan?.name ?? '');
  const [holder, setHolder] = useState<string | null>(plan?.holderProfileId ?? null);
  const people = store.profiles.filter((p) => !p.deletedAt);

  function save() {
    const trimmed = name.trim();
    if (!trimmed) return;
    store.addCoverageSource({
      id: crypto.randomUUID(),
      name: trimmed,
      kind: 'insurance',
      holderProfileId: holder,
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
          placeholder={t('insurance.planNamePlaceholder')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!isNew && e.target.value.trim()) store.updateCoverageSource(plan.id, { name: e.target.value.trim() });
          }}
        />
      </label>

      {/* Whose plan — only once there's a household to choose from. */}
      {people.length > 1 && (
        <div>
          <div className="field-label">{t('insurance.whosePlan')}</div>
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
            {t('insurance.savePlan')}
          </button>
        </div>
      ) : (
        <>
          <p className="field-hint">{t('insurance.archiveHint')}</p>
          <div className="form-actions">
            <button
              type="button"
              className="text-link delete-link"
              onClick={() => {
                store.updateCoverageSource(plan.id, { archived: true });
                onDone();
              }}
            >
              {t('insurance.archive')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
