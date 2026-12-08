import { seedCategories, seedCategoryKeywords } from './seed';
import type { Category, CategoryKeyword } from './types';

// "Add starter categories" (2026-12-08): the seed only reaches a fresh
// install (seedIfEmpty), so starters added later (2026-11-25) never reached
// existing accounts, and an account built from an import has none at all.
// This picks the starters worth offering:
// - one whose id is already here is skipped, archived too (archiving it was
//   a choice);
// - one whose name the person already uses for the same kind, in any UI
//   language, is skipped: an imported "Groceries" must not get a second
//   "Groceries" next to it;
// - a subcategory goes under its starter parent when that is here or being
//   added, else under the person's own same-named category when that one is
//   top level (2-level cap, docs/14), else at the top level.

export type StarterOffer = {
  id: string;
  name: string; // stored English starter name, shown through categoryLabel
  kind: Category['kind'];
  parentId: string | null;
  starterParentId: string | null; // the seed's own parent, for grouping/toggling
};

type Existing = Pick<Category, 'id' | 'name' | 'kind' | 'parentId'>;

const normalize = (s: string) => s.trim().toLocaleLowerCase();

export function planStarterCategories(
  existing: Existing[],
  starterNames: (id: string) => Set<string>,
): StarterOffer[] {
  const ids = new Set(existing.map((c) => c.id));
  const byName = (seedId: string, kind: Category['kind']) => {
    const names = starterNames(seedId);
    return existing.find((c) => c.kind === kind && names.has(normalize(c.name)));
  };

  const offered = new Set<string>();
  const offers: StarterOffer[] = [];
  for (const s of seedCategories) {
    if (ids.has(s.id) || byName(s.id, s.kind)) continue;
    let parentId: string | null = null;
    if (s.parentId) {
      if (offered.has(s.parentId) || ids.has(s.parentId)) parentId = s.parentId;
      else {
        const own = byName(s.parentId, s.kind);
        parentId = own && !own.parentId ? own.id : null;
      }
    }
    offered.add(s.id);
    offers.push({ id: s.id, name: s.name, kind: s.kind, parentId, starterParentId: s.parentId });
  }
  return offers;
}

// The parser keywords that belong to the chosen starters.
export function starterKeywordsFor(categoryIds: Iterable<string>): CategoryKeyword[] {
  const chosen = new Set(categoryIds);
  return seedCategoryKeywords.filter((k) => chosen.has(k.categoryId));
}

// What unticking/ticking one offer does to the rest: a new group can't be
// left out while its new subcategories go in, so unticking a group unticks
// them, and ticking a subcategory ticks its group back.
export function toggleOffer(selected: Set<string>, offers: StarterOffer[], id: string): Set<string> {
  const next = new Set(selected);
  const offer = offers.find((o) => o.id === id);
  if (!offer) return next;
  if (next.has(id)) {
    next.delete(id);
    for (const o of offers) if (o.parentId === id) next.delete(o.id);
  } else {
    next.add(id);
    if (offer.parentId && offers.some((o) => o.id === offer.parentId)) next.add(offer.parentId);
  }
  return next;
}
