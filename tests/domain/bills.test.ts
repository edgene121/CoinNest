import { billCalendar, billsBetween, calendarWeeks, dueSoon, payPeriods, weekdayIndex } from '../../src/domain/bills';
import { Ledger, RecurringRule } from '../../src/domain/model';
import { generateDue } from '../../src/domain/recurring';
import { expense, makeLedger } from '../helpers';

const rent: RecurringRule = {
  id: 'rent',
  template: { kind: 'expense', amount: 120_000, accountId: 'bank', categoryId: 'c-rent', payee: 'Landlord', note: '' },
  frequency: { kind: 'monthly', every: 1, day: 1 },
  start: '2026-01-01',
};
const salary: RecurringRule = {
  id: 'pay',
  template: { kind: 'income', amount: 200_000, accountId: 'bank', categoryId: 'c-salary', payee: 'Employer', note: '' },
  frequency: { kind: 'weekly', every: 2 },
  start: '2026-03-06',
};
const phone: RecurringRule = {
  id: 'phone',
  template: { kind: 'expense', amount: 4_500, accountId: 'card', categoryId: 'c-phone', payee: '', note: '' },
  frequency: { kind: 'monthly', every: 1, day: 20 },
  start: '2026-01-20',
};

function billLedger(): Ledger {
  const ledger = makeLedger({ recurring: [rent, salary, phone] });
  return generateDue(ledger, '2026-03-15').ledger;
}

describe('calendar layout', () => {
  it('knows the weekday, with Monday first', () => {
    expect(weekdayIndex('2026-03-02')).toBe(0); // a Monday
    expect(weekdayIndex('2026-03-15')).toBe(6); // a Sunday
    expect(weekdayIndex('2024-02-29')).toBe(3); // a Thursday
  });

  it('lays a month out in whole weeks', () => {
    const weeks = calendarWeeks('2026-03');
    // March 2026 starts on a Sunday and has 31 days: six rows.
    expect(weeks).toHaveLength(6);
    expect(weeks[0]).toEqual([null, null, null, null, null, null, '2026-03-01']);
    expect(weeks[5]).toEqual(['2026-03-30', '2026-03-31', null, null, null, null, null]);
    expect(calendarWeeks('2027-02')).toHaveLength(4); // starts on a Monday, 28 days
  });
});

describe('bills', () => {
  it('lists recurring bills, marking the ones already entered as paid', () => {
    const bills = billsBetween(billLedger(), '2026-03-01', '2026-03-31', '2026-03-15');
    expect(bills.map((bill) => [bill.date, bill.label, bill.paid])).toEqual([
      ['2026-03-01', 'Landlord', true],
      ['2026-03-06', 'Employer', true],
      ['2026-03-20', 'Employer', false],
      ['2026-03-20', 'Phone & internet', false],
    ]);
  });

  it('includes planned items and transactions entered ahead', () => {
    const ledger = billLedger();
    ledger.planned = [{ id: 'p1', date: '2026-03-25', kind: 'expense', amount: 30_000, accountId: 'bank', note: 'Car service' }];
    ledger.transactions.push({ ...expense('2026-03-28', 9_900, 'c-gifts'), payee: 'Gift shop' });
    ledger.transactions.push({ ...expense('2026-03-10', 500, 'c-gifts'), payee: 'Past' });
    const labels = billsBetween(ledger, '2026-03-21', '2026-03-31', '2026-03-15').map((bill) => [bill.source, bill.label]);
    expect(labels).toEqual([
      ['planned', 'Car service'],
      ['scheduled', 'Gift shop'],
    ]);
  });

  it('expects subscriptions that no rule tracks yet', () => {
    const ledger = makeLedger({
      transactions: ['2025-12-12', '2026-01-12', '2026-02-12', '2026-03-12'].map((date) => ({ ...expense(date, 1_299, 'c-entertainment', 'card'), payee: 'StreamCo' })),
    });
    const bills = billsBetween(ledger, '2026-03-01', '2026-04-30', '2026-03-15');
    expect(bills.map((bill) => [bill.date, bill.source, bill.label, bill.amount])).toEqual([['2026-04-12', 'subscription', 'StreamCo', 1_299]]);
  });

  it('adds up each day of the month in the budget currency', () => {
    const calendar = billCalendar(billLedger(), '2026-03', '2026-03-15');
    expect(calendar.get('2026-03-20')).toMatchObject({ out: 4_500, in: 200_000 });
    expect(calendar.get('2026-03-01')!.bills).toHaveLength(1);
    expect(calendar.has('2026-03-02')).toBe(false);
  });

  it('lists unpaid spending due soon', () => {
    const ledger = billLedger();
    expect(dueSoon(ledger, '2026-03-15', 3).map((bill) => bill.date)).toEqual([]);
    expect(dueSoon(ledger, '2026-03-15', 7 + 10).map((bill) => [bill.date, bill.label])).toEqual([
      ['2026-03-20', 'Phone & internet'],
      ['2026-04-01', 'Landlord'],
    ]);
  });
});

describe('pay periods', () => {
  it('groups bills between paydays', () => {
    const periods = payPeriods(billLedger(), '2026-03-15', 3);
    expect(periods.map((period) => [period.start, period.end, period.income, period.billTotal, period.left])).toEqual([
      ['2026-03-20', '2026-04-02', 200_000, 124_500, 75_500],
      ['2026-04-03', '2026-04-16', 200_000, 0, 200_000],
      ['2026-04-17', '2026-04-30', 200_000, 4_500, 195_500],
    ]);
    expect(periods[0].bills.map((bill) => bill.label)).toEqual(['Phone & internet', 'Landlord']);
  });

  it('needs recurring income to find paydays', () => {
    expect(payPeriods(makeLedger({ recurring: [rent] }), '2026-03-15')).toEqual([]);
  });
});
