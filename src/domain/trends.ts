/**
 * One envelope over time: what was assigned, spent and left at the end of each
 * month, with a few figures to set next month's amount from. Spending is net
 * of refunds, in the budget currency. Months before anything happened in the
 * budget are left out, so a new budget is not dragged down by empty months.
 */
import { computeBudget, firstActiveMonth } from './budget';
import { MonthKey, addMonths, monthRange } from './date';
import { Money } from './money';
import { Ledger } from './model';
import { median } from './insights/stats';

export interface TrendMonth {
  month: MonthKey;
  assigned: Money;
  /** Spending minus refunds; negative when refunds were larger. */
  spent: Money;
  /** Available at the end of the month. */
  available: Money;
}

export interface CategoryTrend {
  categoryId: string;
  months: TrendMonth[];
  /** Average monthly spending, rounded down; zero without months. */
  average: Money;
  /** Median monthly spending, rounded half up. */
  median: Money;
  /** The month with the most spending, if anything was spent. */
  highest: TrendMonth | null;
  /** Months that ended with the envelope below zero. */
  overspentMonths: number;
  /** Months where spending was more than what was assigned that month. */
  overAssignedMonths: number;
  /** Least-squares change in spending per month, rounded; positive when spending is rising. */
  slope: Money;
  /** The smallest amount that would have covered the spending of `coverage` of the months. */
  suggestion: Money;
  /** How many of the months the suggestion covers. */
  covered: number;
}

/** Share of months a suggested amount should cover, in percent. */
export const SUGGESTION_COVERAGE = 80;

/** Least-squares slope of `values` against their index; zero for fewer than two values. */
export function slope(values: readonly number[]): number {
  const count = values.length;
  if (count < 2) return 0;
  const meanX = (count - 1) / 2;
  const meanY = values.reduce((total, value) => total + value, 0) / count;
  let numerator = 0;
  let denominator = 0;
  values.forEach((value, index) => {
    numerator += (index - meanX) * (value - meanY);
    denominator += (index - meanX) ** 2;
  });
  return numerator / denominator;
}

/**
 * The smallest amount at least as large as the spending of `percent`% of the
 * months (rounded up to whole months), and how many months it covers.
 */
export function coveringAmount(spent: readonly Money[], percent: number): { amount: Money; covered: number } {
  if (spent.length === 0) return { amount: 0, covered: 0 };
  const sorted = [...spent].map((value) => Math.max(0, value)).sort((a, b) => a - b);
  const needed = Math.max(1, Math.ceil((sorted.length * percent) / 100));
  const amount = sorted[needed - 1];
  return { amount, covered: sorted.filter((value) => value <= amount).length };
}

/** The `count` months ending with `last` for one spending category. */
export function categoryTrend(ledger: Ledger, categoryId: string, last: MonthKey, count = 12): CategoryTrend {
  const first = addMonths(last, 1 - count);
  const start = firstActiveMonth(ledger, last);
  const months: TrendMonth[] = monthRange(start > first ? start : first, last).map((month) => {
    const envelope = computeBudget(ledger, month).envelopes.find((item) => item.categoryId === categoryId);
    if (envelope === undefined) throw new Error(`Not a spending category: ${categoryId}`);
    // `0 -` rather than unary minus, so an idle month is 0 and not -0.
    return { month, assigned: envelope.assigned, spent: 0 - envelope.activity, available: envelope.available };
  });
  const spent = months.map((row) => row.spent);
  const highest = months.reduce<TrendMonth | null>((best, row) => (row.spent > 0 && (best === null || row.spent > best.spent) ? row : best), null);
  const cover = coveringAmount(spent, SUGGESTION_COVERAGE);
  return {
    categoryId,
    months,
    average: months.length === 0 ? 0 : Math.floor(spent.reduce((total, value) => total + value, 0) / months.length),
    median: Math.round(median(spent)),
    highest,
    overspentMonths: months.filter((row) => row.available < 0).length,
    overAssignedMonths: months.filter((row) => row.spent > row.assigned).length,
    slope: Math.round(slope(spent)),
    suggestion: cover.amount,
    covered: cover.covered,
  };
}
