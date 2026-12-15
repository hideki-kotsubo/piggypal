// docs/86 — insurance plans (health, car, home, …): which expenses a plan
// covers, and the coverage rows of one expense.

import type { Category, CoverageSource, PlanType, TransactionCoverage } from './types';

export const PLAN_TYPES: readonly PlanType[] = ['health', 'car', 'home', 'travel', 'pet', 'other'];

export function parsePlanType(v: string | null | undefined): PlanType {
  return (PLAN_TYPES as readonly string[]).includes(v ?? '') ? (v as PlanType) : 'health';
}

// The device keeps the list as JSON text (INS-D23); anything else reads
// as "covers nothing" rather than failing.
export function parseCategoryIds(v: string | null | undefined): string[] {
  if (!v) return [];
  try {
    const list: unknown = JSON.parse(v);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// INS-D23 — what a new plan of each type covers to start with, among the
// starter categories. The person can change it; ids that don't exist on
// this device are dropped when the plan is made.
export const DEFAULT_PLAN_CATEGORY_IDS: Record<PlanType, readonly string[]> = {
  health: ['cat-health-medical', 'cat-health-dental', 'cat-health-pharmacy', 'cat-health-vision'],
  car: ['cat-transport-car'],
  home: ['cat-housing-maintenance'],
  travel: ['cat-recreation-travel'],
  pet: ['cat-personal-pets'],
  other: [],
};

export function defaultCategoryIds(type: PlanType, categories: Category[]): string[] {
  const live = new Set(categories.filter((c) => !c.archived && c.kind === 'expense').map((c) => c.id));
  return DEFAULT_PLAN_CATEGORY_IDS[type].filter((id) => live.has(id));
}

// Whether a plan covers an expense in this category: the category itself
// is listed, or its group is.
export function planCovers(plan: Pick<CoverageSource, 'categoryIds'>, category: Pick<Category, 'id' | 'parentId'> | undefined): boolean {
  if (!category) return false;
  return plan.categoryIds.includes(category.id) || (!!category.parentId && plan.categoryIds.includes(category.parentId));
}

// The live plans covering this category.
export function plansCovering(plans: CoverageSource[], category: Pick<Category, 'id' | 'parentId'> | undefined): CoverageSource[] {
  return plans.filter((p) => !p.deletedAt && !p.archived && planCovers(p, category));
}

// The live coverage rows of one expense, counter coverage first.
export function coveragesOf(all: TransactionCoverage[], transactionId: string): TransactionCoverage[] {
  return all
    .filter((c) => c.transactionId === transactionId && !c.deletedAt)
    .sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind === 'counter' ? -1 : 1));
}

// The numbers of one expense's coverage (docs/86): what plans paid at the
// counter, what came back, what's still claimed, and the full price
// (what you paid plus what plans paid directly). Null without coverage.
export function coverageSummary(
  all: TransactionCoverage[],
  tx: { id: string; amountCents: number },
): { counterCents: number; receivedCents: number; pendingCents: number; fullPriceCents: number } | null {
  const rows = coveragesOf(all, tx.id);
  if (rows.length === 0) return null;
  const sum = (f: (c: TransactionCoverage) => boolean) => rows.filter(f).reduce((s, c) => s + c.amountCents, 0);
  const counterCents = sum((c) => c.kind === 'counter');
  return {
    counterCents,
    receivedCents: sum((c) => c.status === 'received'),
    pendingCents: sum((c) => c.status === 'claimed'),
    fullPriceCents: Math.abs(tx.amountCents) + counterCents,
  };
}
