/** Screen-level tests for the cash flow forecast and planned items. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { createLockStore } from '../../src/storage/lockStore';
import { Root } from '../../src/ui/Root';
import { income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const radio = (name: string, index = 0) => fireEvent.press(screen.getAllByRole('radio', { name })[index]);
const tab = (name: string) => fireEvent.press(screen.getByRole('tab', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

const WARNING = 'Checking drops to -$200.00 on Wed, Apr 1, 2026 after Landlord. Move $200.00 from Savings before then.';

it('warns about a low balance, plans income that fixes it and records it', async () => {
  const ledger = makeLedger({
    transactions: [income('2026-03-01', 100_000)],
    recurring: [
      {
        id: 'rent',
        template: { kind: 'expense', amount: 120_000, accountId: 'bank', categoryId: 'c-rent', payee: 'Landlord', note: '' },
        frequency: { kind: 'monthly', every: 1, day: 1 },
        start: '2026-04-01',
        end: '2026-04-30',
      },
    ],
    forecast: { thresholds: {}, budgetSpending: false },
  });
  ledger.accounts[2] = { ...ledger.accounts[2], openingBalance: 50_000 };
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  const saved = (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!);

  await tab('Plan');
  expect(screen.getByText(WARNING)).toBeOnTheScreen();
  await press('Forecast');
  expect(screen.getByText(WARNING)).toBeOnTheScreen();
  expect(screen.getByText('Only recurring, planned and future-dated transactions count.')).toBeOnTheScreen();

  // A stricter warning level on Savings means it can no longer cover the gap.
  await fireEvent.press(screen.getByLabelText('Savings, $500.00 at the end. Change warning'));
  await type('Warn below (USD)', '400');
  await press('Save warning');
  await settle();
  expect(saved().forecast.thresholds).toEqual({ save: 40_000 });
  expect(screen.getByText(/Find \$200\.00 before then\./)).toBeOnTheScreen();

  await press('Plan an item');
  await radio('Income');
  await type('What is it', 'Bonus');
  await type('Amount (USD)', '250');
  await type('Expected on (YYYY-MM-DD)', '2026-03-31');
  await press('Save planned item');
  await settle();
  expect(saved().planned).toEqual([expect.objectContaining({ kind: 'income', amount: 25_000, date: '2026-03-31', accountId: 'bank', note: 'Bonus' })]);
  expect(screen.getByText('No account drops below what it should keep in the next 90 days.')).toBeOnTheScreen();
  expect(screen.getByText('Tue, Mar 31, 2026 · Checking · planned')).toBeOnTheScreen();

  expect(screen.getByText('Wed, Apr 1, 2026 · Checking · recurring')).toBeOnTheScreen();
  await radio('30 days');
  expect(screen.getByText('No account drops below what it should keep in the next 30 days.')).toBeOnTheScreen();

  await press('Bonus');
  await press('Record now');
  expect(screen.getByText('Choose the category to record it in.')).toBeOnTheScreen();
  await radio('Salary');
  await press('Record now');
  await settle();
  expect(saved().planned).toEqual([]);
  expect(saved().transactions.at(-1)).toMatchObject({ kind: 'income', amount: 25_000, date: '2026-03-15', categoryId: 'c-salary', payee: 'Bonus' });
  expect(screen.getByLabelText('Checking, $50.00 at the end. Change warning')).toBeOnTheScreen();
});
