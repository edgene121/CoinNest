import { parseRate } from '../../src/domain/currency/rates';
import { windowIn } from '../../src/domain/forecast/events';
import {
  addPlanned,
  deletePlanned,
  editPlanned,
  overduePlanned,
  plannedError,
  recordPlanned,
  setBudgetSpending,
  setThreshold,
  thresholdFor,
} from '../../src/domain/forecast/planned';
import { lowBalanceWarnings, monthlyOutlook, projectForecast, sampleTotals } from '../../src/domain/forecast/project';
import { averageSpending, expectedSpending, spendingAccount } from '../../src/domain/forecast/spending';
import { deleteAccount, deleteCategory } from '../../src/domain/ledger';
import { Ledger, RecurringRule } from '../../src/domain/model';
import { SAVE_VERSION, decodeLedger, encodeLedger } from '../../src/storage/codec';
import { expense, income, makeLedger } from '../helpers';

const TODAY = '2026-03-15';

const rent = (overrides: Partial<RecurringRule> = {}): RecurringRule => ({
  id: 'rent',
  template: { kind: 'expense', amount: 120_000, accountId: 'bank', categoryId: 'c-rent', payee: 'Landlord', note: '' },
  frequency: { kind: 'monthly', every: 1, day: 1 },
  start: '2026-04-01',
  ...overrides,
});

/** A ledger whose only expected items are the ones each test adds. */
function quiet(options: Partial<Ledger> = {}): Ledger {
  return makeLedger({ forecast: { thresholds: {}, budgetSpending: false }, ...options });
}

const budgetTotal = (ledger: Ledger, accountId: string, month: string, horizon = 30) =>
  projectForecast(ledger, TODAY, horizon)
    .events.filter((event) => event.source === 'budget' && event.date.startsWith(month))
    .reduce((total, event) => total + event.effects.filter((effect) => effect.accountId === accountId).reduce((sum, effect) => sum - effect.delta, 0), 0);

