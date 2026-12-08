import { computeBudget, setAssignment } from '../../src/domain/budget';
import { deleteCategory } from '../../src/domain/ledger';
import { EnvelopeTarget, Ledger } from '../../src/domain/model';
import {
  applyQuickAssign,
  describeTarget,
  nextDueMonth,
  planQuickAssign,
  recentSpending,
  removeTarget,
  setTarget,
  targetError,
  targetStatuses,
  underfunded,
} from '../../src/domain/targets';
import { expense, income, makeLedger } from '../helpers';

const status = (ledger: Ledger, month: string, categoryId: string) =>
  targetStatuses(ledger, computeBudget(ledger, month)).find((item) => item.target.categoryId === categoryId)!;

const insurance: EnvelopeTarget = { categoryId: 'c-insurance', kind: 'periodic', amount: 120000, everyMonths: 12, dueMonth: '2026-06' };

describe('setting targets', () => {
  it('keeps one target per envelope and replaces it when set again', () => {
    let ledger = setTarget(makeLedger(), { categoryId: 'c-groceries', kind: 'monthly', amount: 40000 });
    ledger = setTarget(ledger, { categoryId: 'c-groceries', kind: 'refill', amount: 50000 });
    expect(ledger.targets).toEqual([{ categoryId: 'c-groceries', kind: 'refill', amount: 50000 }]);
    expect(removeTarget(ledger, 'c-groceries').targets).toEqual([]);
    expect(removeTarget(ledger, 'c-rent')).toBe(ledger);
  });

  it('drops fields that do not belong to the kind', () => {
    const ledger = setTarget(makeLedger(), { categoryId: 'c-rent', kind: 'monthly', amount: 1, everyMonths: 3, dueMonth: '2026-01' } as EnvelopeTarget);
    expect(ledger.targets[0]).toEqual({ categoryId: 'c-rent', kind: 'monthly', amount: 1 });
  });

  it('refuses income categories, zero amounts and odd bills', () => {
    const ledger = makeLedger();
    expect(targetError(ledger, { categoryId: 'c-salary', kind: 'monthly', amount: 100 })).toBe('Choose a spending category.');
    expect(targetError(ledger, { categoryId: 'c-rent', kind: 'monthly', amount: 0 })).toBe('The target must be more than zero.');
    expect(targetError(ledger, { ...insurance, everyMonths: 0 })).toMatch(/repeat every 1 to 60 months/);
    expect(targetError(ledger, { ...insurance, dueMonth: '2026-13' })).toMatch(/YYYY-MM/);
    expect(() => setTarget(ledger, { categoryId: 'gone', kind: 'refill', amount: 5 })).toThrow('Choose a spending category.');
  });

  it('moves a target with a merged category unless the other envelope has one', () => {
    let ledger = makeLedger({ transactions: [expense('2026-01-05', 100, 'c-dining')] });
    ledger = setTarget(ledger, { categoryId: 'c-dining', kind: 'monthly', amount: 9000 });
    expect(deleteCategory(ledger, 'c-dining', 'c-entertainment').targets).toEqual([{ categoryId: 'c-entertainment', kind: 'monthly', amount: 9000 }]);
    const both = setTarget(ledger, { categoryId: 'c-entertainment', kind: 'refill', amount: 500 });
    expect(deleteCategory(both, 'c-dining', 'c-entertainment').targets).toEqual([{ categoryId: 'c-entertainment', kind: 'refill', amount: 500 }]);
    const unused = setTarget(makeLedger(), { categoryId: 'c-gifts', kind: 'monthly', amount: 100 });
    expect(deleteCategory(unused, 'c-gifts').targets).toEqual([]);
  });

  it('describes each kind', () => {
    const format = (amount: number) => `$${amount / 100}`;
    expect(describeTarget({ categoryId: 'x', kind: 'monthly', amount: 4000 }, format)).toBe('$40 each month');
    expect(describeTarget({ categoryId: 'x', kind: 'refill', amount: 4000 }, format)).toBe('Top up to $40');
    expect(describeTarget(insurance, format)).toBe('$1200 every 12 months, next Jun 2026');
    expect(describeTarget({ ...insurance, everyMonths: 1 }, format)).toBe('$1200 every month, next Jun 2026');
  });
});

