import { describe, expect, it } from 'vitest';
import './i18n';
import { seedCategories, seedCategoryKeywords, starterCategorySynonyms } from './seed';
import { starterCategoryNames } from './starterLabels';
import { fold, suggestCategories, type ImportedName, type MatchCandidate } from './categoryMatch';

const candidates: MatchCandidate[] = seedCategories.map((c) => ({
  id: c.id,
  kind: c.kind,
  labels: [c.name, ...starterCategoryNames(c.id)],
  synonyms: starterCategorySynonyms[c.id] ?? [],
  hasChildren: seedCategories.some((o) => o.parentId === c.id),
}));
const parentOf = (id: string) => seedCategories.find((c) => c.id === id)?.parentId ?? null;
const name = (path: string, count = 5, kind: ImportedName['kind'] = 'expense', texts: string[] = []): ImportedName => ({ path, kind, count, texts });

function run(names: ImportedName[]) {
  const out = suggestCategories(names, candidates, seedCategoryKeywords, parentOf);
  return (path: string) => {
    const s = out[path];
    if (!s) return 'create';
    return `${s.auto ? 'auto' : 'offer'} ${s.target.type === 'existing' ? s.target.categoryId : `sameAs:${s.target.path}`} ${s.reason}`;
  };
}

describe('fold', () => {
  it('ignores case, accents and punctuation', () => {
    expect(fold('Remuneração')).toBe('remuneracao');
    expect(fold('Canada - PR - IRCC')).toBe('canada pr ircc');
  });
});

describe('suggestCategories, on a real former-app file (2026-12-08)', () => {
  const get = run([
    name('Cellphone'), name('Mobile Phone'), name('Telephone Services'), name('Appliances'), name('Furniture'), name('Donation'),
    name('Grocery', 50), name('Gro', 1), name('Pet'), name('Hosting'), name('House Gardening Supplies'), name('House Maintenance'),
    name('Insurance'), name('Membership'), name('Stationary'), name('Healthcare'), name('Tax'), name('Consulting'),
    name('Refund', 15, 'income'), name('Return', 8, 'income'), name('Reward', 1, 'income'), name('Remuneração', 56, 'income'),
    name('Salário/Retirada', 25, 'income'), name('Interest', 12, 'income'),
    name('Housing'), name('Utilities'), name('Entertainment'), name('Recreational'), name('Fees'), name('Mail'),
    name('Food', 700, 'expense', ['Whisk Matcha Cafe', 'Dalina Cafe', 'Be Cafe', 'Coffee Bar', 'x']), name('Foo', 3),
    name('Lottery'), name('Voucher'),
  ]);

  it('chooses the clear ones', () => {
    expect(get('Cellphone')).toBe('auto cat-housing-phone sameMeaning');
    expect(get('Mobile Phone')).toBe('auto cat-housing-phone sameMeaning');
    expect(get('Telephone Services')).toBe('auto cat-housing-phone sameMeaning');
    expect(get('Appliances')).toBe('auto cat-shopping-furniture partOfName');
    expect(get('Furniture')).toBe('auto cat-shopping-furniture partOfName');
    expect(get('Donation')).toBe('auto cat-personal-gifts partOfName');
    expect(get('Grocery')).toBe('auto cat-food-groceries plural');
    expect(get('Pet')).toBe('auto cat-personal-pets plural');
    expect(get('Hosting')).toBe('auto cat-personal-software sameMeaning');
    expect(get('House Gardening Supplies')).toBe('auto cat-housing-garden sameMeaning');
    expect(get('House Maintenance')).toBe('auto cat-housing-maintenance sameMeaning');
    expect(get('Insurance')).toBe('auto cat-financial-insurance sameName');
    expect(get('Membership')).toBe('auto cat-personal-subscriptions sameMeaning');
    expect(get('Stationary')).toBe('auto cat-shopping-office sameMeaning');
    expect(get('Healthcare')).toBe('auto cat-health-medical sameMeaning');
    expect(get('Tax')).toBe('auto cat-taxes-income plural');
    expect(get('Consulting')).toBe('auto cat-financial-professional sameMeaning');
    expect(get('Refund')).toBe('auto cat-refunds plural');
    expect(get('Return')).toBe('auto cat-refunds sameMeaning');
    expect(get('Reward')).toBe('auto cat-rewards partOfName');
    expect(get('Remuneração')).toBe('auto cat-interest sameMeaning');
    expect(get('Salário/Retirada')).toBe('auto cat-salary partOfName');
    expect(get('Interest')).toBe('auto cat-interest partOfName');
  });

  it('only offers groups, ambiguous names and look-alikes', () => {
    expect(get('Housing')).toBe('offer cat-housing partOfName');
    expect(get('Utilities')).toBe('offer cat-housing partOfName');
    expect(get('Entertainment')).toBe('offer cat-recreation partOfName');
    expect(get('Recreational')).toBe('offer cat-recreation sameMeaning');
    expect(get('Fees')).toMatch(/^offer cat-(financial-bankfees|taxes-fees) sameMeaning$/);
    expect(get('Mail')).toBe('offer cat-shopping-office sameMeaning');
    expect(get('Food')).toBe('offer cat-food-coffee fromTransactions');
    expect(get('Foo')).toBe('offer sameAs:Food sameAsOther');
    expect(get('Gro')).toBe('offer cat-food-groceries sameAsOther');
  });

  it('leaves the rest to be created', () => {
    expect(get('Lottery')).toBe('create');
    expect(get('Voucher')).toBe('create');
  });

  it('never crosses kinds: an expense named Refund is not the income category', () => {
    expect(run([name('Refund', 3, 'expense')])('Refund')).toBe('create');
  });
});
