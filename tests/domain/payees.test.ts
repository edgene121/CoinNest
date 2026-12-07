import { Ledger } from '../../src/domain/model';
import {
  payeeSummaries,
  recategorizePayee,
  renameImpact,
  renamePayee,
  renamePayeeError,
  searchPayees,
  sortPayees,
} from '../../src/domain/payees';
import { expense, income, makeLedger, transfer } from '../helpers';

function payeeLedger(): Ledger {
  return makeLedger({
    transactions: [
      { ...expense('2026-01-04', 5_000), payee: 'FreshMart' },
      { ...expense('2026-02-04', 7_000), payee: 'freshmart ' },
      { ...expense('2026-03-04', 6_000, 'c-household'), payee: 'FreshMart' },
      { ...income('2026-03-06', 1_000, 'c-groceries'), payee: 'FreshMart' }, // refund
      { ...income('2026-01-31', 300_000), payee: 'Employer' },
      { ...expense('2026-02-10', 2_000, 'c-dining'), payee: 'Bistro' },
      { ...transfer('2026-02-11', 9_000, 'bank', 'save'), payee: 'Bistro' },
      expense('2026-02-12', 100),
    ],
    recurring: [
      {
        id: 'r1',
        template: { kind: 'expense', amount: 5_000, accountId: 'bank', categoryId: 'c-groceries', payee: 'freshmart', note: '' },
        frequency: { kind: 'monthly', every: 1, day: 4 },
        start: '2026-06-04',
      },
    ],
    rules: [{ id: 'k1', payeeContains: 'FRESH', categoryId: 'c-groceries', renameTo: 'Freshmart' }],
  });
}

describe('payee list', () => {
  it('groups spellings and adds up spending, refunds and income', () => {
    const payees = payeeSummaries(payeeLedger());
    const fresh = payees.find((payee) => payee.key === 'freshmart')!;
    expect(fresh).toEqual({
      key: 'freshmart',
      name: 'FreshMart',
      count: 4,
      spent: 17_000,
      received: 0,
      first: '2026-01-04',
      last: '2026-03-06',
      categoryId: 'c-groceries',
      monthlyAverage: 5_666,
      rules: 2,
    });
    expect(payees.find((payee) => payee.key === 'employer')).toMatchObject({ spent: 0, received: 300_000, categoryId: 'c-salary' });
    // Transfers and transactions without a payee are not payees.
    expect(payees.find((payee) => payee.key === 'bistro')).toMatchObject({ count: 1, spent: 2_000 });
    expect(payees).toHaveLength(3);
  });

  it('sorts and searches', () => {
    const payees = payeeSummaries(payeeLedger());
    expect(sortPayees(payees, 'spent').map((payee) => payee.name)).toEqual(['FreshMart', 'Bistro', 'Employer']);
    expect(sortPayees(payees, 'count').map((payee) => payee.name)).toEqual(['FreshMart', 'Bistro', 'Employer']);
    expect(sortPayees(payees, 'recent').map((payee) => payee.name)).toEqual(['FreshMart', 'Bistro', 'Employer']);
    expect(sortPayees(payees, 'name').map((payee) => payee.name)).toEqual(['Bistro', 'Employer', 'FreshMart']);
    expect(searchPayees(payees, ' FRESH').map((payee) => payee.name)).toEqual(['FreshMart']);
    expect(searchPayees(payees, '')).toHaveLength(3);
  });
});

describe('renaming', () => {
  it('renames everywhere the payee appears', () => {
    const ledger = payeeLedger();
    expect(renameImpact(ledger, 'FRESHMART')).toEqual({ transactions: 4, recurring: 1, rules: 1 });
    const renamed = renamePayee(ledger, 'freshmart', ' Fresh Mart ');
    expect(renamed.transactions.filter((transaction) => transaction.payee === 'Fresh Mart')).toHaveLength(4);
    expect(renamed.recurring[0].template.payee).toBe('Fresh Mart');
    expect(renamed.rules[0].renameTo).toBe('Fresh Mart');
    expect(renamed.rules[0].payeeContains).toBe('FRESH');
  });

  it('merges two payees and leaves the ledger alone when nothing changes', () => {
    const merged = renamePayee(payeeLedger(), 'Bistro', 'FreshMart');
    expect(payeeSummaries(merged).find((payee) => payee.key === 'freshmart')!.count).toBe(5);
    // The transfer's payee is renamed too, so the history reads the same everywhere.
    expect(merged.transactions.filter((transaction) => transaction.payee === 'Bistro')).toEqual([]);
    const ledger = payeeLedger();
    expect(renamePayee(ledger, 'Nobody', 'Someone')).toBe(ledger);
    expect(renamePayee(ledger, 'Employer', 'Employer')).toBe(ledger);
  });

  it('refuses empty and long names', () => {
    expect(renamePayeeError(' ')).toBe('Enter the new name.');
    expect(renamePayeeError('x'.repeat(81))).toMatch(/under 80/);
    expect(() => renamePayee(payeeLedger(), 'Bistro', '')).toThrow('Enter the new name.');
  });
});

describe('recategorizing', () => {
  it('moves a payee’s spending and refunds to one envelope', () => {
    const ledger = recategorizePayee(payeeLedger(), 'freshmart', 'c-household');
    const fresh = ledger.transactions.filter((transaction) => transaction.payee.trim().toLowerCase() === 'freshmart');
    expect(fresh.map((transaction) => transaction.categoryId)).toEqual(['c-household', 'c-household', 'c-household', 'c-household']);
  });

  it('never turns spending into income', () => {
    const ledger = payeeLedger();
    expect(recategorizePayee(ledger, 'freshmart', 'c-salary')).toBe(ledger);
    expect(() => recategorizePayee(ledger, 'freshmart', 'gone')).toThrow('Choose a category.');
  });
});