describe('forecast', () => {
  it('projects scheduled, recurring and planned items day by day', () => {
    let ledger = quiet({
      transactions: [income('2026-03-01', 300_000), { ...expense('2026-03-20', 5_000), payee: 'Dentist' }],
      recurring: [rent()],
    });
    ledger = addPlanned(ledger, { date: '2026-04-10', kind: 'income', amount: 50_000, accountId: 'bank', note: 'Tax refund' }, 'p1');
    const forecast = projectForecast(ledger, TODAY, 30);
    expect(forecast.days[0]).toBe('2026-03-16');
    expect(forecast.days.at(-1)).toBe('2026-04-14');
    expect(forecast.events.map((event) => [event.date, event.source, event.label])).toEqual([
      ['2026-03-20', 'scheduled', 'Dentist'],
      ['2026-04-01', 'recurring', 'Landlord'],
      ['2026-04-10', 'planned', 'Tax refund'],
    ]);
    const bank = forecast.accounts.find((account) => account.accountId === 'bank')!;
    expect(bank.start).toBe(300_000);
    expect(bank.daily[forecast.days.indexOf('2026-03-31')]).toBe(295_000);
    expect(bank.end).toBe(225_000);
    expect(bank.lowest).toEqual({ date: '2026-04-01', balance: 175_000 });
    expect(lowBalanceWarnings(forecast)).toEqual([]);

    expect(monthlyOutlook(ledger, forecast)).toEqual([
      { month: '2026-03', income: 0, scheduled: 5_000, recurring: 0, planned: 0, budget: 0, net: -5_000 },
      { month: '2026-04', income: 50_000, scheduled: 0, recurring: 120_000, planned: 0, budget: 0, net: -70_000 },
    ]);
    const samples = sampleTotals(ledger, forecast, 4);
    expect(samples.map((sample) => sample.date)).toEqual(['2026-03-23', '2026-03-31', '2026-04-08', '2026-04-14']);
    expect(samples.at(-1)!.total).toBe(225_000);
  });

  it('skips occurrences already generated and rules that no longer apply', () => {
    const ledger = quiet({ recurring: [rent({ start: '2026-01-01', lastGenerated: '2026-03-01' })] });
    expect(projectForecast(ledger, TODAY, 60).events.map((event) => event.date)).toEqual(['2026-04-01', '2026-05-01']);
    ledger.accounts[0] = { ...ledger.accounts[0], closed: true };
    expect(projectForecast(ledger, TODAY, 60).events).toEqual([]);
  });

  it('warns when an account drops below what it should keep and finds cover', () => {
    const ledger = quiet({ transactions: [income('2026-03-01', 100_000)], recurring: [rent()] });
    ledger.accounts[2] = { ...ledger.accounts[2], openingBalance: 50_000 };
    const warnings = lowBalanceWarnings(projectForecast(ledger, TODAY, 30));
    expect(warnings).toEqual([
      expect.objectContaining({ accountId: 'bank', date: '2026-04-01', balance: -20_000, threshold: 0, shortfall: 20_000, coverFrom: 'save' }),
    ]);
    expect(warnings[0].causes.map((event) => event.label)).toEqual(['Landlord']);

    const careful = setThreshold(ledger, 'save', 40_000);
    expect(lowBalanceWarnings(projectForecast(careful, TODAY, 30))[0]).not.toHaveProperty('coverFrom');
    const strict = setThreshold(ledger, 'bank', 90_000);
    expect(lowBalanceWarnings(projectForecast(strict, TODAY, 30))[0]).toMatchObject({ date: '2026-04-01', shortfall: 110_000 });
  });

  it('does not warn about cards or loans unless asked', () => {
    const ledger = quiet({ transactions: [expense('2026-03-20', 5_000, 'c-dining', 'card')] });
    expect(lowBalanceWarnings(projectForecast(ledger, TODAY, 30))).toEqual([]);
    expect(thresholdFor(ledger, ledger.accounts[1])).toBeNull();
    const watched = setThreshold(ledger, 'card', -1_000);
    expect(lowBalanceWarnings(projectForecast(watched, TODAY, 30))).toMatchObject([{ accountId: 'card', shortfall: 4_000 }]);
    expect(thresholdFor(setThreshold(watched, 'card', null), ledger.accounts[1])).toBeNull();
  });

  it('spends what is left in each envelope over the rest of the month', () => {
    const ledger = makeLedger({
      transactions: [income('2026-03-01', 300_000), expense('2026-03-05', 10_000, 'c-groceries', 'card')],
      assignments: { '2026-03': { 'c-groceries': 40_000 } },
    });
    const planned = addPlanned(ledger, { date: '2026-03-25', kind: 'expense', amount: 10_000, accountId: 'card', categoryId: 'c-groceries', note: 'Party' }, 'p');
    expect(spendingAccount(ledger, 'c-groceries', TODAY)).toBe('card');
    expect(expectedSpending(ledger, 'c-groceries', '2026-03', TODAY)).toBe(30_000);
    // April repeats March's assignment; only 14 of its 30 days are in the forecast.
    expect(budgetTotal(ledger, 'card', '2026-03')).toBe(30_000);
    expect(budgetTotal(ledger, 'card', '2026-04')).toBe(18_667);
    // The planned party comes out of the same envelope, so it is not counted twice.
    expect(budgetTotal(planned, 'card', '2026-03')).toBe(20_000);
    const forecast = projectForecast(planned, TODAY, 30);
    expect(forecast.budgetLines).toEqual([
      { month: '2026-03', categoryId: 'c-groceries', accountId: 'card', amount: 20_000 },
      { month: '2026-04', categoryId: 'c-groceries', accountId: 'card', amount: 18_667 },
    ]);
    expect(monthlyOutlook(planned, forecast)[0]).toMatchObject({ planned: 10_000, budget: 20_000 });
    expect(budgetTotal(setBudgetSpending(ledger, false), 'card', '2026-03')).toBe(0);
  });

  it('falls back to average spending, ignores savings goals and later assignments win', () => {
    const ledger = makeLedger({
      transactions: [
        expense('2025-12-10', 9_000, 'c-dining'),
        expense('2026-01-10', 6_000, 'c-dining'),
        expense('2026-02-10', 6_000, 'c-dining'),
        income('2026-02-11', 1_000, 'c-dining'),
      ],
      assignments: { '2026-03': { 'c-vacation': 50_000, 'c-groceries': 10_000 }, '2026-04': { 'c-groceries': 3_000 } },
      goals: [{ id: 'g', name: 'Trip', target: 100_000, categoryId: 'c-vacation' }],
    });
    expect(averageSpending(ledger, 'c-dining', TODAY)).toBe(6_667);
    expect(expectedSpending(ledger, 'c-groceries', '2026-04', TODAY)).toBe(3_000);
    expect(expectedSpending(ledger, 'c-groceries', '2026-05', TODAY)).toBe(10_000);
    const lines = projectForecast(ledger, TODAY, 30).budgetLines;
    expect(lines.map((line) => line.categoryId)).not.toContain('c-vacation');
    expect(lines.find((line) => line.categoryId === 'c-dining' && line.month === '2026-03')?.amount).toBe(6_667);
  });

  it('converts budgeted spending for accounts in another currency, or says a rate is missing', () => {
    const ledger = makeLedger({
      transactions: [],
      assignments: { '2026-03': { 'c-groceries': 30_000 } },
    });
    ledger.accounts = [{ id: 'eur', name: 'Euro', kind: 'bank', openingBalance: 100_000, openedOn: '2026-01-01', closed: false, currency: 'EUR' }];
    const noRate = projectForecast(ledger, TODAY, 16);
    expect(noRate.missingRates).toEqual(['EUR']);
    expect(noRate.events).toEqual([]);
    const withRate = { ...ledger, rates: [{ id: 'r', date: '2026-01-01', from: 'EUR', to: 'USD', rate: parseRate('1.25')! }] };
    const forecast = projectForecast(withRate, TODAY, 16);
    expect(forecast.accounts[0].end).toBe(100_000 - 24_000);
    expect(sampleTotals(withRate, forecast, 4).every((sample) => sample.total === 0)).toBe(true);
  });

  it('measures the part of a month inside the forecast', () => {
    expect(windowIn('2026-03', TODAY, '2026-06-13')).toEqual({ first: '2026-03-16', last: '2026-03-31', days: 16, ofPeriod: 16 });
    expect(windowIn('2026-06', TODAY, '2026-06-13')).toEqual({ first: '2026-06-01', last: '2026-06-13', days: 13, ofPeriod: 30 });
    expect(windowIn('2026-03', '2026-03-31', '2026-04-30')).toBeNull();
    expect(() => projectForecast(quiet(), TODAY, 0)).toThrow();
  });
});

