import { Ledger } from '../../src/domain/model';
import { changeBps, longestNoSpendStreak, yearReview } from '../../src/domain/review';
import { expense, income, makeLedger, transfer } from '../helpers';

function history(): Ledger {
  return makeLedger({
    transactions: [
      income('2025-01-05', 300_000),
      expense('2025-03-03', 50_000, 'c-groceries'),
      expense('2025-06-10', 20_000, 'c-dining'),
      income('2026-01-05', 400_000),
      income('2026-02-05', 400_000),
      { ...expense('2026-01-06', 60_000, 'c-groceries'), payee: 'FreshMart' }, // a Tuesday
      { ...expense('2026-01-13', 40_000, 'c-groceries'), payee: 'freshmart' }, // a Tuesday
      { ...expense('2026-01-10', 90_000, 'c-rent'), payee: 'Landlord' }, // a Saturday
      { ...expense('2026-02-14', 15_000, 'c-dining', 'card'), payee: 'Bistro' }, // a Saturday
      { ...income('2026-02-16', 5_000, 'c-dining', 'card'), payee: 'Bistro' }, // refund, a Monday
      transfer('2026-02-20', 100_000, 'bank', 'save'),
    ],
  });
}

describe('year in review', () => {
  it('adds up the year and compares it with the year before', () => {
    const review = yearReview(history(), 2026, '2026-12-31');
    expect(review).toMatchObject({ through: '2026-12-31', income: 800_000, spending: 200_000, saved: 600_000, savingsRate: 7500 });
    expect(review.previous).toEqual({ income: 300_000, spending: 70_000, saved: 230_000 });
    expect(review.months).toHaveLength(12);
    expect(review.categories).toEqual([
      { categoryId: 'c-groceries', spent: 100_000, before: 50_000, share: 5000 },
      { categoryId: 'c-rent', spent: 90_000, before: 0, share: 4500 },
      { categoryId: 'c-dining', spent: 10_000, before: 20_000, share: 500 },
    ]);
  });

  it('groups payees regardless of case and lists the largest purchases', () => {
    const review = yearReview(history(), 2026, '2026-12-31', 2);
    expect(review.payees).toEqual([
      { payee: 'FreshMart', spent: 100_000, count: 2 },
      { payee: 'Landlord', spent: 90_000, count: 1 },
    ]);
    expect(review.largest.map((transaction) => transaction.amount)).toEqual([90_000, 60_000]);
  });

  it('spreads spending over weekdays and counts days without any', () => {
    const review = yearReview(history(), 2026, '2026-12-31');
    // Monday's refund takes $50 off; Tuesday has groceries; Saturday rent and dinner.
    expect(review.weekdays).toEqual([-5_000, 100_000, 0, 0, 0, 105_000, 0]);
    expect(review.days).toBe(365);
    expect(review.noSpendDays).toBe(361);
  });

  it('stops at today for the running year and tracks net worth', () => {
    const review = yearReview(history(), 2026, '2026-02-10');
    expect(review).toMatchObject({ through: '2026-02-10', days: 41, spending: 190_000 });
    expect(review.months.map((month) => month.month)).toEqual(['2026-01', '2026-02']);
    expect(review.netWorthStart).toBe(230_000);
    // February's month end counts what is already entered for later in the month.
    expect(review.netWorthEnd).toBe(230_000 + 800_000 - 200_000);
  });

  it('measures change and the longest run without spending', () => {
    expect(changeBps(50_000, 100_000)).toBe(10_000);
    expect(changeBps(20_000, 10_000)).toBe(-5_000);
    expect(changeBps(0, 10)).toBeNull();
    expect(longestNoSpendStreak(history(), '2026-01-01', '2026-01-31')).toEqual({ days: 18, start: '2026-01-14' });
    expect(longestNoSpendStreak(makeLedger(), '2026-01-01', '2026-01-03')).toEqual({ days: 3, start: '2026-01-01' });
  });
});