describe('target status', () => {
  it('asks for a monthly amount regardless of what was spent', () => {
    let ledger = setTarget(makeLedger({ transactions: [expense('2026-01-04', 30000)] }), { categoryId: 'c-groceries', kind: 'monthly', amount: 40000 });
    expect(status(ledger, '2026-01', 'c-groceries')).toMatchObject({ wanted: 40000, needed: 40000, funded: false });
    ledger = setAssignment(ledger, '2026-01', 'c-groceries', 25000);
    expect(status(ledger, '2026-01', 'c-groceries')).toMatchObject({ needed: 15000, funded: false });
    ledger = setAssignment(ledger, '2026-01', 'c-groceries', 45000);
    expect(status(ledger, '2026-01', 'c-groceries')).toMatchObject({ needed: 0, funded: true });
  });

  it('tops up only what did not carry over, ignoring spending this month', () => {
    let ledger = setTarget(makeLedger(), { categoryId: 'c-household', kind: 'refill', amount: 10000 });
    ledger = setAssignment(ledger, '2026-01', 'c-household', 10000);
    ledger = { ...ledger, transactions: [expense('2026-01-20', 3000, 'c-household'), expense('2026-02-02', 5000, 'c-household')] };
    // January ends with $70 left, so February needs $30; spending in February changes nothing.
    expect(status(ledger, '2026-02', 'c-household')).toMatchObject({ wanted: 3000, needed: 3000 });
    ledger = setAssignment(ledger, '2026-02', 'c-household', 3000);
    expect(status(ledger, '2026-02', 'c-household').funded).toBe(true);
  });

  it('saves for a periodic bill in equal parts and starts over after it is paid', () => {
    let ledger = setTarget(makeLedger(), insurance);
    // January to June is six months: $200 each.
    expect(status(ledger, '2026-01', 'c-insurance')).toMatchObject({ wanted: 20000, dueMonth: '2026-06', monthsLeft: 6 });
    for (const month of ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05']) {
      expect(status(ledger, month, 'c-insurance').wanted).toBe(20000);
      ledger = setAssignment(ledger, month, 'c-insurance', 20000);
    }
    expect(status(ledger, '2026-06', 'c-insurance')).toMatchObject({ wanted: 20000, monthsLeft: 1 });
    ledger = setAssignment(ledger, '2026-06', 'c-insurance', 20000);
    ledger = { ...ledger, transactions: [expense('2026-06-10', 120000, 'c-insurance')] };
    // After paying in June, the next bill is June 2027: twelve months of $100.
    expect(status(ledger, '2026-07', 'c-insurance')).toMatchObject({ wanted: 10000, dueMonth: '2027-06', monthsLeft: 12 });
  });

  it('catches up when saving started late, rounding up', () => {
    const ledger = setTarget(makeLedger(), { ...insurance, amount: 100000 });
    // Three months left for $1,000: $333.34.
    expect(status(ledger, '2026-04', 'c-insurance').wanted).toBe(33334);
  });

  it('finds the next due month of a repeating bill', () => {
    const quarterly = { ...insurance, everyMonths: 3, dueMonth: '2026-02' } as const;
    expect(nextDueMonth(quarterly, '2026-01')).toBe('2026-02');
    expect(nextDueMonth(quarterly, '2026-02')).toBe('2026-02');
    expect(nextDueMonth(quarterly, '2026-03')).toBe('2026-05');
    expect(nextDueMonth(quarterly, '2027-05')).toBe('2027-05');
    expect(nextDueMonth(quarterly, '2027-06')).toBe('2027-08');
  });

  it('adds up what is underfunded', () => {
    let ledger = setTarget(makeLedger(), { categoryId: 'c-groceries', kind: 'monthly', amount: 40000 });
    ledger = setTarget(ledger, { categoryId: 'c-rent', kind: 'monthly', amount: 100000 });
    ledger = setAssignment(ledger, '2026-01', 'c-rent', 100000);
    expect(underfunded(ledger, computeBudget(ledger, '2026-01'))).toEqual({ count: 1, needed: 40000 });
  });
});

