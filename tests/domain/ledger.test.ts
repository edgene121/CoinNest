import { computeBudget, setAssignment } from '../../src/domain/budget';
import {
  TransactionDraft,
  accountError,
  addAccount,
  addCategory,
  addGoal,
  addRecurring,
  addTransaction,
  categoryError,
  categoryInUse,
  closeAccountError,
  currencyError,
  deleteAccount,
  deleteAccountError,
  deleteCategory,
  deleteGroup,
  editAccount,
  editCategory,
  editRecurring,
  editTransaction,
  setAccountClosed,
  updateSettings,
} from '../../src/domain/ledger';
import { EMPTY_LEDGER, Ledger, RecurringRule } from '../../src/domain/model';
import { generateDue } from '../../src/domain/recurring';
import { balances, filterTransactions, payeeSuggestions, sortTransactions, transactionError } from '../../src/domain/transactions';
import { expense, income, makeLedger, transfer } from '../helpers';

const draft = (change: Partial<TransactionDraft> = {}): TransactionDraft => ({
  kind: 'expense',
  date: '2026-03-01',
  amount: 1250,
  accountId: 'bank',
  categoryId: 'c-groceries',
  payee: '  Market ',
  note: '',
  ...change,
});

describe('accounts', () => {
  it('computes balances from the opening balance and every transaction', () => {
    const ledger = makeLedger({
      transactions: [
        income('2026-01-05', 100000),
        expense('2026-01-06', 2500, 'c-dining', 'card'),
        transfer('2026-01-10', 30000, 'bank', 'save'),
        transfer('2026-01-11', 2500, 'bank', 'card'),
      ],
    });
    ledger.accounts[0] = { ...ledger.accounts[0], openingBalance: 1000 };
    expect(Object.fromEntries(balances(ledger))).toEqual({ bank: 68500, card: 0, save: 30000 });
    expect(Object.fromEntries(balances(ledger, '2026-01-06'))).toEqual({ bank: 101000, card: -2500, save: 0 });
  });

  it('validates drafts', () => {
    const ledger = makeLedger({ transactions: [income('2026-01-05', 100)] });
    const ok = { name: 'Wallet', kind: 'cash' as const, openingBalance: 0, openedOn: '2026-01-01' };
    expect(accountError(ledger, ok)).toBeNull();
    expect(accountError(ledger, { ...ok, name: '' })).toBe('Give the account a name.');
    expect(accountError(ledger, { ...ok, name: ' checking ' })).toBe('Another account already has that name.');
    expect(accountError(ledger, { ...ok, openedOn: '2026-02-30' })).not.toBeNull();
    expect(accountError(ledger, { ...ok, openingBalance: 0.5 })).not.toBeNull();
    // Other accounts' transactions do not limit when a new account opens.
    expect(accountError(ledger, { ...ok, openedOn: '2026-06-01' })).toBeNull();
    // An account cannot open after its own first transaction.
    expect(accountError(ledger, { ...ok, name: 'Checking', openedOn: '2026-02-01' }, 'bank')).toBe(
      'The account has transactions from 2026-01-05.',
    );
  });

  it('adds and edits', () => {
    let ledger = addAccount(EMPTY_LEDGER, { name: ' Wallet ', kind: 'cash', openingBalance: 4000, openedOn: '2026-01-01' }, 'w');
    expect(ledger.accounts).toEqual([{ id: 'w', name: 'Wallet', kind: 'cash', openingBalance: 4000, openedOn: '2026-01-01', closed: false }]);
    ledger = editAccount(ledger, 'w', { name: 'Purse', kind: 'cash', openingBalance: 5000, openedOn: '2026-01-01' });
    expect(ledger.accounts[0]).toMatchObject({ name: 'Purse', openingBalance: 5000 });
  });

  it('closes only empty accounts and deletes only unused ones', () => {
    const ledger = makeLedger({ transactions: [income('2026-01-05', 100)] });
    expect(closeAccountError(ledger, 'bank')).toBe('Move the balance out before closing the account.');
    expect(deleteAccountError(ledger, 'bank')).toBe('The account has transactions. Close it instead.');
    expect(setAccountClosed(ledger, 'card', true).accounts[1].closed).toBe(true);
    expect(deleteAccount(ledger, 'card').accounts.map((a) => a.id)).toEqual(['bank', 'save']);
    expect(() => setAccountClosed(ledger, 'bank', true)).toThrow();
  });
});

