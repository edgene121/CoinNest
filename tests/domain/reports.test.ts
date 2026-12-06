import { computeBudget, setAssignment } from '../../src/domain/budget';
import { GOAL_STATUS_LABELS, goalError, goalProgress, goalShortfalls } from '../../src/domain/goals';
import { SavingsGoal } from '../../src/domain/model';
import { cashFlow, netWorthSeries, spendingByCategory, summarizeCashFlow, trailingMonths } from '../../src/domain/reports';
import { expense, income, makeLedger, transfer } from '../helpers';

describe('spending by category', () => {
  const ledger = makeLedger({
    transactions: [
      expense('2026-03-01', 30000, 'c-rent'),
      expense('2026-03-04', 10000),
      expense('2026-03-09', 5000),
      income('2026-03-10', 5000, 'c-groceries'),
      expense('2026-03-15', 2000, 'c-dining'),
      income('2026-03-15', 3000, 'c-dining'),
      expense('2026-04-01', 99999, 'c-rent'),
      income('2026-03-01', 500000),
      transfer('2026-03-02', 10000, 'bank', 'save'),
    ],
  });

  it('nets refunds, drops categories with no net spending and sorts largest first', () => {
    expect(spendingByCategory(ledger, '2026-03')).toEqual([
      { categoryId: 'c-rent', spent: 30000, share: 7500 },
      { categoryId: 'c-groceries', spent: 10000, share: 2500 },
    ]);
  });

  it('gives shares that add up to exactly 100%', () => {
    const three = makeLedger({
      transactions: [expense('2026-03-01', 100, 'c-rent'), expense('2026-03-01', 100), expense('2026-03-01', 100, 'c-dining')],
    });
    const shares = spendingByCategory(three, '2026-03').map((row) => row.share);
    expect(shares).toEqual([3334, 3333, 3333]);
  });

  it('is empty for a month without spending', () => {
    expect(spendingByCategory(ledger, '2026-01')).toEqual([]);
  });
});

describe('income and spending trend', () => {
  const ledger = makeLedger({
    transactions: [
      income('2026-01-05', 300000),
      expense('2026-01-06', 120000, 'c-rent'),
      income('2026-01-07', 2000, 'c-rent'),
      transfer('2026-01-08', 50000, 'bank', 'save'),
      income('2026-03-05', 310000),
      expense('2026-03-06', 400000, 'c-vacation', 'card'),
    ],
  });

  it('lists every month, including empty ones', () => {
    expect(cashFlow(ledger, '2026-01', '2026-03')).toEqual([
      { month: '2026-01', income: 300000, spending: 118000, net: 182000 },
      { month: '2026-02', income: 0, spending: 0, net: 0 },
      { month: '2026-03', income: 310000, spending: 400000, net: -90000 },
    ]);
  });

  it('summarizes averages and the savings rate', () => {
    expect(summarizeCashFlow(cashFlow(ledger, '2026-01', '2026-03'))).toEqual({
      income: 610000,
      spending: 518000,
      net: 92000,
      averageIncome: 203333,
      averageSpending: 172666,
      savingsRate: 1508,
    });
    expect(summarizeCashFlow([]).savingsRate).toBeNull();
  });

  it('counts back whole months', () => {
    expect(trailingMonths('2026-02', 6)).toEqual({ from: '2025-09', to: '2026-02' });
  });
});

describe('net worth', () => {
  it('tracks assets and debts at each month end', () => {
    const ledger = makeLedger({
      transactions: [
        income('2026-01-31', 100000),
        expense('2026-02-01', 30000, 'c-dining', 'card'),
        transfer('2026-02-10', 20000, 'bank', 'card'),
        transfer('2026-03-01', 50000, 'bank', 'save'),
      ],
    });
    ledger.accounts.push({ id: 'late', name: 'Wallet', kind: 'cash', openingBalance: 7000, openedOn: '2026-03-15', closed: false });
    expect(netWorthSeries(ledger, '2025-12', '2026-03')).toEqual([
      { month: '2025-12', assets: 0, debts: 0, netWorth: 0 },
      { month: '2026-01', assets: 100000, debts: 0, netWorth: 100000 },
      { month: '2026-02', assets: 80000, debts: 10000, netWorth: 70000 },
      { month: '2026-03', assets: 87000, debts: 10000, netWorth: 77000 },
    ]);
  });
});

