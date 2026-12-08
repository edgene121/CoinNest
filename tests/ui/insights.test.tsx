/** Screen-level tests for insights and report export. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Share } from 'react-native';

import { Ledger, Transaction } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { createLockStore } from '../../src/storage/lockStore';
import { Root } from '../../src/ui/Root';
import { buildReport } from '../../src/ui/screens/ExportScreen';
import { expense, income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const radio = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const tab = (name: string) => fireEvent.press(screen.getByRole('tab', { name }));

jest.setTimeout(30_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const stream = (date: string): Transaction => ({ ...expense(date, 1_549, 'c-entertainment', 'card'), payee: 'Streamly' });

function history(): Ledger {
  return makeLedger({
    transactions: [
      income('2026-02-01', 300_000),
      expense('2026-02-05', 20_000),
      income('2026-03-01', 300_000),
      expense('2026-03-05', 26_000),
      ...['2025-12-03', '2026-01-03', '2026-02-03', '2026-03-03'].map(stream),
      { ...expense('2026-03-07', 900, 'c-dining'), payee: 'Cafe' },
      { ...expense('2026-03-08', 900, 'c-dining'), payee: 'Cafe' },
    ],
  });
}

it('compares months, flags a double charge and tracks a subscription', async () => {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(history()) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  const saved = (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!);

  await tab('Reports');
  await press('Insights');
  expect(screen.getByText('Compared with Feb 2026, both up to day 15')).toBeOnTheScreen();
  expect(screen.getByText('$78.00 more than $215.49')).toBeOnTheScreen();
  expect(screen.getByText('▲ $60.00 · usually $66.67')).toBeOnTheScreen();
  expect(screen.getByText('Sun, Mar 8, 2026 · Same amount again within days: charged twice?')).toBeOnTheScreen();

  expect(screen.getByText('About $185.88 a year.')).toBeOnTheScreen();
  expect(screen.getByText('Every month · next Fri, Apr 3, 2026')).toBeOnTheScreen();
  await press('Track as recurring');
  await settle();
  expect(saved().recurring).toEqual([
    expect.objectContaining({
      template: expect.objectContaining({ amount: 1_549, accountId: 'card', categoryId: 'c-entertainment', payee: 'Streamly' }),
      frequency: { kind: 'monthly', every: 1, day: 3 },
      start: '2026-04-03',
    }),
  ]);

  // The new rule covers the payee from its next payment, so it is no longer offered.
  expect(screen.queryByText('Track as recurring')).toBeNull();
  expect(screen.getByText('Every month · next Fri, Apr 3, 2026 · recurring')).toBeOnTheScreen();

  await fireEvent.press(screen.getByLabelText('Groceries, $260.00, up $60.00. Show transactions'));
  expect(screen.getByText('Only Groceries · 2026-03-01 to 2026-03-31')).toBeOnTheScreen();
});

it('previews a report and hands it to the share sheet', async () => {
  const shared = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(history()) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();

  await tab('Reports');
  await press('Export CSV');
  expect(screen.getByText('transactions-2026-03.csv · 5 rows')).toBeOnTheScreen();
  await radio('Spending by category');
  expect(screen.getByText('spending-2026-03.csv · 3 rows')).toBeOnTheScreen();
  await press('Share CSV');
  await settle();
  expect(shared).toHaveBeenCalledWith({
    title: 'spending-2026-03.csv',
    message: 'Category,Spent,Share %\r\nGroceries,260.00,88.6\r\nDining out,18.00,6.1\r\nEntertainment,15.49,5.3\r\n',
  });

  shared.mockRejectedValueOnce(new Error('no app'));
  await press('Share CSV');
  await settle();
  expect(screen.getByText('Could not share: no app')).toBeOnTheScreen();
});

it('builds every report', () => {
  const ledger = history();
  const names = (['transactions', 'spending', 'daily', 'envelopes', 'comparison', 'cashflow', 'networth', 'subscriptions', 'tags'] as const).map(
    (report) => buildReport(ledger, report, '2026-03', '2026-03-15').name,
  );
  expect(names).toEqual([
    'transactions-2026-03.csv',
    'spending-2026-03.csv',
    'daily-2026-03.csv',
    'envelopes-2025-04-to-2026-03.csv',
    'comparison-2026-03.csv',
    'cash-flow-2025-04-to-2026-03.csv',
    'net-worth-2025-04-to-2026-03.csv',
    'subscriptions-2026-03-15.csv',
    'tags-2026-03.csv',
  ]);
  expect(buildReport(ledger, 'spending', '2026-03', '2026-03-15').csv.split('\r\n')[1]).toBe('Groceries,260.00,88.6');
});
