/** Screen-level tests for envelope targets and quick assign. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { createLockStore } from '../../src/storage/lockStore';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { expense, income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const pressLabel = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));
const radio = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

async function start(ledger: Ledger) {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  return { saved: (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!) };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

it('sets targets on envelopes and funds them with quick assign', async () => {
  const app = await start(makeLedger({ transactions: [income('2026-03-01', 300_000)] }));

  await pressLabel(/^Groceries, \$0\.00 available/);
  await press('Set target');
  await type('Amount (USD)', '400');
  expect(screen.getByText('Mar 2026: $400.00 wanted, $400.00 still to assign.')).toBeOnTheScreen();
  await press('Save target');
  expect(screen.getByText('Assigned $0.00 · activity $0.00 · target needs $400.00')).toBeOnTheScreen();

  await pressLabel(/^Insurance, \$0\.00 available/);
  await press('Set target');
  await radio('Bill every few months');
  await type('Bill amount (USD)', '1200');
  await radio('Yearly');
  await type('Next due (YYYY-MM)', '2026-08');
  expect(screen.getByText('Mar 2026: $200.00 wanted, $200.00 still to assign (due Aug 2026, 6 months to save).')).toBeOnTheScreen();
  await press('Save target');
  expect(screen.getByText('2 targets need $600.00 more this month.')).toBeOnTheScreen();
  await settle();
  expect(app.saved().targets).toEqual([
    { categoryId: 'c-groceries', kind: 'monthly', amount: 40_000 },
    { categoryId: 'c-insurance', kind: 'periodic', amount: 120_000, everyMonths: 12, dueMonth: '2026-08' },
  ]);

  await press('Quick assign');
  expect(screen.getByText('Total')).toBeOnTheScreen();
  await press('Assign $600.00');
  expect(screen.getByLabelText('To be assigned $2,400.00')).toBeOnTheScreen();
  expect(screen.getByText('Assigned $400.00 · activity $0.00 · target funded')).toBeOnTheScreen();
  expect(screen.queryByText(/targets? needs? .* more this month/)).toBeNull();
});

it('fills envelopes from last month’s spending, limited to what is left', async () => {
  await start(
    makeLedger({
      transactions: [income('2026-03-01', 50_000), expense('2026-02-03', 40_000), expense('2026-02-09', 30_000, 'c-dining')],
    }),
  );
  await press('Quick assign');
  await radio('Spent last month');
  expect(screen.getByText('wants $300.00')).toBeOnTheScreen();
  expect(screen.getByText('$200.00 more is wanted than there is to assign; envelopes lower on the budget get less.')).toBeOnTheScreen();
  await radio('No, assign it all');
  await press('Assign $700.00');
  expect(screen.getByLabelText('To be assigned -$200.00')).toBeOnTheScreen();
});

it('removes a target', async () => {
  const ledger = makeLedger();
  ledger.targets = [{ categoryId: 'c-rent', kind: 'refill', amount: 100_000 }];
  const app = await start(ledger);
  await pressLabel(/^Rent, \$0\.00 available/);
  expect(screen.getByText('Target: Top up to $1,000.00')).toBeOnTheScreen();
  await press('Change target');
  await press('Remove target');
  await settle();
  expect(app.saved().targets).toEqual([]);
});