describe('savings goals', () => {
  const goal: SavingsGoal = { id: 'g', name: 'Trip', target: 120000, targetMonth: '2026-06', categoryId: 'c-vacation' };
  const ledgerWith = (assignments: Record<string, number>) => {
    let ledger = makeLedger({ transactions: [income('2026-01-01', 1000000)], goals: [goal] });
    for (const [month, amount] of Object.entries(assignments)) ledger = setAssignment(ledger, month, 'c-vacation', amount);
    return ledger;
  };

  it('spreads the remaining amount over the months left, this one included', () => {
    const progress = goalProgress(goal, computeBudget(ledgerWith({}), '2026-01'));
    expect(progress).toMatchObject({ saved: 0, remaining: 120000, monthsLeft: 6, monthlyNeeded: 20000, neededThisMonth: 20000, status: 'behind' });
  });

  it('becomes on track once this month’s share is assigned, without moving the target', () => {
    const progress = goalProgress(goal, computeBudget(ledgerWith({ '2026-01': 20000 }), '2026-01'));
    expect(progress).toMatchObject({ saved: 20000, monthlyNeeded: 20000, neededThisMonth: 0, status: 'on-track' });
    const partly = goalProgress(goal, computeBudget(ledgerWith({ '2026-01': 5000 }), '2026-01'));
    expect(partly.neededThisMonth).toBe(15000);
  });

  it('asks for more after a month was skipped, rounding up to whole cents', () => {
    const progress = goalProgress(goal, computeBudget(ledgerWith({ '2026-01': 20000 }), '2026-03'));
    // 100,000 left over 4 months.
    expect(progress).toMatchObject({ monthsLeft: 4, monthlyNeeded: 25000 });
    const odd = { ...goal, target: 100001 };
    expect(goalProgress(odd, computeBudget(ledgerWith({}), '2026-04')).monthlyNeeded).toBe(33334);
  });

  it('counts spending from the envelope against the goal', () => {
    const ledger = ledgerWith({ '2026-01': 50000 });
    ledger.transactions.push(expense('2026-02-01', 30000, 'c-vacation'));
    expect(goalProgress(goal, computeBudget(ledger, '2026-02')).saved).toBe(20000);
  });

  it('reports reached, overdue and open goals', () => {
    expect(goalProgress(goal, computeBudget(ledgerWith({ '2026-01': 130000 }), '2026-01')).status).toBe('reached');
    const overdue = goalProgress(goal, computeBudget(ledgerWith({ '2026-01': 1000 }), '2026-07'));
    expect(overdue).toMatchObject({ status: 'overdue', neededThisMonth: 119000 });
    const open = goalProgress({ ...goal, targetMonth: undefined }, computeBudget(ledgerWith({}), '2026-01'));
    expect(open).toMatchObject({ status: 'open', monthlyNeeded: null });
    expect(GOAL_STATUS_LABELS[open.status]).toBe('No target month');
  });

  it('lists shortfalls for funding goals in one go', () => {
    const ledger = ledgerWith({});
    ledger.goals.push({ id: 'g2', name: 'Big trip', target: 600000, targetMonth: '2026-06', categoryId: 'c-vacation' });
    ledger.goals.push({ id: 'g3', name: 'Cushion', target: 3000, targetMonth: '2026-01', categoryId: 'c-emergency' });
    expect(goalShortfalls(ledger, computeBudget(ledger, '2026-01'))).toEqual([
      { categoryId: 'c-vacation', amount: 100000 },
      { categoryId: 'c-emergency', amount: 3000 },
    ]);
  });

  it('validates drafts', () => {
    const ledger = makeLedger();
    const draft = { name: 'Trip', target: 5000, categoryId: 'c-vacation' };
    expect(goalError(ledger, draft)).toBeNull();
    expect(goalError(ledger, { ...draft, name: ' ' })).toBe('Give the goal a name.');
    expect(goalError(ledger, { ...draft, target: 0 })).toBe('The target must be more than zero.');
    expect(goalError(ledger, { ...draft, targetMonth: '2026-13' })).toBe('Enter the target month as YYYY-MM.');
    expect(goalError(ledger, { ...draft, categoryId: 'c-salary' })).not.toBeNull();
  });
});
