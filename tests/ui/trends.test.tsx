/** Screen-level tests for an envelope's trend. */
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

jest.setTimeout(30_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

async function start() {
  const ledger = makeLedger({
    transactions: [income('2026-01-01', 500_000), expense('2026-01-10', 30_000), expense('2026-02-10', 50_000), expense('2026-03-10', 35_000)],
    assignments: { '2026-01': { 'c-groceries': 40_000 }, '2026-02': { 'c-groceries': 40_000 }, '2026-03': { 'c-groceries': 30_000 } },
  });
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await pressLabel(/^Groceries, -\$50\.00 available/);
  await press('Trend');
  return { saved: (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!) };
}

it('shows how an envelope went and assigns the suggestion to next month', async () => {
  const app = await start();
  expect(screen.getByText('over 3 months')).toBeOnTheScreen();
  expect(screen.getByText('$383.33')).toBeOnTheScreen();
  expect(screen.getByText('Spending is rising by about $25.00 a month.')).toBeOnTheScreen();
  expect(screen.getByText('Overspent at the end of 1 month; spent more than assigned in 2.')).toBeOnTheScreen();
  expect(screen.getByText('Suggested for Apr 2026')).toBeOnTheScreen();
  expect(screen.getByText('Enough for 3 of 3 months (aiming for 80%). Assigned now: $0.00.')).toBeOnTheScreen();
  expect(screen.getByText('Assigned $300.00 · left -$50.00')).toBeOnTheScreen();

  await press('Assign $500.00 to Apr 2026');
  await settle();
  expect(app.saved().assignments['2026-04']).toEqual({ 'c-groceries': 50_000 });
  expect(screen.getByRole('button', { name: 'Assign $500.00 to Apr 2026' })).toBeDisabled();

  await fireEvent.press(screen.getByRole('radio', { name: '6 months' }));
  expect(screen.getByText('over 3 months')).toBeOnTheScreen();
  await press('Done');
  expect(screen.getByText('To be assigned')).toBeOnTheScreen();
});
