import { describe, expect, it } from 'vitest';
import { coverageSummary, daysWaiting, defaultCategoryIds, kindForPlanType, pendingClaims, parseCategoryIds, parsePlanType, planCovers, plansCovering } from './insurance';
import type { Category, CoverageSource, Transaction, TransactionCoverage } from './types';

const cat = (id: string, parentId: string | null = null, extra: Partial<Category> = {}): Category => ({
  id,
  name: id,
  kind: 'expense',
  parentId,
  archived: false,
  updatedAt: '2026-12-14T00:00:00Z',
  ...extra,
});
const plan = (categoryIds: string[], extra: Partial<CoverageSource> = {}): CoverageSource => ({
  id: 'p1',
  name: 'Plan',
  kind: 'insurance',
  holderProfileId: null,
  planType: 'health',
  categoryIds,
  archived: false,
  deletedAt: null,
  updatedAt: '2026-12-14T00:00:00Z',
  ...extra,
});

describe('insurance plans (docs/86 INS-D22/D23)', () => {
  it('covers a listed category, and every subcategory of a listed group', () => {
    expect(planCovers(plan(['cat-health-dental']), cat('cat-health-dental', 'cat-health'))).toBe(true);
    expect(planCovers(plan(['cat-health-dental']), cat('cat-health-vision', 'cat-health'))).toBe(false);
    expect(planCovers(plan(['cat-transport']), cat('cat-transport-car', 'cat-transport'))).toBe(true);
    expect(planCovers(plan(['cat-transport']), undefined)).toBe(false);
  });

  it('leaves archived and deleted plans out', () => {
    const c = cat('cat-pets', 'cat-personal');
    expect(plansCovering([plan(['cat-pets'], { archived: true }), plan(['cat-pets'], { deletedAt: 'x' })], c)).toHaveLength(0);
    expect(plansCovering([plan(['cat-pets'])], c)).toHaveLength(1);
  });

  it('starts a new plan with the starter categories that exist on this device', () => {
    const cats = [cat('cat-health-medical', 'cat-health'), cat('cat-health-dental', 'cat-health', { archived: true }), cat('cat-transport-car', 'cat-transport')];
    expect(defaultCategoryIds('health', cats)).toEqual(['cat-health-medical']);
    expect(defaultCategoryIds('car', cats)).toEqual(['cat-transport-car']);
    expect(defaultCategoryIds('other', cats)).toEqual([]);
  });

  it('reads stored values safely', () => {
    expect(parsePlanType('car')).toBe('car');
    expect(parsePlanType(null)).toBe('health');
    expect(parsePlanType('boat')).toBe('health');
    expect(parseCategoryIds('["a","b",3]')).toEqual(['a', 'b']);
    expect(parseCategoryIds('not json')).toEqual([]);
    expect(parseCategoryIds(null)).toEqual([]);
  });
});

describe('coverageSummary (list row line)', () => {
  const cov = (kind: 'counter' | 'claim', amountCents: number, status: 'claimed' | 'received' | 'denied' | null = null) => ({
    id: `${kind}-${amountCents}-${status}`,
    transactionId: 't1',
    sourceId: 'p1',
    kind,
    amountCents,
    status,
    claimedOn: null,
    deductibleCents: null,
    reimbursementTransactionId: null,
    note: null,
    deletedAt: null,
    updatedAt: '2026-12-15T00:00:00Z',
  });
  it('physio: $20 paid, $100 at the counter → full price $120', () => {
    expect(coverageSummary([cov('counter', 10000)], { id: 't1', amountCents: -2000 })).toEqual({
      counterCents: 10000,
      receivedCents: 0,
      pendingCents: 0,
      fullPriceCents: 12000,
    });
  });
  it('splits claims by status; denied counts nowhere; none → null', () => {
    const s = coverageSummary([cov('claim', 8000, 'claimed'), cov('claim', 500, 'received'), cov('claim', 300, 'denied')], { id: 't1', amountCents: -10000 });
    expect(s).toMatchObject({ pendingCents: 8000, receivedCents: 500, fullPriceCents: 10000 });
    expect(coverageSummary([], { id: 't1', amountCents: -100 })).toBeNull();
  });
});

describe('pendingClaims (docs/86 INS-D7)', () => {
  const tx = (id: string, extra: Partial<Transaction> = {}) =>
    ({ id, accountId: 'a', categoryId: 'cat-health-medical', amountCents: -10000, currency: 'CAD', occurredAt: '2026-12-01T10:00:00Z', note: null, merchant: null, deletedAt: null, ...extra }) as Transaction;
  const cov = (id: string, transactionId: string, extra: Partial<TransactionCoverage> = {}): TransactionCoverage => ({
    id, transactionId, sourceId: 'p1', kind: 'claim', amountCents: 8000, status: 'claimed', claimedOn: null, deductibleCents: null,
    reimbursementTransactionId: null, note: null, deletedAt: null, updatedAt: '2026-12-01T00:00:00Z', ...extra,
  });

  it('lists only open claims on live expenses, oldest first', () => {
    const txs = [tx('e1'), tx('e2', { occurredAt: '2026-11-20T10:00:00Z' }), tx('e3', { deletedAt: '2026-12-02T00:00:00Z' })];
    const out = pendingClaims(
      [
        cov('c1', 'e1', { claimedOn: '2026-12-05' }),
        cov('c2', 'e2'),
        cov('c3', 'e1', { status: 'received' }),
        cov('c4', 'e1', { status: 'denied' }),
        cov('c5', 'e1', { kind: 'counter', status: null }),
        cov('c6', 'e3'),
        cov('c7', 'e1', { deletedAt: '2026-12-03T00:00:00Z' }),
      ],
      txs,
    );
    expect(out.map((p) => [p.coverage.id, p.since])).toEqual([
      ['c2', '2026-11-20'],
      ['c1', '2026-12-05'],
    ]);
  });

  it('counts whole days waiting, never negative', () => {
    expect(daysWaiting('2026-12-01', '2026-12-15')).toBe(14);
    expect(daysWaiting('2026-12-15', '2026-12-15')).toBe(0);
    expect(daysWaiting('2026-12-16', '2026-12-15')).toBe(0);
    expect(daysWaiting('2026-02-28', '2026-03-01')).toBe(1);
  });
});

describe('employer plans (docs/91)', () => {
  it('is a benefit, every other type is insurance', () => {
    expect(kindForPlanType('employer')).toBe('benefit');
    expect(kindForPlanType('health')).toBe('insurance');
    expect(parsePlanType('employer')).toBe('employer');
  });
  it('starts with travel and office supplies when they exist', () => {
    const cats = [
      { id: 'cat-recreation-travel', name: 'Travel', kind: 'expense', parentId: 'cat-recreation', archived: false },
      { id: 'cat-food-dining', name: 'Dining', kind: 'expense', parentId: 'cat-food', archived: false },
    ] as Category[];
    expect(defaultCategoryIds('employer', cats)).toEqual(['cat-recreation-travel']);
  });
});