describe('quick assign', () => {
  function salaryLedger(amount: number): Ledger {
    let ledger = makeLedger({ transactions: [income('2026-02-01', amount)] });
    ledger = setTarget(ledger, { categoryId: 'c-rent', kind: 'monthly', amount: 100000 });
    ledger = setTarget(ledger, { categoryId: 'c-groceries', kind: 'monthly', amount: 40000 });
    return setTarget(ledger, { categoryId: 'c-dining', kind: 'monthly', amount: 15000 });
  }

  it('funds targets in screen order', () => {
    const ledger = salaryLedger(500000);
    const plan = planQuickAssign(ledger, '2026-02', 'targets');
    expect(plan.lines.map((line) => [line.categoryId, line.amount])).toEqual([
      ['c-rent', 100000],
      ['c-groceries', 40000],
      ['c-dining', 15000],
    ]);
    expect(plan).toMatchObject({ wanted: 155000, total: 155000, short: false });
    const after = applyQuickAssign(ledger, '2026-02', plan);
    expect(computeBudget(after, '2026-02').toBeAssigned).toBe(345000);
    expect(planQuickAssign(after, '2026-02', 'targets').lines).toEqual([]);
  });

  it('stops when the money runs out, unless told not to', () => {
    const ledger = salaryLedger(120000);
    const plan = planQuickAssign(ledger, '2026-02', 'targets');
    expect(plan.lines.map((line) => line.amount)).toEqual([100000, 20000, 0]);
    expect(plan).toMatchObject({ total: 120000, short: true });
    expect(planQuickAssign(ledger, '2026-02', 'targets', false).total).toBe(155000);
    // Nothing to assign at all.
    const broke = { ...ledger, transactions: [] };
    expect(planQuickAssign(broke, '2026-02', 'targets').total).toBe(0);
  });

  it('adds to what is already assigned instead of replacing it', () => {
    let ledger = setAssignment(salaryLedger(500000), '2026-02', 'c-groceries', 10000);
    ledger = applyQuickAssign(ledger, '2026-02', planQuickAssign(ledger, '2026-02', 'targets'));
    expect(ledger.assignments['2026-02']['c-groceries']).toBe(40000);
  });

  it('can repeat last month’s spending or the three-month average', () => {
    let ledger = makeLedger({
      transactions: [
        income('2026-01-01', 900000),
        expense('2026-01-10', 30000),
        expense('2026-02-10', 45000),
        expense('2026-03-10', 60000),
        expense('2026-03-12', 9000, 'c-dining'),
        income('2026-03-14', 2000, 'c-dining'), // a refund lowers what was spent
      ],
    });
    expect(recentSpending(ledger, '2026-04', 3).get('c-groceries')).toEqual([30000, 45000, 60000]);
    const last = planQuickAssign(ledger, '2026-04', 'last-month');
    expect(last.lines).toEqual([
      { categoryId: 'c-groceries', wanted: 60000, amount: 60000 },
      { categoryId: 'c-dining', wanted: 7000, amount: 7000 },
    ]);
    const average = planQuickAssign(ledger, '2026-04', 'average');
    expect(average.lines.find((line) => line.categoryId === 'c-groceries')!.amount).toBe(45000);
    // $70 over three months rounds up to $23.34.
    expect(average.lines.find((line) => line.categoryId === 'c-dining')!.amount).toBe(2334);
    ledger = setAssignment(ledger, '2026-04', 'c-groceries', 50000);
    expect(planQuickAssign(ledger, '2026-04', 'last-month').lines[0]).toEqual({ categoryId: 'c-groceries', wanted: 10000, amount: 10000 });
  });

  it('can cover what four in five months needed, counting only months since the budget began', () => {
    const ledger = makeLedger({
      transactions: [
        income('2026-01-01', 900000),
        expense('2026-01-10', 30000),
        expense('2026-02-10', 45000),
        expense('2026-03-10', 60000),
        expense('2026-04-10', 20000),
        expense('2026-05-10', 40000),
        expense('2026-03-12', 9000, 'c-dining'),
      ],
    });
    // Five months (January to May): four in five need at most $450 for groceries.
    const plan = planQuickAssign(ledger, '2026-06', 'typical');
    expect(plan.lines).toEqual([{ categoryId: 'c-groceries', wanted: 45000, amount: 45000 }]);
    // Dining had spending in one month of five, which is not enough to plan for.
    expect(planQuickAssign(ledger, '2026-01', 'typical').lines).toEqual([]);
  });

  it('leaves hidden envelopes out of spending-based plans', () => {
    const ledger = makeLedger({ transactions: [income('2026-01-01', 900000), expense('2026-01-10', 30000, 'c-gifts')] });
    ledger.categories = ledger.categories.map((category) => (category.id === 'c-gifts' ? { ...category, hidden: true } : category));
    expect(planQuickAssign(ledger, '2026-02', 'last-month').lines).toEqual([]);
  });
});