describe('transactions', () => {
  it('trims text and drops fields that do not fit the kind', () => {
    let ledger = addTransaction(makeLedger(), draft({ toAccountId: 'save' } as Partial<TransactionDraft>), 't1');
    expect(ledger.transactions[0]).toEqual({
      id: 't1',
      kind: 'expense',
      date: '2026-03-01',
      amount: 1250,
      accountId: 'bank',
      categoryId: 'c-groceries',
      payee: 'Market',
      note: '',
    });
    ledger = editTransaction(ledger, 't1', draft({ kind: 'transfer', toAccountId: 'save' }));
    expect(ledger.transactions[0]).not.toHaveProperty('categoryId');
    expect(ledger.transactions[0].toAccountId).toBe('save');
  });

  it.each<[Partial<TransactionDraft>, string]>([
    [{ amount: 0 }, 'The amount must be more than zero.'],
    [{ amount: 10.5 }, 'The amount must be more than zero.'],
    [{ date: '2026-02-29' }, 'Enter the date as YYYY-MM-DD.'],
    [{ accountId: 'nope' }, 'Choose an open account.'],
    [{ categoryId: undefined }, 'Choose a category.'],
    [{ categoryId: 'c-salary' }, 'Spending needs a spending category.'],
    [{ kind: 'transfer', categoryId: undefined, toAccountId: 'bank' }, 'A transfer needs two different accounts.'],
    [{ kind: 'transfer', categoryId: undefined }, 'Choose an open account to transfer to.'],
    [{ payee: 'x'.repeat(81) }, 'Keep the payee under 80 characters.'],
  ])('rejects %p', (change, error) => {
    expect(transactionError(makeLedger(), draft(change))).toBe(error);
  });

  it('accepts income in a spending category as a refund', () => {
    expect(transactionError(makeLedger(), draft({ kind: 'income' }))).toBeNull();
  });

  it('keeps old transactions on a closed account editable, but not new ones', () => {
    let ledger = addTransaction(makeLedger(), draft({ accountId: 'card' }), 't1');
    ledger = addTransaction(ledger, draft({ kind: 'transfer', accountId: 'bank', toAccountId: 'card', categoryId: undefined }), 't2');
    ledger = setAccountClosed(ledger, 'card', true);
    expect(editTransaction(ledger, 't1', draft({ accountId: 'card', amount: 999 })).transactions[0].amount).toBe(999);
    expect(() => addTransaction(ledger, draft({ accountId: 'card' }), 't3')).toThrow('Choose an open account.');
  });

  it('keeps the recurring link when a generated transaction is edited', () => {
    const rule: RecurringRule = {
      id: 'r',
      template: { kind: 'expense', amount: 500, accountId: 'bank', categoryId: 'c-phone', payee: 'Phone', note: '' },
      frequency: { kind: 'monthly', every: 1, day: 1 },
      start: '2026-01-01',
    };
    const { ledger } = generateDue(makeLedger({ recurring: [rule] }), '2026-01-01');
    const id = ledger.transactions[0].id;
    expect(editTransaction(ledger, id, draft({ amount: 700 })).transactions[0].recurringId).toBe('r');
  });

  it('sorts newest first and searches', () => {
    const a = { ...expense('2026-03-01', 1000), payee: 'Corner Market', note: '' };
    const b = { ...expense('2026-03-05', 5000, 'c-dining', 'card'), payee: 'Pizza', note: 'birthday' };
    const c = { ...expense('2026-03-01', 3000, 'c-rent'), payee: 'Landlord', note: '' };
    const d = transfer('2026-03-02', 2000, 'bank', 'card');
    const ledger = makeLedger({ transactions: [a, b, c, d] });
    expect(sortTransactions(ledger.transactions).map((t) => t.id)).toEqual([b.id, d.id, c.id, a.id]);
    const ids = (filter: Parameters<typeof filterTransactions>[1]) => filterTransactions(ledger, filter).map((t) => t.id);
    expect(ids({ text: 'market' })).toEqual([a.id]);
    expect(ids({ text: 'BIRTH' })).toEqual([b.id]);
    expect(ids({ text: 'dining' })).toEqual([b.id]);
    expect(ids({ accountId: 'card' })).toEqual([b.id, d.id]);
    expect(ids({ kind: 'transfer' })).toEqual([d.id]);
    expect(ids({ categoryId: 'c-rent' })).toEqual([c.id]);
    expect(ids({ from: '2026-03-02', to: '2026-03-04' })).toEqual([d.id]);
    expect(ids({ minAmount: 2000, maxAmount: 3000 })).toEqual([d.id, c.id]);
  });

  it('suggests payees used before', () => {
    const named = (payee: string) => ({ ...expense('2026-03-01', 1), payee });
    const transactions = [named('Market'), named('Mall'), named('Market'), named('Marina'), named('Bakery')];
    expect(payeeSuggestions(transactions, 'ma')).toEqual(['Market', 'Mall', 'Marina']);
    expect(payeeSuggestions(transactions, 'market')).toEqual([]);
    expect(payeeSuggestions(transactions, '')).toEqual([]);
  });
});

