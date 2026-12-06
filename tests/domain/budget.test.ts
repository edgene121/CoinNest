import {
  computeBudget,
  coverOverspending,
  moveBetween,
  repeatLastMonth,
  setAssignment,
} from '../../src/domain/budget';
import { addMonths, monthOf } from '../../src/domain/date';
import { Ledger, OverspendRule } from '../../src/domain/model';
import { balances } from '../../src/domain/transactions';
import { expense, income, makeLedger, seededRandom, transfer } from '../helpers';

const envelope = (ledger: Ledger, month: string, id: string) =>
  computeBudget(ledger, month).envelopes.find((item) => item.categoryId === id)!;

describe('to be assigned', () => {
  it('starts from income and opening balances and drops as money is assigned', () => {
    let ledger = makeLedger({ transactions: [income('2026-01-03', 300000)] });
    ledger.accounts[0] = { ...ledger.accounts[0], openingBalance: 50000 };
    expect(computeBudget(ledger, '2026-01').toBeAssigned).toBe(350000);
    expect(computeBudget(ledger, '2026-01').income).toBe(350000);

    ledger = setAssignment(ledger, '2026-01', 'c-rent', 120000);
    ledger = setAssignment(ledger, '2026-01', 'c-groceries', 40000);
    expect(computeBudget(ledger, '2026-01').toBeAssigned).toBe(190000);
  });

  it('lets a card opened in debt reduce what there is to assign', () => {
    const ledger = makeLedger({ transactions: [income('2026-01-03', 100000)] });
    ledger.accounts[1] = { ...ledger.accounts[1], openingBalance: -30000 };
    expect(computeBudget(ledger, '2026-01').toBeAssigned).toBe(70000);
  });

  it('counts income only from the month it arrives, and carries the rest forward', () => {
    let ledger = makeLedger({ transactions: [income('2026-01-03', 100000), income('2026-02-03', 100000)] });
    expect(computeBudget(ledger, '2026-01').toBeAssigned).toBe(100000);
    expect(computeBudget(ledger, '2026-02').toBeAssigned).toBe(200000);
    ledger = setAssignment(ledger, '2026-01', 'c-rent', 60000);
    expect(computeBudget(ledger, '2026-02').toBeAssigned).toBe(140000);
  });

  it('subtracts money already assigned to later months', () => {
    let ledger = makeLedger({ transactions: [income('2026-01-03', 100000)] });
    ledger = setAssignment(ledger, '2026-03', 'c-vacation', 25000);
    const january = computeBudget(ledger, '2026-01');
    expect(january.toBeAssigned).toBe(75000);
    expect(january.assignedLater).toBe(25000);
    expect(computeBudget(ledger, '2026-03').toBeAssigned).toBe(75000);
  });

  it('treats a refund as money back in the envelope, not as income', () => {
    let ledger = makeLedger({
      transactions: [income('2026-01-01', 100000), expense('2026-01-05', 8000), income('2026-01-09', 3000, 'c-groceries')],
    });
    ledger = setAssignment(ledger, '2026-01', 'c-groceries', 10000);
    const budget = computeBudget(ledger, '2026-01');
    expect(budget.toBeAssigned).toBe(90000);
    expect(envelope(ledger, '2026-01', 'c-groceries')).toMatchObject({ activity: -5000, available: 5000 });
  });

  it('ignores transfers', () => {
    const ledger = makeLedger({ transactions: [income('2026-01-01', 100000), transfer('2026-01-02', 40000, 'bank', 'save')] });
    expect(computeBudget(ledger, '2026-01').toBeAssigned).toBe(100000);
  });
});

