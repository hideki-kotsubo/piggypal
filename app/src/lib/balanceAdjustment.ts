// "Update balance" (docs/88 BEN-D, 2026-12-12): the person types an
// account's real balance and the difference is logged as an ordinary
// transaction in one fixed category. That category is created on first use
// and kept archived, so it never shows in pickers, the parser, imports or
// budgets, while categoryLabel still names it in every language. Insights'
// spending (trend) leaves adjustments out: they correct the books, they
// aren't spending.
export const ADJUSTMENT_CATEGORY_ID = 'cat-balance-adjustment';
export const ADJUSTMENT_CATEGORY_NAME = 'Balance adjustment';

export function isAdjustment(tx: { categoryId?: string | null }): boolean {
  return tx.categoryId === ADJUSTMENT_CATEGORY_ID;
}

// What to log so the balance becomes `targetCents`: positive adds money
// (income), negative takes it away (expense), 0 means it already matches.
export function adjustmentCents(currentCents: number, targetCents: number): number {
  return targetCents - currentCents;
}