describe('categories', () => {
  it('validates names, groups and sides', () => {
    const ledger = makeLedger();
    expect(categoryError(ledger, { name: 'Pets', groupId: 'g-living' })).toBeNull();
    expect(categoryError(ledger, { name: 'rent', groupId: 'g-living' })).toBe('Another category already has that name.');
    expect(categoryError(ledger, { name: 'Pets', groupId: 'nope' })).toBe('Choose a group.');
    expect(categoryError(ledger, { name: 'Rent', groupId: 'g-income' }, 'c-rent')).toBe(
      'Income and spending categories cannot swap sides.',
    );
    expect(editCategory(ledger, 'c-rent', { name: 'Mortgage', groupId: 'g-living' }).categories.find((c) => c.id === 'c-rent')).toMatchObject({
      name: 'Mortgage',
      groupId: 'g-living',
    });
  });

  it('deletes an unused category outright', () => {
    const ledger = addCategory(makeLedger(), { name: 'Pets', groupId: 'g-living' }, 'pets');
    expect(categoryInUse(ledger, 'pets')).toBe(false);
    expect(deleteCategory(ledger, 'pets').categories.some((c) => c.id === 'pets')).toBe(false);
  });

  it('merges a used category’s history into another', () => {
    let ledger: Ledger = makeLedger({ transactions: [expense('2026-01-03', 4000, 'c-dining')] });
    ledger = setAssignment(ledger, '2026-01', 'c-dining', 5000);
    ledger = setAssignment(ledger, '2026-01', 'c-entertainment', 1000);
    ledger = setAssignment(ledger, '2026-02', 'c-dining', 2000);
    ledger = addGoal(ledger, { name: 'Feast', target: 10000, categoryId: 'c-dining' }, 'g');
    const before = computeBudget(ledger, '2026-02').toBeAssigned;

    expect(() => deleteCategory(ledger, 'c-dining')).toThrow();
    expect(() => deleteCategory(ledger, 'c-dining', 'c-salary')).toThrow();
    const merged = deleteCategory(ledger, 'c-dining', 'c-entertainment');
    expect(merged.transactions[0].categoryId).toBe('c-entertainment');
    expect(merged.assignments).toEqual({ '2026-01': { 'c-entertainment': 6000 }, '2026-02': { 'c-entertainment': 2000 } });
    expect(merged.goals[0].categoryId).toBe('c-entertainment');
    expect(computeBudget(merged, '2026-02').toBeAssigned).toBe(before);
  });

  it('deletes only empty groups', () => {
    expect(() => deleteGroup(makeLedger(), 'g-fun')).toThrow();
    const emptied = { ...makeLedger(), categories: makeLedger().categories.filter((c) => c.groupId !== 'g-fun') };
    expect(deleteGroup(emptied, 'g-fun').groups.some((g) => g.id === 'g-fun')).toBe(false);
  });
});

describe('recurring rules', () => {
  const template = { kind: 'expense' as const, amount: 1500, accountId: 'bank', categoryId: 'c-phone', payee: 'Phone', note: '' };

  it('validates and stores rules', () => {
    const ledger = addRecurring(makeLedger(), { template, frequency: { kind: 'monthly', every: 1, day: 15 }, start: '2026-01-01' }, 'r');
    expect(ledger.recurring).toHaveLength(1);
    expect(() =>
      addRecurring(ledger, { template, frequency: { kind: 'monthly', every: 1, day: 15 }, start: '2026-01-01', end: '2025-01-01' }, 'x'),
    ).toThrow('The end date is before the start date.');
  });

  it('does not generate again what an edited rule already created', () => {
    let ledger = addRecurring(makeLedger(), { template, frequency: { kind: 'monthly', every: 1, day: 15 }, start: '2026-01-01' }, 'r');
    ledger = generateDue(ledger, '2026-03-20').ledger;
    expect(ledger.transactions.map((t) => t.date)).toEqual(['2026-01-15', '2026-02-15', '2026-03-15']);

    // Moving to the 10th: Mar 10 is before the last generated date, so it is skipped.
    ledger = editRecurring(ledger, 'r', { template: { ...template, amount: 2000 }, frequency: { kind: 'monthly', every: 1, day: 10 }, start: '2026-01-01' });
    expect(ledger.recurring[0].lastGenerated).toBe('2026-03-10');
    const next = generateDue(ledger, '2026-04-30');
    expect(next.created.map((t) => [t.date, t.amount])).toEqual([['2026-04-10', 2000]]);
  });
});

describe('settings', () => {
  it('changes currency freely until amounts exist, then only to one with the same decimals', () => {
    expect(updateSettings(EMPTY_LEDGER, { currency: 'JPY' }).settings.currency).toBe('JPY');
    const used = makeLedger({ transactions: [income('2026-01-01', 100)] });
    expect(currencyError(used, 'EUR')).toBeNull();
    expect(currencyError(used, 'JPY')).toBe('JPY uses 0 decimals, so it can only be chosen before any amounts are entered.');
    expect(currencyError(used, 'XYZ')).toBe('Unknown currency.');
    expect(() => updateSettings(used, { currency: 'JPY' })).toThrow();
    expect(updateSettings(used, { overspend: 'reset' }).settings.overspend).toBe('reset');
  });
});
