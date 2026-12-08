/** Screen-level tests for the financial health report. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { encodeLedger } from '../../src/storage/codec';
import { createLockStore } from '../../src/storage/lockStore';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { expense, income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));

jest.setTimeout(30_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

it('shows the age of money, runway, debt and savings rate', async () => {
  const ledger = makeLedger({
    transactions: [
      income('2026-01-01', 300_000),
      expense('2026-01-11', 30_000),
      expense('2026-02-11', 30_000),
      expense('2026-02-20', 20_000, 'c-dining', 'card'),
    ],
  });
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Reports' }));
  await press('Financial health');

  // Payments of $300, $300 and $200 from January's pay, 10, 41 and 50 days after it arrived.
  // The headline, then the month ends of February and March; January had only the first payment.
  expect(screen.getAllByText('32 days')).toHaveLength(3);
  expect(screen.getByText('10 days')).toBeOnTheScreen();
  expect(screen.getByText('over the last 2 full months')).toBeOnTheScreen();
  expect(screen.getByText('Enough for 6.0 months without income.')).toBeOnTheScreen();
  expect(screen.getByText('Debts are 8.3% of assets.')).toBeOnTheScreen();
  expect(screen.getByText('90% of income')).toBeOnTheScreen();
  expect(screen.getAllByText('no income').length).toBeGreaterThan(0);
  await press('Done');
  expect(screen.getByText('Spending by category')).toBeOnTheScreen();
});

it('explains an empty budget', async () => {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(makeLedger()) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Reports' }));
  await press('Financial health');
  expect(screen.getByText('No spending yet.')).toBeOnTheScreen();
  expect(screen.getByText('No spending in the last full months to measure against.')).toBeOnTheScreen();
  expect(screen.getByText('No debt.')).toBeOnTheScreen();
});
