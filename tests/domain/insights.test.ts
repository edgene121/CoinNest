import { addRecurring } from '../../src/domain/ledger';
import { Transaction } from '../../src/domain/model';
import { parseCsv } from '../../src/domain/import/csv';
import { unusualCategories, unusualTransactions } from '../../src/domain/insights/anomalies';
import { compareMonths } from '../../src/domain/insights/compare';
import { cashFlowCsv, comparisonCsv, csvAmount, safeText, subscriptionsCsv, transactionsCsv } from '../../src/domain/insights/export';
import { median, medianDeviation, robustScore } from '../../src/domain/insights/stats';
import { detectSubscriptions, recurringFor, yearlyTotal } from '../../src/domain/insights/subscriptions';
import { expense, income, makeLedger } from '../helpers';

const TODAY = '2026-03-15';
const paid = (date: string, amount: number, payee: string, categoryId = 'c-entertainment', accountId = 'card'): Transaction => ({
  ...expense(date, amount, categoryId, accountId),
  payee,
});

describe('statistics', () => {
  it('finds the middle and the spread without being thrown by one outlier', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
    expect(medianDeviation([1, 2, 3, 4, 100])).toBe(1);
    expect(robustScore(10, [1, 2, 3, 4, 100])).toBeCloseTo(4.72, 2);
    expect(robustScore(5, [5, 5, 5])).toBe(0);
    expect(robustScore(6, [5, 5, 5])).toBe(Infinity);
  });
});

describe('month comparison', () => {
  const ledger = makeLedger({
    transactions: [
      income('2026-02-01', 300_000),
      expense('2026-02-05', 20_000),
      expense('2026-02-08', 5_000, 'c-dining'),
      expense('2026-02-20', 10_000),
      income('2026-03-01', 300_000),
      expense('2026-03-05', 25_000),
      expense('2026-03-12', 8_000, 'c-dining'),
      expense('2026-03-20', 9_000),
    ],
  });

  it('compares a running month with the same days of the month before', () => {
    expect(compareMonths(ledger, '2026-03', TODAY)).toEqual({
      month: '2026-03',
      previousMonth: '2026-02',
      throughDay: 15,
      income: { current: 300_000, previous: 300_000 },
      spending: { current: 33_000, previous: 25_000 },
      savingsRate: { current: 8900, previous: 9167 },
      categories: [
        { categoryId: 'c-groceries', current: 25_000, previous: 20_000, average: 10_000, change: 5_000 },
        { categoryId: 'c-dining', current: 8_000, previous: 5_000, average: 1_667, change: 3_000 },
      ],
    });
  });

  it('compares whole months once they are over', () => {
    const february = compareMonths(ledger, '2026-02', TODAY);
    expect(february).not.toHaveProperty('throughDay');
    expect(february.spending).toEqual({ current: 35_000, previous: 0 });
    expect(february.savingsRate.previous).toBeNull();
  });

  it('exports the comparison', () => {
    const rows = parseCsv(comparisonCsv(ledger, compareMonths(ledger, '2026-03', TODAY)), ',');
    expect(rows.slice(0, 4)).toEqual([
      ['Category', '2026-03', '2026-02', 'Change', 'Three-month average'],
      ['Income', '3000.00', '3000.00', '0.00', ''],
      ['Spending', '330.00', '250.00', '80.00', ''],
      ['Groceries', '250.00', '200.00', '50.00', '100.00'],
    ]);
  });
});

