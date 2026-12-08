/** Screen-level tests for the daily spending calendar. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { encodeLedger } from '../../src/storage/codec';
import { createLockStore } from '../../src/storage/lockStore';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { expense, income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const pressLabel = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));

jest.setTimeout(30_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

it('shows the month day by day with an allowance for the rest of it', async () => {
  const ledger = makeLedger({
    transactions: [income('2026-03-01', 300_000), { ...expense('2026-03-02', 2_000), payee: 'Market' }, expense('2026-03-05', 10_000)],
    assignments: { '2026-03': { 'c-groceries': 40_000 } },
  });
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Reports' }));
  await press('Daily spending');

  expect(screen.getByText('$8.00 a day over 15 days')).toBeOnTheScreen();
  expect(screen.getByText('$248.00')).toBeOnTheScreen();
  expect(screen.getByText('13 of 15 days without spending; the most was $100.00 on Thu, Mar 5, 2026.')).toBeOnTheScreen();
  expect(screen.getByText('$280.00 left in envelopes: $16.47 a day for the 17 days left.')).toBeOnTheScreen();

  await pressLabel('Mon, Mar 2, 2026: spent $20.00');
  expect(screen.getByText('Market')).toBeOnTheScreen();
  await pressLabel('Wed, Mar 4, 2026: no spending');
  expect(screen.getByText('No spending on Wed, Mar 4, 2026.')).toBeOnTheScreen();
  expect(screen.queryByText('Market')).toBeNull();

  await pressLabel('Previous month');
  expect(screen.getByText('28 of 28 days without spending.')).toBeOnTheScreen();
  expect(screen.queryByText(/left in envelopes/)).toBeNull();
  await pressLabel('Next month');
  await pressLabel('Next month');
  expect(screen.getByText('This month has not started yet.')).toBeOnTheScreen();
  await press('Done');
  expect(screen.getByText('Spending by category')).toBeOnTheScreen();
});

it('warns on the budget about envelopes on pace to run out', async () => {
  const ledger = makeLedger({
    transactions: [income('2026-03-01', 300_000), expense('2026-03-02', 2_000), expense('2026-03-05', 10_000)],
    assignments: { '2026-03': { 'c-groceries': 15_000 } },
  });
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();

  expect(screen.getByText('1 envelope is on pace to run out this month.')).toBeOnTheScreen();
  await press('Daily spending');
  expect(screen.getByText('On pace to run out')).toBeOnTheScreen();
  // $120 in 15 days is $248 for the month against $150.
  expect(screen.getByText('$120.00 of $150.00 spent; empty around Thu, Mar 19, 2026')).toBeOnTheScreen();
  expect(screen.getByText('-$98.00')).toBeOnTheScreen();
  await press('Done');

  await pressLabel('Next month');
  expect(screen.queryByText(/on pace to run out/)).toBeNull();
});
