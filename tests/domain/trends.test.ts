import { setAssignment } from '../../src/domain/budget';
import { Ledger } from '../../src/domain/model';
import { categoryTrend, coveringAmount, slope } from '../../src/domain/trends';
import { expense, income, makeLedger } from '../helpers';

function groceries(): Ledger {
  let ledger = makeLedger({
    transactions: [
      income('2026-01-01', 500_000),
      expense('2026-01-10', 30_000),
      expense('2026-02-10', 50_000),
      expense('2026-03-10', 40_000),
      // A refund in the envelope lowers its spending.
      { ...income('2026-03-12', 5_000), categoryId: 'c-groceries' },
    ],
  });
  for (const [month, amount] of [['2026-01', 40_000], ['2026-02', 40_000], ['2026-03', 30_000]] as const) {
    ledger = setAssignment(ledger, month, 'c-groceries', amount);
  }
  return ledger;
}

describe('slope', () => {
  it('fits a straight line through the values', () => {
    expect(slope([1, 2, 3])).toBe(1);
    expect(slope([30, 20, 10, 0])).toBe(-10);
    expect(slope([5, 5, 5])).toBe(0);
    expect(slope([5])).toBe(0);
    expect(slope([])).toBe(0);
  });
});

describe('covering amount', () => {
  it('finds the smallest amount that covers the share of months', () => {
    expect(coveringAmount([100, 20, 30, 40, 50, 60, 70, 80, 90, 10], 80)).toEqual({ amount: 80, covered: 8 });
    // Ties are all covered.
    expect(coveringAmount([50, 50, 50, 10], 50)).toEqual({ amount: 50, covered: 4 });
    // A month of refunds counts as nothing spent.
    expect(coveringAmount([-30, 0, 10], 50)).toEqual({ amount: 0, covered: 2 });
    expect(coveringAmount([], 80)).toEqual({ amount: 0, covered: 0 });
  });
});

describe('category trend', () => {
  it('lists each month with what was assigned, spent and left', () => {
    const trend = categoryTrend(groceries(), 'c-groceries', '2026-03');
    // The budget started in January, so the earlier nine months are left out.
    expect(trend.months).toEqual([
      { month: '2026-01', assigned: 40_000, spent: 30_000, available: 10_000 },
      { month: '2026-02', assigned: 40_000, spent: 50_000, available: 0 },
      { month: '2026-03', assigned: 30_000, spent: 35_000, available: -5_000 },
    ]);
    expect(trend).toMatchObject({
      average: 38_333,
      median: 35_000,
      overspentMonths: 1,
      overAssignedMonths: 2,
      slope: 2_500,
      suggestion: 50_000,
      covered: 3,
    });
    expect(trend.highest?.month).toBe('2026-02');
  });

  it('keeps to the chosen number of months', () => {
    const trend = categoryTrend(groceries(), 'c-groceries', '2026-03', 2);
    expect(trend.months.map((row) => row.month)).toEqual(['2026-02', '2026-03']);
    expect(trend.average).toBe(42_500);
    expect(trend.slope).toBe(-15_000);
  });

  it('handles an envelope that was never used', () => {
    const trend = categoryTrend(groceries(), 'c-dining', '2026-03');
    expect(trend).toMatchObject({ average: 0, median: 0, highest: null, overspentMonths: 0, slope: 0, suggestion: 0, covered: 3 });
  });

  it('refuses a category that is not an envelope', () => {
    expect(() => categoryTrend(groceries(), 'c-salary', '2026-03')).toThrow();
  });
});
