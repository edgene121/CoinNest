import { formatDuration, independenceInputs, independenceNumber, planIndependence } from '../../src/domain/independence';
import { expense, income, makeLedger } from '../helpers';

describe('independence number', () => {
  it('is a year of spending divided by the withdrawal rate, rounded up', () => {
    expect(independenceNumber(4_000_000, 400)).toBe(100_000_000);
    expect(independenceNumber(100, 300)).toBe(3_334);
    expect(independenceNumber(-5, 400)).toBe(0);
    expect(independenceNumber(4_000_000, 0)).toBeNull();
  });
});

describe('planning independence', () => {
  it('saves toward the number without growth', () => {
    // $12,000 a year at 4% needs $300,000; $1,000 a month takes 300 months from April.
    const plan = planIndependence(0, 100_000, 1_200_000, 400, 0, '2026-03-15', 10_000);
    expect(plan.target).toBe(30_000_000);
    expect(plan.projection).toMatchObject({ months: 300, reachedIn: '2051-03', contributed: 30_000_000, interest: 0 });
    // $1,100 a month needs 273 months.
    expect(plan.soonerWithStep).toBe(27);
  });

  it('gets there sooner with growth, and at once when already there', () => {
    const grown = planIndependence(1_000_000, 100_000, 1_200_000, 400, 500, '2026-03-15', 0);
    expect(grown.projection!.months).toBeLessThan(300);
    expect(grown.projection!.interest).toBeGreaterThan(0);
    expect(grown.soonerWithStep).toBeNull();
    expect(planIndependence(40_000_000, 0, 1_200_000, 400, 0, '2026-03-15', 100).projection).toMatchObject({ months: 0 });
  });

  it('never arrives without saving or growth', () => {
    const plan = planIndependence(0, 0, 1_200_000, 400, 500, '2026-03-15', 10_000);
    expect(plan.projection).toMatchObject({ months: null, reachedIn: null });
    expect(plan.soonerWithStep).toBeNull();
    expect(planIndependence(0, 100, 1_200_000, 0, 500, '2026-03-15', 0)).toEqual({ target: null, projection: null, soonerWithStep: null });
  });
});

describe('inputs from the ledger', () => {
  it('averages the full months since the budget began', () => {
    const ledger = makeLedger({
      transactions: [income('2026-01-01', 900_000), expense('2026-01-10', 100_000), expense('2026-02-10', 200_000), expense('2026-03-10', 300_000)],
    });
    expect(independenceInputs(ledger, '2026-04-10')).toEqual({
      start: 300_000,
      accounts: 300_000,
      investments: 0,
      monthlySpending: 200_000,
      monthlySaving: 100_000,
      months: 3,
    });
    expect(independenceInputs(ledger, '2026-01-20')).toMatchObject({ months: 0, monthlySpending: 0, monthlySaving: 0 });
  });
});

describe('durations', () => {
  it('writes months as years and months', () => {
    expect([0, 1, 12, 14, 25].map(formatDuration)).toEqual(['0 months', '1 month', '1 year', '1 year 2 months', '2 years 1 month']);
  });
});
