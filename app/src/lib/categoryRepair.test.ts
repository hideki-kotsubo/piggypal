import { describe, expect, it } from 'vitest';
import { planCategoryRepair, type LocalCategoryRow } from './categoryRepair';

const row = (id: string, parent_id: string | null = null): LocalCategoryRow => ({
  id,
  name: id,
  kind: 'expense',
  parent_id,
  icon: null,
  sort_order: null,
  archived: 0,
  updated_at: null,
});

describe('planCategoryRepair', () => {
  it('returns nothing when the server has every row', () => {
    expect(planCategoryRepair([row('a'), row('b', 'a')], new Set(['a', 'b']))).toEqual([]);
  });

  it('re-uploads only rows the server lacks, groups before their subcategories', () => {
    const local = [row('cat-shopping-furniture', 'cat-shopping'), row('own'), row('cat-shopping'), row('cat-x', 'own')];
    const plan = planCategoryRepair(local, new Set(['own']));
    expect(plan.map((c) => c.id)).toEqual(['cat-shopping', 'cat-x', 'cat-shopping-furniture']);
  });
});
