/**
 * Savings goals. A goal is backed by one envelope: what the envelope holds is
 * what has been saved. With a target month, the remaining amount is spread
 * evenly over the months left, this one included.
 */
import { isMonthKey, monthsBetween } from './date';
import { BudgetMonth } from './budget';
import { MAX_AMOUNT, Money, ceilDivide } from './money';
import { Ledger, SavingsGoal } from './model';
import { MAX_TEXT, groupOf } from './transactions';

export type GoalStatus = 'reached' | 'on-track' | 'behind' | 'overdue' | 'open';

export interface GoalProgress {
  goal: SavingsGoal;
  saved: Money;
  remaining: Money;
  /** Months left including the current one; null without a target month. */
  monthsLeft: number | null;
  /** What each month from this one on needs, before anything assigned this month. */
  monthlyNeeded: Money | null;
  /** Still to assign this month to stay on schedule. */
  neededThisMonth: Money;
  status: GoalStatus;
}

/**
 * Where a goal stands in `budget`'s month. Money assigned this month counts
 * toward this month's share, so assigning the figure shown makes the goal on track.
 */
export function goalProgress(goal: SavingsGoal, budget: BudgetMonth): GoalProgress {
  const envelope = budget.envelopes.find((item) => item.categoryId === goal.categoryId);
  const saved = Math.max(0, envelope?.available ?? 0);
  const assignedNow = envelope?.assigned ?? 0;
  const remaining = Math.max(0, goal.target - saved);
  const base = { goal, saved, remaining };

  if (remaining === 0) {
    return { ...base, monthsLeft: null, monthlyNeeded: null, neededThisMonth: 0, status: 'reached' };
  }
  if (goal.targetMonth === undefined) {
    return { ...base, monthsLeft: null, monthlyNeeded: null, neededThisMonth: 0, status: 'open' };
  }
  const monthsLeft = monthsBetween(budget.month, goal.targetMonth) + 1;
  if (monthsLeft <= 0) {
    return { ...base, monthsLeft: 0, monthlyNeeded: remaining, neededThisMonth: remaining, status: 'overdue' };
  }
  // Measured from the start of the month, so assigning this month does not shrink the monthly figure.
  const atMonthStart = Math.max(0, goal.target - Math.max(0, saved - Math.max(0, assignedNow)));
  const monthlyNeeded = ceilDivide(atMonthStart, monthsLeft);
  const neededThisMonth = Math.max(0, Math.min(remaining, monthlyNeeded - Math.max(0, assignedNow)));
  return {
    ...base,
    monthsLeft,
    monthlyNeeded,
    neededThisMonth,
    status: neededThisMonth === 0 ? 'on-track' : 'behind',
  };
}

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  reached: 'Reached',
  'on-track': 'On track',
  behind: 'Needs money this month',
  overdue: 'Past its target month',
  open: 'No target month',
};

export type GoalDraft = Omit<SavingsGoal, 'id'>;

export function goalError(ledger: Ledger, draft: GoalDraft): string | null {
  if (draft.name.trim() === '') return 'Give the goal a name.';
  if (draft.name.length > MAX_TEXT) return `Keep the name under ${MAX_TEXT} characters.`;
  if (!Number.isSafeInteger(draft.target) || draft.target <= 0) return 'The target must be more than zero.';
  if (draft.target > MAX_AMOUNT) return 'That target is too large.';
  if (draft.targetMonth !== undefined && !isMonthKey(draft.targetMonth)) return 'Enter the target month as YYYY-MM.';
  const category = ledger.categories.find((item) => item.id === draft.categoryId);
  if (category === undefined || groupOf(ledger.groups, category)?.kind !== 'expense') {
    return 'Choose the spending category that holds the savings.';
  }
  return null;
}

/** What each goal envelope still needs assigned this month; goals sharing an envelope need the larger figure. */
export function goalShortfalls(ledger: Ledger, budget: BudgetMonth): { categoryId: string; amount: Money }[] {
  const needs = new Map<string, Money>();
  for (const goal of ledger.goals) {
    const { neededThisMonth } = goalProgress(goal, budget);
    if (neededThisMonth > 0) needs.set(goal.categoryId, Math.max(needs.get(goal.categoryId) ?? 0, neededThisMonth));
  }
  return [...needs.entries()].map(([categoryId, amount]) => ({ categoryId, amount }));
}
