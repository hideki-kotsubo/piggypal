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
