import { dailySpending, elapsedDays, envelopesAtRisk, intensity, monthPace, netSpending, weekdayAverages } from '../../src/domain/daily';
import { Ledger } from '../../src/domain/model';
import { expense, income, makeLedger, transfer } from '../helpers';

function march(): Ledger {
  return makeLedger({
    transactions: [
      expense('2026-02-28', 5_000, 'c-rent'),
      income('2026-03-01', 300_000),
      { ...expense('2026-03-02', 2_000), payee: 'Market' },
      expense('2026-03-02', 3_000, 'c-dining'),
      expense('2026-03-05', 10_000),
      // A refund lowers the day's spending without making it a day with spending.
      { ...income('2026-03-06', 1_000), categoryId: 'c-groceries' },
      transfer('2026-03-07', 5_000, 'bank', 'save'),
      // Entered ahead: in the calendar, but not yet in the pace.
      expense('2026-03-20', 4_000),
    ],
    assignments: {
      '2026-02': { 'c-rent': 5_000 },
      '2026-03': { 'c-groceries': 40_000, 'c-dining': 10_000, 'c-vacation': 20_000 },
    },
    goals: [{ id: 'g', name: 'Trip', target: 100_000, categoryId: 'c-vacation' }],
  });
}

describe('net spending', () => {
  it('counts spending, takes off refunds and ignores income and transfers', () => {
    const ledger = march();
    expect(netSpending(ledger, expense('2026-03-01', 700))).toBe(700);
    expect(netSpending(ledger, { ...income('2026-03-01', 700), categoryId: 'c-dining' })).toBe(-700);
    expect(netSpending(ledger, income('2026-03-01', 700))).toBe(0);
    expect(netSpending(ledger, transfer('2026-03-01', 700, 'bank', 'save'))).toBe(0);
    const split = {
      ...income('2026-03-01', 700),
      categoryId: undefined,
      splits: [
        { categoryId: 'c-salary', amount: 500, note: '' },
        { categoryId: 'c-groceries', amount: 200, note: '' },
      ],
    };
    expect(netSpending(ledger, split)).toBe(-200);
  });
});

describe('daily spending', () => {
  it('groups the month by day', () => {
    const days = dailySpending(march(), '2026-03');
    expect([...days.keys()].sort()).toEqual(['2026-03-02', '2026-03-05', '2026-03-06', '2026-03-20']);
    expect(days.get('2026-03-02')).toMatchObject({ spent: 5_000 });
    expect(days.get('2026-03-02')!.transactions).toHaveLength(2);
    expect(days.get('2026-03-06')!.spent).toBe(-1_000);
  });
});

describe('month pace', () => {
  it('measures the running month and what is left for each day', () => {
    const pace = monthPace(march(), '2026-03', '2026-03-10');
    expect(pace).toMatchObject({
      days: 31,
      elapsed: 10,
      spent: 14_000,
      perDay: 1_400,
      projected: 43_400,
      // Groceries $250 and dining $70; the vacation goal is not for spending.
      left: 32_000,
      daysLeft: 22,
      allowance: 1_454,
      noSpendDays: 8,
    });
    expect(pace.busiest?.date).toBe('2026-03-05');
  });

  it('counts the whole of a past month and nothing of a future one', () => {
    expect(monthPace(march(), '2026-02', '2026-03-10')).toMatchObject({ elapsed: 28, spent: 5_000, projected: 5_000, daysLeft: 0, allowance: null });
    expect(monthPace(march(), '2026-04', '2026-03-10')).toMatchObject({ elapsed: 0, spent: 0, perDay: 0, allowance: null, noSpendDays: 0, busiest: null });
  });

  it('counts elapsed days', () => {
    expect(elapsedDays('2026-02', '2026-02-01')).toBe(1);
    expect(elapsedDays('2028-02', '2028-03-01')).toBe(29);
    expect(elapsedDays('2026-04', '2026-03-31')).toBe(0);
  });
});

describe('envelopes at risk', () => {
  it('finds envelopes that will run out at the pace so far, soonest first', () => {
    const tight = {
      ...march(),
      assignments: { '2026-02': { 'c-rent': 5_000 }, '2026-03': { 'c-groceries': 12_000, 'c-dining': 5_000 } },
    };
    tight.transactions.push(expense('2026-03-08', 2_000, 'c-rent'));
    expect(envelopesAtRisk(tight, '2026-03', '2026-03-10')).toEqual([
      // $110 of $120 in ten days: $341 for the month, empty on the 11th.
      { categoryId: 'c-groceries', budgeted: 12_000, spent: 11_000, projected: 34_100, projectedLeft: -22_100, runsOutOn: '2026-03-11' },
      { categoryId: 'c-dining', budgeted: 5_000, spent: 3_000, projected: 9_300, projectedLeft: -4_300, runsOutOn: '2026-03-17' },
    ]);
  });

  it('leaves out envelopes on track, overspent ones and months not running', () => {
    expect(envelopesAtRisk(march(), '2026-03', '2026-03-10')).toEqual([]);
    const overspent = { ...march(), assignments: { '2026-03': { 'c-groceries': 1_000 } } };
    // Groceries is already below zero and dining had nothing in it.
    expect(envelopesAtRisk(overspent, '2026-03', '2026-03-10')).toEqual([]);
    expect(envelopesAtRisk(march(), '2026-02', '2026-03-10')).toEqual([]);
    expect(envelopesAtRisk(march(), '2026-04', '2026-03-10')).toEqual([]);
  });
});

describe('calendar helpers', () => {
  it('shades days in quarters of the busiest day', () => {
    expect([0, 1, 25, 26, 75, 76, 100].map((spent) => intensity(spent, 100))).toEqual([0, 1, 1, 2, 3, 4, 4]);
    expect(intensity(-50, 100)).toBe(0);
    expect(intensity(50, 0)).toBe(0);
  });

  it('averages each weekday over the days so far', () => {
    // March 1, 2026 is a Sunday; ten days take in two Sundays, Mondays and Tuesdays.
    const rows = weekdayAverages(march(), '2026-03', '2026-03-10');
    expect(rows.map((row) => row.count)).toEqual([2, 2, 1, 1, 1, 1, 2]);
    expect(rows[0]).toEqual({ spent: 5_000, count: 2, average: 2_500 });
    expect(rows[3].average).toBe(10_000);
    expect(rows[4].average).toBe(-1_000);
  });
});
