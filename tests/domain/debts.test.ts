import {
  amortize,
  extraPaymentEffect,
  formatRate,
  levelPayment,
  monthlyInterest,
  parseRate,
  payoffMonths,
} from '../../src/domain/debts/amortization';
import { addDebt, debtBalance, debtError, deleteDebt, editDebt, loanStatus, planDebts } from '../../src/domain/debts/debts';
import { PlanDebt, compareStrategies, minimumsOnly, planPayoff, targetOrder } from '../../src/domain/debts/strategies';
import { deleteAccountError } from '../../src/domain/ledger';
import { Debt } from '../../src/domain/model';
import { expense, makeLedger, seededRandom, transfer } from '../helpers';

describe('interest and payments', () => {
  it('rounds monthly interest half up, exactly, even for huge balances', () => {
    expect(monthlyInterest(100000, 1200)).toBe(1000);
    expect(monthlyInterest(12345, 1999)).toBe(206); // 205.647…
    expect(monthlyInterest(6, 1000)).toBe(0); // 0.05 rounds down
    expect(monthlyInterest(60, 1000)).toBe(1); // 0.5 rounds up
    expect(monthlyInterest(1_000_000_000_000, 99_999)).toBe(833_325_000_000);
    expect(monthlyInterest(0, 1000)).toBe(0);
    expect(monthlyInterest(5000, 0)).toBe(0);
  });

  it('matches the textbook payment, rounded up to the next cent', () => {
    // $200,000 over 30 years at 6% is $1,199.101… a month; $1,199.10 would leave a few cents after 360 months.
    expect(levelPayment(20_000_000, 600, 360)).toBe(119_911);
    expect(payoffMonths(20_000_000, 600, 119_910)).toBe(361);
    // $25,000 over 5 years at 4.5% is $466.08.
    expect(levelPayment(2_500_000, 450, 60)).toBe(46_608);
  });

  it('splits interest-free loans evenly, rounding up', () => {
    expect(levelPayment(100_000, 0, 3)).toBe(33_334);
    expect(levelPayment(0, 500, 12)).toBe(0);
    expect(() => levelPayment(1000, 500, 0)).toThrow();
  });

  it('always repays within the term and never with a smaller payment', () => {
    const random = seededRandom(9);
    for (let i = 0; i < 60; i++) {
      const principal = random.int(10_000, 50_000_000);
      const apr = random.int(0, 3000);
      const months = random.int(1, 360);
      const payment = levelPayment(principal, apr, months);
      expect(payoffMonths(principal, apr, payment)).toBeLessThanOrEqual(months);
      if (payment > 1) expect(payoffMonths(principal, apr, payment - 1)).toBeGreaterThan(months);
    }
  });

  it('knows when a payment never catches up with interest', () => {
    expect(payoffMonths(100_000, 2400, 2000)).toBe(Infinity);
    expect(payoffMonths(100_000, 2400, 2001)).toBeLessThan(Infinity);
  });

  it('reads and writes rates', () => {
    expect(parseRate('5.49')).toBe(549);
    expect(parseRate('5,5%')).toBe(550);
    expect(parseRate(' 12 ')).toBe(1200);
    expect(parseRate('0')).toBe(0);
    expect(parseRate('5.499')).toBeNull();
    expect(parseRate('-1')).toBeNull();
    expect(parseRate('1001')).toBeNull();
    expect(formatRate(549)).toBe('5.49%');
    expect(formatRate(550)).toBe('5.5%');
    expect(formatRate(1200)).toBe('12%');
  });
});

