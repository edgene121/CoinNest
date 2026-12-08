/** Screen-level tests for planning a savings goal. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { createLockStore } from '../../src/storage/lockStore';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

function ledger(): Ledger {
  return makeLedger({
    transactions: [income('2026-01-01', 500_000)],
    goals: [{ id: 'g-trip', name: 'Trip', target: 120_000, targetMonth: '2026-12', categoryId: 'c-vacation' }],
    assignments: { '2026-01': { 'c-vacation': 30_000 }, '2026-02': { 'c-vacation': 30_000 } },
  });
}

async function start() {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger()) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Plan' }));
  await fireEvent.press(screen.getByLabelText('Plan goal Trip'));
}

it('shows the recent pace and what the target month needs', async () => {
  await start();
  // $600 saved; $600 over the last six months is $100 a month, six more months from April.
  expect(screen.getByText('$600.00')).toBeOnTheScreen();
  expect(screen.getByText('Recent pace: $100.00 a month, reached Sep 2026.')).toBeOnTheScreen();
  expect(screen.getByText('3 months early.')).toBeOnTheScreen();
  expect(screen.getByText('To arrive by Dec 2026: $66.67 a month from Apr 2026.')).toBeOnTheScreen();
});

it('projects a what-if amount with interest', async () => {
  await start();
  expect(screen.getByDisplayValue('100.00')).toBeOnTheScreen();
  // $600 saved and $300 a month: $900 at the end of April, $1,200 at the end of May.
  await type('Each month (USD)', '300');
  expect(screen.getByText('Reached May 2026, after 2 months: $600.00 paid in, $0.00 interest.')).toBeOnTheScreen();

  await type('Interest on the savings (% a year)', 'lots');
  expect(screen.getByText('Enter the rate as a percentage, such as 3.5.')).toBeOnTheScreen();
  // 0.5% a month: $3.00 on $600 in April, then $4.52 on $903 in May, so May needs only $292.48.
  await type('Interest on the savings (% a year)', '6');
  expect(screen.getByText('Reached May 2026, after 2 months: $592.48 paid in, $7.52 interest.')).toBeOnTheScreen();
  expect(screen.getByText('+$3.00 interest')).toBeOnTheScreen();
  expect(screen.getByText('+$4.52 interest')).toBeOnTheScreen();

  await type('Each month (USD)', '0');
  await type('Interest on the savings (% a year)', '0');
  expect(screen.getByText('This does not reach the target within fifty years.')).toBeOnTheScreen();
  await press('Done');
  expect(screen.getByText('Savings goals')).toBeOnTheScreen();
});
