import { describe, expect, it } from 'vitest';
import { defaultCategoryIds, parseCategoryIds, parsePlanType, planCovers, plansCovering } from './insurance';
import type { Category, CoverageSource } from './types';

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