describe('unusual spending', () => {
  const MONTHS = ['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02'];
  const monthly = (category: string, amounts: number[]) => amounts.map((amount, index) => expense(`${MONTHS[index]}-10`, amount, category));

  it('flags envelopes far above their usual month and new spending', () => {
    const ledger = makeLedger({
      transactions: [
        ...monthly('c-groceries', [20_000, 21_000, 19_000, 20_000, 22_000, 20_000]),
        ...monthly('c-dining', [5_000, 5_000, 5_000, 5_000, 5_000, 5_000]),
        ...monthly('c-transport', [3_000, 3_000, 3_000, 3_000, 3_000, 3_000]),
        expense('2026-03-10', 60_000),
        expense('2026-03-10', 5_500, 'c-dining'),
        expense('2026-03-10', 4_000, 'c-transport'),
        expense('2026-03-10', 10_000, 'c-gifts'),
      ],
    });
    expect(unusualCategories(ledger, '2026-03')).toEqual([
      { categoryId: 'c-groceries', month: '2026-03', spent: 60_000, typical: 20_000, history: [20_000, 21_000, 19_000, 20_000, 22_000, 20_000], isNew: false },
      { categoryId: 'c-gifts', month: '2026-03', spent: 10_000, typical: 0, history: [0, 0, 0, 0, 0, 0], isNew: true },
    ]);
  });

  it('waits for three months of history', () => {
    const ledger = makeLedger({ transactions: [expense('2026-01-10', 1_000), expense('2026-03-10', 90_000)] });
    expect(unusualCategories(ledger, '2026-03')).toEqual([]);
  });

  it('flags a bill far above usual and the same charge twice', () => {
    const ledger = makeLedger({
      transactions: [
        paid('2025-11-10', 8_000, 'Power Co', 'c-utilities', 'bank'),
        paid('2025-12-10', 8_500, 'Power Co', 'c-utilities', 'bank'),
        paid('2026-01-10', 7_900, 'Power Co', 'c-utilities', 'bank'),
        paid('2026-02-10', 8_200, 'Power Co', 'c-utilities', 'bank'),
        paid('2026-03-10', 30_000, 'POWER CO', 'c-utilities', 'bank'),
        paid('2026-03-02', 450, 'Cafe', 'c-dining'),
        paid('2026-03-03', 450, 'Cafe', 'c-dining'),
        paid('2026-03-09', 450, 'Cafe', 'c-dining'),
      ],
    });
    const found = unusualTransactions(ledger, '2026-03-01', '2026-03-31');
    expect(found.map((item) => [item.transaction.date, item.transaction.payee, item.flag])).toEqual([
      ['2026-03-10', 'POWER CO', { kind: 'payee', typical: 8_100 }],
      ['2026-03-03', 'Cafe', { kind: 'repeat', otherId: ledger.transactions[5].id }],
    ]);
  });
});

