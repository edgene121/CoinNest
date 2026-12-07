/**
 * Projections for savings goals: when a goal will be reached at a given
 * monthly amount, with optional interest on the savings, and what each month
 * needs to reach it by a chosen month. Interest is credited monthly at
 * APR / 12 on the balance at the start of the month, rounded half up, the same
 * rule loans use. Contributions are added at the end of each month.
 */
import { BudgetMonth } from './budget';
import { monthlyInterest } from './debts/amortization';
import { MonthKey, addMonths, monthsBetween } from './date';
import { Money, ceilDivide } from './money';
import { Ledger, SavingsGoal } from './model';

/** Projections give up after fifty years. */
export const MAX_PROJECTION_MONTHS = 600;

export interface ProjectionRow {
  month: MonthKey;
  contribution: Money;
  interest: Money;
  /** Balance at the end of the month. */
  balance: Money;
}

export interface GoalProjection {
  rows: ProjectionRow[];
  /** The month the balance first reaches the target, or null if it never does within the limit. */
  reachedIn: MonthKey | null;
  months: number | null;
  contributed: Money;
  interest: Money;
}

/** Projects a balance forward from `firstMonth` until it reaches `target`. */
export function projectSavings(saved: Money, target: Money, monthly: Money, aprBps: number, firstMonth: MonthKey): GoalProjection {
  const rows: ProjectionRow[] = [];
  let balance = saved;
  let contributed = 0;
  let interest = 0;
  if (balance >= target) return { rows, reachedIn: addMonths(firstMonth, -1), months: 0, contributed, interest };
  if (monthly <= 0 && (aprBps <= 0 || balance <= 0)) return { rows, reachedIn: null, months: null, contributed, interest };
  for (let index = 0; index < MAX_PROJECTION_MONTHS; index++) {
    const month = addMonths(firstMonth, index);
    const earned = monthlyInterest(balance, aprBps);
    const contribution = Math.min(monthly, Math.max(0, target - balance - earned));
    balance += earned + contribution;
    interest += earned;
    contributed += contribution;
    rows.push({ month, contribution, interest: earned, balance });
    if (balance >= target) return { rows, reachedIn: month, months: index + 1, contributed, interest };
  }
  return { rows, reachedIn: null, months: null, contributed, interest };
}

/**
 * The smallest whole monthly amount that reaches `target` within `months`
 * months. Without interest this is the remaining amount divided evenly,
 * rounded up; with interest it is found by bisection on the projection.
 */
export function monthlyToReach(saved: Money, target: Money, months: number, aprBps: number): Money {
  if (saved >= target) return 0;
  if (!Number.isInteger(months) || months < 1) throw new Error('Reaching a goal takes at least one month.');
  const remaining = target - saved;
  if (aprBps <= 0) return ceilDivide(remaining, months);
  const reaches = (monthly: Money) => {
    const projection = projectSavings(saved, target, monthly, aprBps, '2000-01');
    return projection.months !== null && projection.months <= months;
  };
  let low = 0;
  let high = ceilDivide(remaining, months);
  if (reaches(0)) return 0;
  // Interest only helps, so the plain even split always works; search below it.
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (reaches(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/** What was assigned to the goal's envelope in each of the `count` months before `month`, oldest first. */
export function contributionHistory(ledger: Ledger, goal: SavingsGoal, month: MonthKey, count: number): { month: MonthKey; amount: Money }[] {
  return Array.from({ length: count }, (_, index) => {
    const past = addMonths(month, index - count);
    return { month: past, amount: ledger.assignments[past]?.[goal.categoryId] ?? 0 };
  });
}

/** The average monthly contribution over the history, counting months with nothing, rounded down. */
export function averageContribution(history: readonly { amount: Money }[]): Money {
  if (history.length === 0) return 0;
  return Math.floor(Math.max(0, history.reduce((total, item) => total + item.amount, 0)) / history.length);
}

export interface GoalOutlook {
  saved: Money;
  average: Money;
  /** At the recent average pace. */
  atAverage: GoalProjection;
  /** What each month needs from now to reach the target month; null without one, or once it has passed. */
  neededForTarget: Money | null;
  /** Months between the projected month and the target month: positive when early. */
  monthsAhead: number | null;
}

/** How a goal is going: at its recent pace, and what it needs to arrive on time. */
export function goalOutlook(ledger: Ledger, goal: SavingsGoal, budget: BudgetMonth, aprBps = 0, historyMonths = 6): GoalOutlook {
  const envelope = budget.envelopes.find((item) => item.categoryId === goal.categoryId);
  const saved = Math.max(0, envelope?.available ?? 0);
  const average = averageContribution(contributionHistory(ledger, goal, budget.month, historyMonths));
  const atAverage = projectSavings(saved, goal.target, average, aprBps, addMonths(budget.month, 1));
  let neededForTarget: Money | null = null;
  let monthsAhead: number | null = null;
  if (goal.targetMonth !== undefined) {
    const left = monthsBetween(budget.month, goal.targetMonth);
    if (left >= 1) neededForTarget = monthlyToReach(saved, goal.target, left, aprBps);
    if (atAverage.reachedIn !== null) monthsAhead = monthsBetween(atAverage.reachedIn, goal.targetMonth);
  }
  return { saved, average, atAverage, neededForTarget, monthsAhead };
}