describe('amortization schedules', () => {
  it('repays the principal exactly, with a smaller last payment', () => {
    const payment = levelPayment(2_500_000, 450, 60);
    const schedule = amortize(2_500_000, 450, payment, '2026-01');
    if (!schedule.ok) throw new Error(schedule.error);
    expect(schedule.rows).toHaveLength(60);
    expect(schedule.rows[0]).toEqual({ number: 1, month: '2026-01', payment: 46_608, interest: 9375, principal: 37_233, extra: 0, balance: 2_462_767 });
    const last = schedule.rows[59];
    expect(last.balance).toBe(0);
    expect(last.month).toBe('2030-12');
    expect(last.payment).toBeLessThanOrEqual(payment);
    expect(schedule.rows.reduce((sum, row) => sum + row.principal, 0)).toBe(2_500_000);
    expect(schedule.totalPaid).toBe(2_500_000 + schedule.totalInterest);
    expect(schedule.payoffMonth).toBe('2030-12');
  });

  it('applies monthly extras and lump sums, never overpaying', () => {
    const schedule = amortize(100_000, 1200, 10_000, '2026-01', { extraMonthly: 5000, lumpSums: { '2026-03': 50_000 } });
    if (!schedule.ok) throw new Error(schedule.error);
    expect(schedule.rows.map((row) => [row.month, row.payment, row.extra, row.balance])).toEqual([
      ['2026-01', 10_000, 5000, 86_000],
      ['2026-02', 10_000, 5000, 71_860],
      ['2026-03', 10_000, 55_000, 7579],
      // Only what is owed is paid in the last month.
      ['2026-04', 7655, 0, 0],
    ]);
  });

  it('measures what extra payments save', () => {
    const payment = levelPayment(20_000_000, 600, 360);
    const effect = extraPaymentEffect(20_000_000, 600, payment, '2026-01', { extraMonthly: 20_000 })!;
    expect(effect.monthsSaved).toBeGreaterThan(80);
    expect(effect.interestSaved).toBeGreaterThan(5_000_000);
    expect(effect.payoffMonth < '2055-12').toBe(true);
  });

  it('refuses schedules that never end', () => {
    expect(amortize(100_000, 2400, 2000, '2026-01')).toEqual({
      ok: false,
      error: 'The payment does not cover the interest, so the balance would never go down.',
    });
    expect(amortize(0, 500, 100, '2026-01').ok).toBe(false);
    expect(amortize(1_000_000, 0, 1, '2026-01', { limit: 24 })).toEqual({ ok: false, error: 'The loan would take more than 2 years to repay.' });
  });
});

describe('payoff strategies', () => {
  const debts: PlanDebt[] = [
    { id: 'card', balance: 500_000, aprBps: 2499, minimum: 15_000 },
    { id: 'store', balance: 80_000, aprBps: 1500, minimum: 4000 },
    { id: 'car', balance: 1_200_000, aprBps: 590, minimum: 30_000 },
  ];

  it('orders targets by balance or by rate', () => {
    expect(targetOrder(debts, 'snowball')).toEqual(['store', 'card', 'car']);
    expect(targetOrder(debts, 'avalanche')).toEqual(['card', 'store', 'car']);
  });

  it('pays minimums, sends the rest to the target and rolls freed minimums over', () => {
    const plan = planPayoff(debts, 79_000, '2026-01', 'snowball');
    if (!plan.ok) throw new Error(plan.error);
    // Month one: minimums 49,000 plus 30,000 extra to the store card.
    expect(plan.months[0].payments).toEqual({ card: 15_000, store: 34_000, car: 30_000 });
    const store = plan.outcomes.find((outcome) => outcome.id === 'store')!;
    expect(store.paidOffIn).toBe('2026-03');
    // After the store card is gone its minimum goes to the next target.
    expect(plan.months[3].payments.card).toBe(49_000);
    expect(plan.months.every((month) => Object.values(month.payments).reduce((a, b) => a + b, 0) <= 79_000)).toBe(true);
    const last = plan.months[plan.months.length - 1];
    expect(Object.values(last.balances)).toEqual([0, 0, 0]);
    expect(plan.totalPaid).toBe(500_000 + 80_000 + 1_200_000 + plan.totalInterest);
  });

  it('finds the avalanche never costs more interest than the snowball', () => {
    const random = seededRandom(4);
    for (let i = 0; i < 40; i++) {
      const set: PlanDebt[] = Array.from({ length: random.int(2, 5) }, (_, index) => ({
        id: `d${index}`,
        balance: random.int(10_000, 2_000_000),
        aprBps: random.int(0, 3000),
        minimum: random.int(2_000, 40_000),
      }));
      const budget = set.reduce((sum, debt) => sum + debt.minimum, 0) + random.int(0, 100_000);
      const comparison = compareStrategies(set, budget, '2026-01');
      if (!comparison.snowball.ok || !comparison.avalanche.ok) continue;
      expect(comparison.avalanche.totalInterest).toBeLessThanOrEqual(comparison.snowball.totalInterest);
      expect(comparison.avalancheSaves).toBe(comparison.snowball.totalInterest - comparison.avalanche.totalInterest);
    }
  });

  it('compares with paying minimums only', () => {
    const comparison = compareStrategies(debts, 100_000, '2026-01');
    const only = minimumsOnly(debts, '2026-01');
    expect(comparison.minimumsOnly).toEqual(only);
    if (!only.ok || !comparison.avalanche.ok) throw new Error('expected plans');
    expect(only.totalInterest).toBeGreaterThan(comparison.avalanche.totalInterest);
    expect(only.debtFreeIn > comparison.avalanche.debtFreeIn).toBe(true);
  });

  it('follows a custom order', () => {
    const plan = planPayoff(debts, 79_000, '2026-01', 'custom', ['car']);
    if (!plan.ok) throw new Error(plan.error);
    expect(plan.order).toEqual(['car', 'card', 'store']);
    expect(plan.months[0].payments.car).toBe(60_000);
  });

  it('explains plans that cannot work', () => {
    expect(planPayoff(debts, 40_000, '2026-01', 'avalanche')).toEqual({ ok: false, error: 'The monthly amount does not cover the minimum payments.' });
    expect(planPayoff([], 40_000, '2026-01', 'avalanche')).toEqual({ ok: false, error: 'There are no balances to pay off.' });
    const hopeless = [{ id: 'x', balance: 1_000_000, aprBps: 3000, minimum: 1000 }];
    expect(planPayoff(hopeless, 1000, '2026-01', 'avalanche').ok).toBe(false);
  });
});