describe('planned items', () => {
  const draft = { date: '2026-04-02', kind: 'expense' as const, amount: 80_000, accountId: 'bank', categoryId: 'c-transport', note: 'Car repair' };

  it('validates', () => {
    const ledger = quiet();
    expect(plannedError(ledger, draft)).toBeNull();
    expect(plannedError(ledger, { ...draft, date: '2026-4-2' })).toMatch(/YYYY-MM-DD/);
    expect(plannedError(ledger, { ...draft, amount: 0 })).toMatch(/more than zero/);
    expect(plannedError(ledger, { ...draft, accountId: 'x' })).toBe('Choose an open account.');
    expect(plannedError(ledger, { ...draft, kind: 'income' })).toBe('Only planned spending comes out of an envelope.');
    expect(plannedError(ledger, { ...draft, categoryId: 'c-salary' })).toBe('Choose a spending category.');
  });

  it('adds, edits, records and deletes', () => {
    let ledger = addPlanned(quiet(), { ...draft, note: '  Car repair ' }, 'p');
    expect(ledger.planned).toEqual([{ id: 'p', ...draft }]);
    ledger = editPlanned(ledger, 'p', { ...draft, amount: 90_000 });
    expect(overduePlanned(ledger, '2026-04-02').map((item) => item.id)).toEqual(['p']);
    expect(overduePlanned(ledger, '2026-04-01')).toEqual([]);
    const recorded = recordPlanned(ledger, 'p', 't1', '2026-04-03');
    expect(recorded.planned).toEqual([]);
    expect(recorded.transactions).toEqual([
      { id: 't1', kind: 'expense', date: '2026-04-03', amount: 90_000, accountId: 'bank', categoryId: 'c-transport', payee: 'Car repair', note: '' },
    ]);
    expect(() => recordPlanned(addPlanned(quiet(), { ...draft, kind: 'income', categoryId: undefined }, 'q'), 'q', 't', '2026-04-03')).toThrow('Choose a category.');
    expect(deletePlanned(ledger, 'p').planned).toEqual([]);
  });

  it('goes with its account and follows its category', () => {
    let ledger = setThreshold(addPlanned(quiet(), draft, 'p'), 'bank', 1_000);
    expect(deleteCategory(ledger, 'c-transport').planned[0]).not.toHaveProperty('categoryId');
    ledger = { ...ledger, transactions: [expense('2026-03-01', 1, 'c-transport', 'card')] };
    expect(deleteCategory(ledger, 'c-transport', 'c-household').planned[0].categoryId).toBe('c-household');
    const withoutBank = deleteAccount(setThreshold(addPlanned(quiet(), draft, 'p'), 'bank', 1_000), 'bank');
    expect(withoutBank.planned).toEqual([]);
    expect(withoutBank.forecast.thresholds).toEqual({});
  });

  it('saves and loads, and rejects references to missing accounts', () => {
    const ledger = setBudgetSpending(setThreshold(addPlanned(quiet(), draft, 'p'), 'save', 25_000), true);
    expect(decodeLedger(encodeLedger(ledger))).toEqual({ ok: true, version: SAVE_VERSION, data: ledger });
    const broken = JSON.parse(encodeLedger(ledger));
    broken.forecast.thresholds.gone = 5;
    expect(decodeLedger(JSON.stringify(broken))).toEqual({ ok: false, error: 'A balance warning refers to a missing account.' });
    broken.forecast = { thresholds: {} };
    expect(decodeLedger(JSON.stringify(broken)).ok).toBe(false);
    const income = JSON.parse(encodeLedger(ledger));
    income.planned[0].kind = 'income';
    expect(decodeLedger(JSON.stringify(income)).ok).toBe(false);
  });
});
