import { describe, expect, it } from 'vitest';
import './i18n';
import { seedCategories, seedCategoryKeywords } from './seed';
import { planStarterCategories, starterKeywordsFor, toggleOffer } from './starterCategories';
import { starterCategoryNames } from './starterLabels';
import type { Category } from './types';

const cat = (id: string, name: string, kind: Category['kind'] = 'expense', parentId: string | null = null) => ({ id, name, kind, parentId });
const plan = (existing: ReturnType<typeof cat>[]) => planStarterCategories(existing, starterCategoryNames);

describe('planStarterCategories', () => {
  it('offers every starter on an empty account, groups before their subcategories', () => {
    const offers = plan([]);
    expect(offers.map((o) => o.id)).toEqual(seedCategories.map((c) => c.id));
    const pets = offers.find((o) => o.id === 'cat-personal-pets')!;
    expect(pets.parentId).toBe('cat-personal');
  });

  it('skips starters already here by id, archived ones too', () => {
    const ids = plan([cat('cat-salary', 'Salary', 'income'), cat('cat-food-coffee', 'Espresso', 'expense', 'cat-food')]).map((o) => o.id);
    expect(ids).not.toContain('cat-salary');
    expect(ids).not.toContain('cat-food-coffee');
  });

  it('skips a starter whose name is already used for the same kind, in any language', () => {
    const ids = plan([cat('u1', 'Groceries'), cat('u2', 'mercado'), cat('u3', 'Refunds', 'expense')]).map((o) => o.id);
    expect(ids).not.toContain('cat-food-groceries');
    // "Refunds" exists only as an expense, so the income starter is still offered.
    expect(ids).toContain('cat-refunds');
  });

  it("puts a subcategory under the person's own same-named group, or at the top when that is a subcategory", () => {
    const own = plan([cat('u-transport', 'Transportation')]);
    expect(own.map((o) => o.id)).not.toContain('cat-transport');
    expect(own.find((o) => o.id === 'cat-transport-fuel')!.parentId).toBe('u-transport');

    const nested = plan([cat('u-parent', 'Life'), cat('u-transport', 'Transportation', 'expense', 'u-parent')]);
    expect(nested.find((o) => o.id === 'cat-transport-fuel')!.parentId).toBeNull();
  });
});

describe('toggleOffer', () => {
  const offers = plan([]);
  const all = new Set(offers.map((o) => o.id));

  it('unticking a new group unticks its new subcategories', () => {
    const next = toggleOffer(all, offers, 'cat-taxes');
    expect(next.has('cat-taxes')).toBe(false);
    expect(next.has('cat-taxes-income')).toBe(false);
    expect(next.has('cat-taxes-fees')).toBe(false);
    expect(next.has('cat-financial')).toBe(true);
  });

  it('ticking a subcategory ticks its new group back', () => {
    const next = toggleOffer(toggleOffer(all, offers, 'cat-taxes'), offers, 'cat-taxes-fees');
    expect(next.has('cat-taxes')).toBe(true);
    expect(next.has('cat-taxes-income')).toBe(false);
  });
});

describe('starterKeywordsFor', () => {
  it('returns only the chosen categories’ keywords', () => {
    const kws = starterKeywordsFor(['cat-refunds']);
    expect(kws.length).toBeGreaterThan(0);
    expect(kws.every((k) => k.categoryId === 'cat-refunds')).toBe(true);
    expect(kws).toEqual(seedCategoryKeywords.filter((k) => k.categoryId === 'cat-refunds'));
  });
});
