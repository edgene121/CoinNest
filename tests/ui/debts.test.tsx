/** Screen-level tests for debts, payoff plans and loan schedules. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { createLockStore } from '../../src/storage/lockStore';
import { Root } from '../../src/ui/Root';
import { expense, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const radio = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

async function start(ledger: Ledger) {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Accounts' }));
  await press('Debts and payoff plan');
  return { saved: (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!) };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

it('adds a card debt and a family loan, then compares payoff plans', async () => {
  const app = await start(makeLedger({ transactions: [expense('2026-03-01', 300_000, 'c-dining', 'card')] }));
  await press('Add debt');
  await type('Debt name', 'Visa');
  await type('Interest rate (% a year)', '24.99');
  await type('Minimum payment (USD)', '90');
  await press('Save debt');
  expect(screen.getByText('24.99% · minimum $90.00 · follows its account')).toBeOnTheScreen();

  await press('Add debt');
  await type('Debt name', 'Family loan');
  await type('Interest rate (% a year)', '0');
  await type('Minimum payment (USD)', '50');
  await radio('Entered here');
  await type('Amount owed (USD)', '800');
  await press('Save debt');
  expect(screen.getByText('$3,800.00')).toBeOnTheScreen();
  await settle();
  expect(app.saved().debts.map((debt) => debt.name)).toEqual(['Visa', 'Family loan']);

  // Starts at the minimums, $140; with more each month the plans differ.
  await type('Paid toward debts each month (USD)', '400');
  expect(screen.getByText(/^Avalanche: highest rate first/)).toBeOnTheScreen();
  expect(screen.getByText('1. Visa: paid off Jan 2027')).toBeOnTheScreen();
  expect(screen.getByText('1. Family loan: paid off Jun 2026')).toBeOnTheScreen();
  expect(screen.getByText(/The avalanche saves \$/)).toBeOnTheScreen();

  await type('Paid toward debts each month (USD)', '100');
  expect(screen.getAllByText('The monthly amount does not cover the minimum payments.')).toHaveLength(2);
});

it('sets up an installment loan and shows its schedule and extra payments', async () => {
  const ledger = makeLedger();
  ledger.accounts.push({ id: 'loan', name: 'Car loan', kind: 'loan', openingBalance: -1_200_000, openedOn: '2026-01-01', closed: false });
  await start(ledger);
  await press('Add debt');
  await type('Debt name', 'Car');
  await type('Interest rate (% a year)', '6');
  await radio('Car loan');
  await radio('Yes');
  await type('Amount borrowed (USD)', '12000');
  await type('Term (months)', '12');
  await type('First payment (YYYY-MM)', '2026-04');
  expect(screen.getByText('Monthly payment for these terms: $1,032.80')).toBeOnTheScreen();
  await press('Use as minimum');
  await press('Save debt');

  await press('Schedule');
  expect(screen.getByText('Exactly on schedule · 0 payments made, 12 left in the original plan')).toBeOnTheScreen();
  expect(screen.getByText('Paid off Mar 2027')).toBeOnTheScreen();
  expect(screen.getByText('Apr 26 · $1,032.80 · $60.00 · $11,027.20')).toBeOnTheScreen();
  await type('Extra each month (USD, optional)', '500');
  expect(screen.getByText(/With the extra: paid off Dec 2026, 3 months sooner/)).toBeOnTheScreen();
});