describe('rollover', () => {
  const base = () => {
    let ledger = makeLedger({
      transactions: [income('2026-01-01', 500000), expense('2026-01-10', 15000, 'c-dining'), expense('2026-01-12', 30000)],
    });
    ledger = setAssignment(ledger, '2026-01', 'c-groceries', 40000);
    ledger = setAssignment(ledger, '2026-01', 'c-dining', 10000);
    return ledger;
  };

  it('carries unspent money into the next month', () => {
    const ledger = base();
    expect(envelope(ledger, '2026-01', 'c-groceries')).toEqual({
      categoryId: 'c-groceries',
      carried: 0,
      assigned: 40000,
      activity: -30000,
      available: 10000,
    });
    expect(envelope(ledger, '2026-02', 'c-groceries')).toMatchObject({ carried: 10000, available: 10000 });
    // Months with nothing happening keep carrying.
    expect(envelope(ledger, '2026-07', 'c-groceries')).toMatchObject({ carried: 10000, available: 10000 });
  });

  it('carries overspending into the envelope under the carry rule', () => {
    const ledger = base();
    expect(envelope(ledger, '2026-01', 'c-dining').available).toBe(-5000);
    expect(envelope(ledger, '2026-02', 'c-dining')).toMatchObject({ carried: -5000, available: -5000 });
    const february = computeBudget(ledger, '2026-02');
    expect(february.overspentLastMonth).toBe(0);
    expect(february.toBeAssigned).toBe(450000);
  });

  it('takes overspending from next month’s to be assigned under the reset rule', () => {
    const ledger = { ...base(), settings: { ...base().settings, overspend: 'reset' as OverspendRule } };
    expect(envelope(ledger, '2026-02', 'c-dining')).toMatchObject({ carried: 0, available: 0 });
    const february = computeBudget(ledger, '2026-02');
    expect(february.overspentLastMonth).toBe(5000);
    expect(february.toBeAssigned).toBe(445000);
    // January itself is not yet charged.
    expect(computeBudget(ledger, '2026-01').toBeAssigned).toBe(450000);
    // Charged once, not again each month.
    expect(computeBudget(ledger, '2026-05').toBeAssigned).toBe(445000);
    expect(computeBudget(ledger, '2026-05').overspentLastMonth).toBe(0);
  });

  it('lets assigning more cover the overspending', () => {
    const ledger = coverOverspending(base(), '2026-01');
    expect(envelope(ledger, '2026-01', 'c-dining')).toMatchObject({ assigned: 15000, available: 0 });
    expect(envelope(ledger, '2026-01', 'c-groceries').assigned).toBe(40000);
  });

  it('includes envelope totals', () => {
    expect(computeBudget(base(), '2026-01').totals).toEqual({
      carried: 0,
      assigned: 50000,
      activity: -45000,
      available: 5000,
    });
  });
});

describe('editing assignments', () => {
  it('stores only non-zero amounts', () => {
    let ledger = setAssignment(makeLedger(), '2026-01', 'c-rent', 5000);
    expect(ledger.assignments).toEqual({ '2026-01': { 'c-rent': 5000 } });
    expect(setAssignment(ledger, '2026-01', 'c-rent', 5000)).toBe(ledger);
    ledger = setAssignment(ledger, '2026-01', 'c-rent', 0);
    expect(ledger.assignments).toEqual({});
  });

  it('refuses income categories and fractional amounts', () => {
    expect(() => setAssignment(makeLedger(), '2026-01', 'c-salary', 5000)).toThrow();
    expect(() => setAssignment(makeLedger(), '2026-01', 'c-rent', 50.5)).toThrow();
  });

  it('moves money between envelopes', () => {
    let ledger = setAssignment(makeLedger(), '2026-01', 'c-rent', 5000);
    ledger = moveBetween(ledger, '2026-01', 'c-rent', 'c-dining', 2000);
    expect(ledger.assignments['2026-01']).toEqual({ 'c-rent': 3000, 'c-dining': 2000 });
  });

  it('repeats last month without overwriting what is already set', () => {
    let ledger = setAssignment(makeLedger(), '2026-01', 'c-rent', 5000);
    ledger = setAssignment(ledger, '2026-01', 'c-dining', 700);
    ledger = setAssignment(ledger, '2026-02', 'c-dining', 900);
    expect(repeatLastMonth(ledger, '2026-02').assignments['2026-02']).toEqual({ 'c-dining': 900, 'c-rent': 5000 });
  });
});

describe('the budget always balances', () => {
  it.each<OverspendRule>(['carry', 'reset'])('account balances equal envelopes + to be assigned (%s)', (rule) => {
    const random = seededRandom(rule === 'carry' ? 1 : 2);
    const spending = ['c-rent', 'c-groceries', 'c-dining', 'c-vacation'];
    for (let round = 0; round < 40; round++) {
      let ledger = makeLedger({ settings: { currency: 'USD', overspend: rule } });
      ledger.accounts[0] = { ...ledger.accounts[0], openingBalance: random.int(-50000, 50000) };
      for (let i = 0; i < 60; i++) {
        const date = `2026-${String(random.int(1, 9)).padStart(2, '0')}-${String(random.int(1, 28)).padStart(2, '0')}`;
        const account = random.pick(['bank', 'card', 'save']);
        const choice = random.int(0, 9);
        if (choice < 2) ledger.transactions.push(income(date, random.int(1, 200000), 'c-salary', account));
        else if (choice < 3) ledger.transactions.push(income(date, random.int(1, 5000), random.pick(spending), account));
        else if (choice < 4) ledger.transactions.push(transfer(date, random.int(1, 30000), 'bank', random.pick(['card', 'save'])));
        else if (choice < 7) ledger.transactions.push(expense(date, random.int(1, 40000), random.pick(spending), account));
        else ledger = setAssignment(ledger, monthOf(date), random.pick(spending), random.int(-10000, 60000));
      }
      const total = [...balances(ledger).values()].reduce((a, b) => a + b, 0);
      for (const month of ['2026-09', '2026-10', addMonths('2026-09', 14)]) {
        const budget = computeBudget(ledger, month);
        expect(budget.toBeAssigned + budget.totals.available + budget.assignedLater).toBe(total);
      }
    }
  });
});
