/**
 * Drives the real screens against an in-memory store. This covers wiring and
 * behavior; it says nothing about how the app looks or feels on a device.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AlertButton } from 'react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { DAMAGED_KEY, SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { createLockStore } from '../../src/storage/lockStore';
import { Root } from '../../src/ui/Root';
import { expense, income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const pressLabel = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));
const tab = (name: string) => fireEvent.press(screen.getByRole('tab', { name }));
const radio = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

async function start(memory = memoryStore({ [SAVE_KEY]: encodeLedger(makeLedger()) })) {
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  const saved = (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!);
  return { memory, saved };
}

// The first render pays for transforming React Native, which can exceed the 5 s default.
jest.setTimeout(30_000);

let alert: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('budgeting', () => {
  it('records income, assigns it to an envelope and spends from it', async () => {
    const app = await start();
    await press('Add transaction');
    await radio('Income');
    await type('Amount (USD)', '2,500');
    await radio('Salary');
    await type('Payee', 'Employer');
    await press('Save transaction');
    expect(screen.getByLabelText('To be assigned $2,500.00')).toBeOnTheScreen();

    await pressLabel(/^Groceries, \$0\.00 available/);
    await type('Assign to Groceries', '400');
    await press('Save');
    expect(screen.getByLabelText('To be assigned $2,100.00')).toBeOnTheScreen();

    await press('Add transaction');
    await type('Amount (USD)', '45.20');
    await radio('Groceries');
    await press('Save transaction');
    expect(screen.getByLabelText(/^Groceries, \$354\.80 available/)).toBeOnTheScreen();
    await settle();
    expect(app.saved().transactions.map((t) => t.amount)).toEqual([250000, 4520]);
    expect(app.saved().assignments).toEqual({ '2026-03': { 'c-groceries': 40000 } });
  });

  it('shows form errors instead of saving', async () => {
    await start();
    await press('Add transaction');
    await type('Amount (USD)', '4.555');
    await press('Save transaction');
    expect(screen.getByText('USD amounts have at most 2 decimals.')).toBeOnTheScreen();
    await type('Amount (USD)', '4.50');
    await press('Save transaction');
    expect(screen.getByText('Choose a category.')).toBeOnTheScreen();
    await radio('Rent');
    await type('Date (YYYY-MM-DD)', '2026-02-30');
    await press('Save transaction');
    expect(screen.getByText('Enter the date as YYYY-MM-DD.')).toBeOnTheScreen();
  });

  it('carries money into the next month and covers overspending', async () => {
    const ledger = makeLedger({
      transactions: [income('2026-03-01', 100000), expense('2026-03-02', 3000, 'c-dining')],
      assignments: { '2026-03': { 'c-groceries': 20000 } },
    });
    await start(memoryStore({ [SAVE_KEY]: encodeLedger(ledger) }));
    expect(screen.getByLabelText(/^Dining out, -\$30\.00 available/)).toBeOnTheScreen();
    await press('Cover overspending');
    expect(screen.getByLabelText(/^Dining out, \$0\.00 available/)).toBeOnTheScreen();
    expect(screen.getByLabelText('To be assigned $770.00')).toBeOnTheScreen();

    await pressLabel('Next month');
    expect(screen.getByText('Apr 2026')).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Groceries, \$200\.00 available/)).toBeOnTheScreen();
    await press('Repeat last month');
    expect(screen.getByLabelText('To be assigned $540.00')).toBeOnTheScreen();
  });
});

describe('accounts and activity', () => {
  it('adds an account, transfers money and lists balances', async () => {
    await start();
    await tab('Accounts');
    await press('Add account');
    await type('Account name', 'Wallet');
    await radio('Cash');
    await type('Opening balance (USD)', '80');
    await press('Save account');
    expect(screen.getByLabelText('Wallet, $80.00. Show transactions')).toBeOnTheScreen();

    await tab('Activity');
    await press('Add');
    await radio('Transfer');
    await type('Amount (USD)', '30');
    // "From" defaults to the first open account, Checking.
    await fireEvent.press(screen.getAllByRole('radio', { name: 'Wallet' })[1]);
    await press('Save transaction');
    expect(screen.getByText('Checking → Wallet')).toBeOnTheScreen();

    await tab('Accounts');
    expect(screen.getByLabelText('Wallet, $110.00. Show transactions')).toBeOnTheScreen();
    expect(screen.getByLabelText('Checking, -$30.00. Show transactions')).toBeOnTheScreen();
  });

  it('searches, edits and deletes transactions', async () => {
    const ledger = makeLedger({
      transactions: [{ ...expense('2026-03-02', 1200), payee: 'Corner Market' }, { ...expense('2026-03-03', 900, 'c-dining'), payee: 'Cafe' }],
    });
    const app = await start(memoryStore({ [SAVE_KEY]: encodeLedger(ledger) }));
    await tab('Activity');
    expect(screen.getByText('2 transactions')).toBeOnTheScreen();
    await type('Search payee, note, category or #tag', 'market');
    expect(screen.getByText('1 transaction')).toBeOnTheScreen();

    await pressLabel('Corner Market, -$12.00. Edit');
    await type('Amount (USD)', '15');
    await press('Save transaction');
    expect(screen.getByLabelText('Corner Market, -$15.00. Edit')).toBeOnTheScreen();

    await pressLabel('Corner Market, -$15.00. Edit');
    await press('Delete');
    const buttons = alert.mock.lastCall![2] as AlertButton[];
    await act(async () => buttons.find((button) => button.text === 'Delete')!.onPress?.());
    expect(screen.getByText('Nothing matches.')).toBeOnTheScreen();
    await settle();
    expect(app.saved().transactions.map((t) => t.payee)).toEqual(['Cafe']);
  });
});

describe('plans', () => {
  it('creates a monthly recurring transaction that is entered when due', async () => {
    const app = await start();
    await tab('Plan');
    await press('Add recurring');
    await type('Amount (USD)', '1200');
    await radio('Rent');
    await type('Payee', 'Landlord');
    await type('Day of month (1–31)', '31');
    await type('Starts (YYYY-MM-DD)', '2026-01-01');
    expect(screen.getByText('Monthly on the last day')).toBeOnTheScreen();
    await press('Save recurring');
    await settle();
    // Missed occurrences in January and February are entered right away.
    expect(app.saved().transactions.map((t) => t.date)).toEqual(['2026-01-31', '2026-02-28']);
    expect(screen.getByText(/Next: Tue, Mar 31, 2026/)).toBeOnTheScreen();

    jest.setSystemTime(new Date(2026, 2, 31, 8, 0));
    await act(async () => jest.advanceTimersByTime(30_000));
    await settle();
    expect(app.saved().transactions.map((t) => t.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });

  it('sets a goal and funds it from the budget', async () => {
    const ledger = makeLedger({ transactions: [income('2026-03-01', 500000)] });
    await start(memoryStore({ [SAVE_KEY]: encodeLedger(ledger) }));
    await tab('Plan');
    await press('Add goal');
    await type('Goal name', 'Trip');
    await type('Target (USD)', '1200');
    await type('Reach it by (YYYY-MM, optional)', '2026-08');
    await radio('Vacation');
    await press('Save goal');
    expect(screen.getByText(/Needs money this month: assign \$200\.00 this month/)).toBeOnTheScreen();

    await tab('Budget');
    await press('Fund goals');
    expect(screen.getByLabelText(/^Vacation, \$200\.00 available/)).toBeOnTheScreen();
    await tab('Plan');
    expect(screen.getByText('On track')).toBeOnTheScreen();
  });

  it('renames and merges categories', async () => {
    const ledger = makeLedger({ transactions: [expense('2026-03-02', 500, 'c-gifts')] });
    const app = await start(memoryStore({ [SAVE_KEY]: encodeLedger(ledger) }));
    await tab('Plan');
    await press('Categories');
    await pressLabel('Change Gifts');
    await radio('Entertainment');
    await press('Delete category');
    await settle();
    expect(app.saved().transactions[0].categoryId).toBe('c-entertainment');
    expect(app.saved().categories.some((c) => c.id === 'c-gifts')).toBe(false);
  });

  it('refuses a currency with other decimals once amounts exist', async () => {
    const ledger = makeLedger({ transactions: [income('2026-03-01', 500)] });
    await start(memoryStore({ [SAVE_KEY]: encodeLedger(ledger) }));
    await tab('Plan');
    await press('Settings');
    await radio('JPY ¥');
    expect(screen.getByText(/JPY uses 0 decimals/)).toBeOnTheScreen();
    await radio('EUR €');
    await press('Done');
    await tab('Accounts');
    expect(screen.getByLabelText('Checking, €5.00. Show transactions')).toBeOnTheScreen();
  });
});

describe('reports', () => {
  it('shows spending shares, cash flow and net worth', async () => {
    const ledger = makeLedger({
      transactions: [income('2026-03-01', 300000), expense('2026-03-02', 30000, 'c-rent'), expense('2026-03-05', 10000)],
    });
    await start(memoryStore({ [SAVE_KEY]: encodeLedger(ledger) }));
    await tab('Reports');
    expect(screen.getByLabelText('Rent, $300.00, 75%. Show transactions')).toBeOnTheScreen();
    expect(screen.getByText(/in \$3,000\.00 · out \$400\.00 · net \+\$2,600\.00/)).toBeOnTheScreen();
    expect(screen.getByText(/saved 86\.7% of income/)).toBeOnTheScreen();

    await pressLabel('Rent, $300.00, 75%. Show transactions');
    expect(screen.getByText('Only Rent · 2026-03-01 to 2026-03-31')).toBeOnTheScreen();
    expect(screen.getByText('1 transaction')).toBeOnTheScreen();
  });
});

describe('storage problems', () => {
  it('offers to start over from a damaged save, keeping a copy', async () => {
    const memory = memoryStore({ [SAVE_KEY]: '{"version":1,"accounts":"oops"}' });
    await start(memory);
    expect(screen.getByText('Your budget could not be opened')).toBeOnTheScreen();
    await press('Start over');
    await settle();
    expect(memory.values.get(DAMAGED_KEY)).toBe('{"version":1,"accounts":"oops"}');
    expect(screen.getByText('Mar 2026')).toBeOnTheScreen();
  });
});
