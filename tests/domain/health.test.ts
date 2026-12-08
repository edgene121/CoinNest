import { ageOfMoney, averageAge, debtRatio, formatTenths, paymentAges, runway, savingsRates } from '../../src/domain/health';
import { expense, income, makeLedger, transfer } from '../helpers';

function paychecks() {
  return makeLedger({
    transactions: [
      income('2026-01-01', 100_000),
      expense('2026-01-11', 30_000),
      income('2026-02-01', 100_000),
      transfer('2026-02-05', 50_000, 'bank', 'save'),
      expense('2026-02-11', 100_000),
      expense('2026-02-11', 200_000, 'c-rent', 'card'),
      // Not yet happened.
      expense('2026-03-01', 1_000),
    ],
  });
}

describe('age of money', () => {
  it('takes each payment from the oldest money first', () => {
    const ages = paymentAges(paychecks(), '2026-02-20');
    expect(ages).toEqual([
      { date: '2026-01-11', amount: 30_000, days: 10, uncovered: 0 },
      // $700 from January 1 (41 days) and $300 from February 1 (10 days).
      { date: '2026-02-11', amount: 100_000, days: 32, uncovered: 0 },
      // The last $700 of February's pay, and $1,300 spent on credit at zero days.
      { date: '2026-02-11', amount: 200_000, days: 4, uncovered: 130_000 },
    ]);
  });

  it('weights the recent payments by amount', () => {
    const ages = paymentAges(paychecks(), '2026-02-20');
    expect(averageAge(ages)).toBe(13);
    expect(averageAge(ages, 1)).toBe(4);
    expect(averageAge([])).toBeNull();
  });

  it('spends money that arrives the same day first, and counts opening balances', () => {
    const ledger = makeLedger({ transactions: [income('2026-03-01', 5_000), expense('2026-03-01', 5_000)] });
    expect(paymentAges(ledger, '2026-03-31')).toEqual([{ date: '2026-03-01', amount: 5_000, days: 0, uncovered: 0 }]);
    const opened = makeLedger({ transactions: [expense('2026-01-31', 10_000)] });
    opened.accounts[0] = { ...opened.accounts[0], openingBalance: 50_000 };
    expect(paymentAges(opened, '2026-03-31')[0]).toMatchObject({ days: 30, uncovered: 0 });
  });

  it('follows the age month by month', () => {
    expect(ageOfMoney(paychecks(), '2026-02-20', 3)).toEqual({
      days: 13,
      history: [
        { month: '2025-12', days: null },
        { month: '2026-01', days: 10 },
        { month: '2026-02', days: 13 },
      ],
      onCredit: 1,
    });
  });
});

function spender() {
  return makeLedger({
    transactions: [
      income('2026-01-01', 900_000),
      expense('2026-01-10', 100_000),
      expense('2026-02-10', 200_000),
      expense('2026-03-10', 300_000),
      expense('2026-03-12', 50_000, 'c-dining', 'card'),
      // The running month is not part of the average.
      expense('2026-04-02', 10_000),
    ],
  });
}

describe('runway and debt', () => {
  it('divides the liquid accounts by the average of the last full months', () => {
    expect(runway(spender(), '2026-04-10')).toEqual({ liquid: 290_000, monthlySpending: 216_666, months: 3, tenths: 13 });
    // Only months since the budget began count.
    expect(runway(spender(), '2026-03-10')).toEqual({ liquid: 300_000, monthlySpending: 150_000, months: 2, tenths: 20 });
    expect(runway(spender(), '2026-01-20')).toMatchObject({ months: 0, monthlySpending: 0, tenths: null });
    expect(formatTenths(13)).toBe('1.3');
    expect(formatTenths(40)).toBe('4.0');
  });

  it('has no runway without spending, and none below zero', () => {
    expect(runway(makeLedger({ transactions: [income('2026-01-01', 1_000)] }), '2026-04-10').tenths).toBeNull();
    const overdrawn = makeLedger({ transactions: [expense('2026-03-01', 1_000)] });
    expect(runway(overdrawn, '2026-04-10')).toMatchObject({ liquid: -1_000, tenths: 0 });
  });

  it('sets debts against assets', () => {
    expect(debtRatio(spender(), '2026-04-10')).toEqual({ assets: 290_000, debts: 50_000, ratio: 1_724 });
    expect(debtRatio(makeLedger(), '2026-04-10')).toEqual({ assets: 0, debts: 0, ratio: null });
  });

  it('gives the savings rate of each full month', () => {
    expect(savingsRates(spender(), '2026-04-10', 3)).toEqual([
      { month: '2026-01', net: 800_000, rate: 8_889 },
      { month: '2026-02', net: -200_000, rate: null },
      { month: '2026-03', net: -350_000, rate: null },
    ]);
  });
});
