import { computeBudget, setAssignment } from '../../src/domain/budget';
import {
  averageContribution,
  contributionHistory,
  goalOutlook,
  monthlyToReach,
  projectSavings,
} from '../../src/domain/goalPlan';
import { SavingsGoal } from '../../src/domain/model';
import { income, makeLedger, seededRandom } from '../helpers';

describe('projecting savings', () => {
  it('adds the monthly amount until the target, with a smaller last payment', () => {
    const projection = projectSavings(10_000, 100_000, 25_000, 0, '2026-04');
    expect(projection.rows.map((row) => [row.month, row.contribution, row.balance])).toEqual([
      ['2026-04', 25_000, 35_000],
      ['2026-05', 25_000, 60_000],
      ['2026-06', 25_000, 85_000],
      ['2026-07', 15_000, 100_000],
    ]);
    expect(projection).toMatchObject({ reachedIn: '2026-07', months: 4, contributed: 90_000, interest: 0 });
  });

  it('credits monthly interest on the balance', () => {
    // 6% a year is 0.5% a month: $1,000 earns $5.00 in the first month.
    const projection = projectSavings(100_000, 200_000, 10_000, 600, '2026-01');
    expect(projection.rows[0]).toEqual({ month: '2026-01', contribution: 10_000, interest: 500, balance: 110_500 });
    // Interest covers part of the last month, so the final contribution is smaller.
    expect(projection.months).toBe(10);
    expect(projection.rows[9].contribution).toBeLessThan(10_000);
    expect(projection.interest).toBeGreaterThan(0);
    expect(projection.contributed + projection.interest).toBe(projection.rows[projection.rows.length - 1].balance - 100_000);
  });

  it('knows when a goal is already reached or never will be', () => {
    expect(projectSavings(5_000, 5_000, 100, 0, '2026-01')).toMatchObject({ reachedIn: '2025-12', months: 0 });
    expect(projectSavings(0, 5_000, 0, 500, '2026-01')).toMatchObject({ reachedIn: null, months: null, rows: [] });
    // Interest alone gets there eventually.
    expect(projectSavings(100_000, 110_000, 0, 1200, '2026-01').months).toBe(10);
  });
});

describe('monthly amount to reach a goal', () => {
  it('splits evenly without interest, rounding up', () => {
    expect(monthlyToReach(0, 100_000, 3, 0)).toBe(33_334);
    expect(monthlyToReach(120_000, 100_000, 3, 0)).toBe(0);
    expect(() => monthlyToReach(0, 100, 0, 0)).toThrow();
  });

  it('finds the smallest amount that works with interest', () => {
    const random = seededRandom(17);
    for (let round = 0; round < 30; round++) {
      const saved = random.int(0, 500_000);
      const target = saved + random.int(1, 2_000_000);
      const months = random.int(1, 120);
      const apr = random.int(1, 1500);
      const monthly = monthlyToReach(saved, target, months, apr);
      expect(projectSavings(saved, target, monthly, apr, '2026-01').months).toBeLessThanOrEqual(months);
      if (monthly > 0) expect(projectSavings(saved, target, monthly - 1, apr, '2026-01').months ?? Infinity).toBeGreaterThan(months);
      expect(monthly).toBeLessThanOrEqual(Math.ceil((target - saved) / months));
    }
  });
});

describe('goal outlook', () => {
  const goal: SavingsGoal = { id: 'g', name: 'Trip', target: 120_000, targetMonth: '2026-12', categoryId: 'c-vacation' };

  function saving() {
    let ledger = makeLedger({ transactions: [income('2026-01-01', 900_000)], goals: [goal] });
    for (const [month, amount] of [['2026-01', 10_000], ['2026-02', 20_000], ['2026-03', 0], ['2026-04', 30_000]] as const) {
      ledger = setAssignment(ledger, month, 'c-vacation', amount);
    }
    return ledger;
  }

  it('averages recent contributions, counting empty months', () => {
    const history = contributionHistory(saving(), goal, '2026-05', 4);
    expect(history).toEqual([
      { month: '2026-01', amount: 10_000 },
      { month: '2026-02', amount: 20_000 },
      { month: '2026-03', amount: 0 },
      { month: '2026-04', amount: 30_000 },
    ]);
    expect(averageContribution(history)).toBe(15_000);
    expect(averageContribution([])).toBe(0);
  });

  it('projects the recent pace and what the target month needs', () => {
    const ledger = saving();
    const outlook = goalOutlook(ledger, goal, computeBudget(ledger, '2026-05'), 0, 4);
    // $600 saved, $1,200 target, $150 a month: four more months from June.
    expect(outlook).toMatchObject({ saved: 60_000, average: 15_000, neededForTarget: 8_572, monthsAhead: 3 });
    expect(outlook.atAverage.reachedIn).toBe('2026-09');
  });

  it('has no target figures without a target month', () => {
    const ledger = saving();
    const open = { ...goal, targetMonth: undefined };
    expect(goalOutlook(ledger, open, computeBudget(ledger, '2026-05'))).toMatchObject({ neededForTarget: null, monthsAhead: null });
  });
});