describe('debts in the ledger', () => {
  const card: Omit<Debt, 'id'> = { name: 'Visa', aprBps: 2199, minimum: 2500, accountId: 'card' };

  it('follows a linked account or a balance entered by hand', () => {
    let ledger = makeLedger({ transactions: [expense('2026-01-03', 40_000, 'c-dining', 'card'), transfer('2026-01-20', 10_000, 'bank', 'card')] });
    ledger = addDebt(ledger, card, 'd1');
    ledger = addDebt(ledger, { name: 'Family loan', aprBps: 0, minimum: 5000, balance: 100_000 }, 'd2');
    expect(debtBalance(ledger, ledger.debts[0])).toBe(30_000);
    expect(planDebts(ledger)).toEqual([
      { id: 'd1', balance: 30_000, aprBps: 2199, minimum: 2500 },
      { id: 'd2', balance: 100_000, aprBps: 0, minimum: 5000 },
    ]);
    // An account in credit owes nothing.
    ledger.transactions.push(transfer('2026-01-21', 50_000, 'bank', 'card'));
    expect(debtBalance(ledger, ledger.debts[0])).toBe(0);
    expect(deleteAccountError(ledger, 'card')).not.toBeNull();
    ledger = editDebt(ledger, 'd1', { ...card, minimum: 3000 });
    expect(ledger.debts[0].minimum).toBe(3000);
    expect(deleteDebt(ledger, 'd1').debts.map((debt) => debt.id)).toEqual(['d2']);
  });

  it('validates drafts', () => {
    const ledger = addDebt(makeLedger(), card, 'd1');
    expect(debtError(ledger, { ...card, name: 'Second' })).toBe('Another debt already follows that account.');
    expect(debtError(ledger, { ...card, accountId: undefined })).toBe('Enter what is owed.');
    expect(debtError(ledger, { ...card, balance: 5 }, 'd1')).toMatch(/not both/);
    expect(debtError(ledger, { ...card, minimum: 0 }, 'd1')).toMatch(/minimum/);
    expect(debtError(ledger, { ...card, aprBps: 100_001 }, 'd1')).toMatch(/rate/);
    expect(debtError(ledger, { ...card, loan: { principal: 1000, termMonths: 0, firstPayment: '2026-01' } }, 'd1')).toMatch(/term/);
  });

  it('compares an installment loan with its schedule', () => {
    const terms = { principal: 1_200_000, termMonths: 12, firstPayment: '2026-01' };
    let ledger = makeLedger();
    ledger.accounts.push({ id: 'loan', name: 'Car loan', kind: 'loan', openingBalance: -1_200_000, openedOn: '2026-01-01', closed: false });
    ledger = addDebt(ledger, { name: 'Car', aprBps: 0, minimum: 100_000, accountId: 'loan', loan: terms }, 'd');
    ledger.transactions.push(transfer('2026-01-15', 100_000, 'bank', 'loan'), transfer('2026-02-15', 150_000, 'bank', 'loan'));
    expect(loanStatus(ledger, ledger.debts[0], '2026-03')).toEqual({
      scheduledBalance: 1_000_000,
      ahead: 50_000,
      paymentsMade: 2,
      paymentsLeft: 10,
    });
    expect(loanStatus(ledger, ledger.debts[0], '2025-12')?.scheduledBalance).toBe(1_200_000);
  });
});