describe('subscriptions', () => {
  const netflix = ['2025-10-15', '2025-11-15', '2025-12-15', '2026-01-15', '2026-02-15', '2026-03-15'].map((date, index) =>
    paid(date, index === 5 ? 1_799 : 1_549, 'NETFLIX.COM 1234'),
  );
  const ledger = makeLedger({
    transactions: [
      ...netflix,
      ...['2026-02-20', '2026-02-27', '2026-03-06', '2026-03-13'].map((date) => paid(date, 1_000, 'City Gym', 'c-health', 'bank')),
      paid('2024-04-01', 50_000, 'Home insurance', 'c-insurance', 'bank'),
      paid('2025-04-01', 50_000, 'Home insurance', 'c-insurance', 'bank'),
      ...['2025-08-05', '2025-09-05', '2025-10-05'].map((date) => paid(date, 300, 'Old app')),
      ...['2026-03-01', '2026-03-04', '2026-03-20'].map((date) => paid(date, 2_000, 'Grocer', 'c-groceries')),
      paid('2026-02-01', 9_999, 'NETFLIX.COM 1234'),
    ],
  });

  it('recognizes cadences, price changes and payments that stopped', () => {
    const found = detectSubscriptions(ledger, TODAY);
    expect(found.map((item) => [item.payee, item.cadence, item.amount, item.next, item.yearly, item.active])).toEqual([
      ['City Gym', 'weekly', 1_000, '2026-03-20', 52_000, true],
      ['Home insurance', 'yearly', 50_000, '2026-04-01', 50_000, true],
      ['NETFLIX.COM 1234', 'monthly', 1_799, '2026-04-15', 21_588, true],
      ['Old app', 'monthly', 300, '2025-11-05', 3_600, false],
    ]);
    expect(found[2]).toMatchObject({ previousAmount: 1_549, count: 6, first: '2025-10-15', categoryId: 'c-entertainment' });
    expect(found[2].transactionIds).toHaveLength(6);
    expect(yearlyTotal(found)).toBe(123_588);
  });

  it('turns a subscription into a recurring rule and then knows it is tracked', () => {
    const netflixFound = detectSubscriptions(ledger, TODAY).find((item) => item.cadence === 'monthly' && item.active)!;
    const draft = recurringFor(ledger, netflixFound);
    expect(draft).toEqual({
      template: { kind: 'expense', amount: 1_799, accountId: 'card', categoryId: 'c-entertainment', payee: 'NETFLIX.COM 1234', note: '' },
      frequency: { kind: 'monthly', every: 1, day: 15 },
      start: '2026-04-15',
    });
    const tracked = addRecurring(ledger, draft, 'r-netflix');
    expect(detectSubscriptions(tracked, TODAY).find((item) => item.payee.startsWith('NETFLIX'))!.ruleId).toBe('r-netflix');
    const ended = { ...tracked, recurring: [{ ...tracked.recurring[0], end: '2026-03-01' }] };
    expect(detectSubscriptions(ended, TODAY).find((item) => item.payee.startsWith('NETFLIX'))).not.toHaveProperty('ruleId');
    tracked.transactions = tracked.transactions.map((item) => (item.id === netflixFound.transactionIds[5] ? { ...item, recurringId: 'r-netflix' } : item));
    expect(detectSubscriptions(tracked, TODAY).find((item) => item.payee.startsWith('NETFLIX'))!.ruleId).toBe('r-netflix');
  });

  it('exports them', () => {
    const rows = parseCsv(subscriptionsCsv(ledger, detectSubscriptions(ledger, TODAY)), ',');
    expect(rows[0]).toEqual(['Payee', 'Every', 'Amount', 'Currency', 'Last paid', 'Next', 'Yearly', 'Active', 'Tracked by a rule']);
    expect(rows[3]).toEqual(['NETFLIX.COM 1234', 'monthly', '17.99', 'USD', '2026-03-15', '2026-04-15', '215.88', 'yes', 'no']);
  });
});

describe('CSV export', () => {
  it('writes amounts in each currency precision and defuses formulas', () => {
    expect(csvAmount(-1250, 'USD')).toBe('-12.50');
    expect(csvAmount(1500, 'JPY')).toBe('1500');
    expect(() => csvAmount(1, 'XXX')).toThrow();
    expect(safeText('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`);
    expect(safeText('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(safeText('Shop')).toBe('Shop');
  });

  it('writes one row per split part', () => {
    const ledger = makeLedger({
      transactions: [
        {
          ...paid('2026-03-02', 10_000, '=cmd'),
          categoryId: undefined,
          splits: [
            { categoryId: 'c-groceries', amount: 7_000, note: '' },
            { categoryId: 'c-household', amount: 3_000, note: 'bulbs' },
          ],
          tags: ['home'],
          status: 'cleared',
        },
        { id: 'tr', kind: 'transfer', date: '2026-03-03', amount: 500, accountId: 'bank', toAccountId: 'save', payee: '', note: '' },
      ],
    });
    expect(parseCsv(transactionsCsv(ledger, ledger.transactions), ',')).toEqual([
      ['Date', 'Kind', 'Account', 'To account', 'Category', 'Payee', 'Note', 'Amount', 'Currency', 'Received', 'Tags', 'Status'],
      ['2026-03-02', 'expense', 'Visa', '', 'Groceries', "'=cmd", '', '-70.00', 'USD', '', 'home', 'cleared'],
      ['2026-03-02', 'expense', 'Visa', '', 'Household', "'=cmd", 'bulbs', '-30.00', 'USD', '', 'home', 'cleared'],
      ['2026-03-03', 'transfer', 'Checking', 'Savings', '', '', '', '5.00', 'USD', '', '', ''],
    ]);
    expect(cashFlowCsv(ledger, '2026-03', '2026-03')).toBe('Month,Income,Spending,Net\r\n2026-03,0.00,100.00,-100.00\r\n');
  });
});
